#!/usr/bin/env python3
"""Offline structural & contract validator for external-agent `.rhn-print.json` artifacts."""
from __future__ import annotations

import argparse
import json
import re
import sys
import zipfile
from pathlib import Path
from typing import Any

TOKEN_RE = re.compile(r"\{\{([A-Za-z0-9_.-]+)(?:\|([A-Z0-9_]+))?}}")
FORMATTERS = {
    "", "DATE", "DATETIME", "AMOUNT_2", "AMOUNT_CN", "GENDER", "UNIT_CN",
    "AGE", "JOIN_DIAGNOSES", "EMPTY_DASH", "EMPTY_UNRECORDED", "EMPTY_BLANK",
}
CONDITION_OPS = {"NOT_EMPTY", "EMPTY", "EQ", "NEQ", "IN"}
FLOW_BLOCKS = {"fieldGrid", "section", "table", "repeatGrid", "divider", "text", "signature", "images", "qrcode", "pageBreak"}
CANVAS_ELEMENTS = {"text", "line", "box", "barcode", "qrcode", "list"}


def load_strict_json(raw: str, label: str) -> Any:
    def reject_duplicates(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        result: dict[str, Any] = {}
        for k, v in pairs:
            if k in result:
                raise ValueError(f"{label} contains duplicate JSON key: {k}")
            result[k] = v
        return result

    return json.loads(raw, object_pairs_hook=reject_duplicates)


def load_kit(kit_path: Path) -> tuple[dict[str, Any], dict[str, Any]]:
    if kit_path.is_file() and kit_path.suffix.lower() == ".zip":
        with zipfile.ZipFile(kit_path) as zf:
            ctx = json.loads(zf.read("context.json").decode("utf-8"))
            cat = json.loads(zf.read("field-catalog.json").decode("utf-8"))
            return ctx, cat
    ctx_file = kit_path / "context.json"
    cat_file = kit_path / "field-catalog.json"
    if not ctx_file.is_file() or not cat_file.is_file():
        raise FileNotFoundError(f"Kit directory must contain context.json and field-catalog.json: {kit_path}")
    return json.loads(ctx_file.read_text(encoding="utf-8")), json.loads(cat_file.read_text(encoding="utf-8"))


def has_executable_text(obj: Any) -> bool:
    if isinstance(obj, dict):
        return any(has_executable_text(k) or has_executable_text(v) for k, v in obj.items())
    if isinstance(obj, list):
        return any(has_executable_text(v) for v in obj)
    if obj is None:
        return False
    lower = str(obj).lower()
    return "<script" in lower or "javascript:" in lower or "select * " in lower or "${" in lower


def validate_artifact(ctx: dict[str, Any], catalog: dict[str, Any], artifact: dict[str, Any]) -> list[dict[str, str]]:
    issues: list[dict[str, str]] = []

    def err(code: str, loc: str, msg: str) -> None:
        issues.append({"severity": "ERROR", "code": code, "location": loc, "message": msg})

    if not isinstance(artifact, dict):
        err("PRINT_ARTIFACT_JSON_INVALID", "$", "Artifact root must be a JSON object")
        return issues

    if artifact.get("artifactVersion") != "RHN_PRINT_ARTIFACT_V1":
        err("PRINT_ARTIFACT_VERSION_UNSUPPORTED", "$.artifactVersion", "artifactVersion must be RHN_PRINT_ARTIFACT_V1")

    if has_executable_text(artifact):
        err("PRINT_LAYOUT_EXECUTABLE_CONTENT", "$", "Executable scripts, SQL or expressions are forbidden")

    kit_biz = ctx.get("business", {})
    art_biz = artifact.get("business", {})
    if not isinstance(art_biz, dict):
        err("PRINT_ARTIFACT_BUSINESS_MISMATCH", "$.business", "business object is required")
        return issues

    for key in ("documentType", "taskCode", "payloadSchema", "contractHash"):
        if art_biz.get(key) != kit_biz.get(key):
            err("PRINT_CONTRACT_HASH_MISMATCH" if key == "contractHash" else "PRINT_ARTIFACT_BUSINESS_MISMATCH",
                f"$.business.{key}", f"Expected {kit_biz.get(key)!r}, got {art_biz.get(key)!r}")

    layout_mode = kit_biz.get("layoutMode")
    layout_schema = artifact.get("layoutSchema", "")
    supported_schemas = set(ctx.get("capabilities", {}).get("supportedLayoutSchemas", []))
    if layout_schema not in supported_schemas:
        err("PRINT_CAPABILITY_UNSUPPORTED", "$.layoutSchema", f"Unsupported layoutSchema: {layout_schema}")
    elif layout_mode == "FLOW" and "FLOW" not in layout_schema:
        err("PRINT_LAYOUT_MODE_MISMATCH", "$.layoutSchema", f"Expected FLOW schema for {kit_biz.get('documentType')}")
    elif layout_mode == "CANVAS" and "CANVAS" not in layout_schema:
        err("PRINT_LAYOUT_MODE_MISMATCH", "$.layoutSchema", f"Expected CANVAS schema for {kit_biz.get('documentType')}")

    fields_by_path: dict[str, dict[str, Any]] = {f["path"]: f for f in catalog.get("fields", [])}
    referenced: set[str] = set()

    def check_ref(path: str, fmt: str, row_scope: str | None, loc: str, allow_img: bool = False) -> None:
        if fmt not in FORMATTERS:
            err("PRINT_FORMATTER_UNSUPPORTED", loc, f"Unsupported formatter: {fmt}")
        if row_scope and row_scope in fields_by_path:
            sub_map = {sf["path"]: sf for sf in fields_by_path[row_scope].get("itemFields", [])}
            if path in sub_map:
                referenced.add(f"{row_scope}[].{path}")
                return
        fdef = fields_by_path.get(path)
        if not fdef:
            err("PRINT_FIELD_UNKNOWN", loc, f"Unknown field path: {path}")
            return
        if fdef.get("dataType") == "LIST" and fmt != "JOIN_DIAGNOSES":
            err("PRINT_FIELD_SCOPE_INVALID", loc, f"LIST field {path} cannot be bound as scalar text")
            return
        if fdef.get("dataType") == "IMAGE_LIST" and not allow_img:
            err("PRINT_FIELD_SCOPE_INVALID", loc, f"IMAGE_LIST field {path} can only be bound inside images block")
            return
        referenced.add(path)

    def check_binding(node: dict[str, Any], row_scope: str | None, loc: str, allow_img: bool = False) -> None:
        fmt = str(node.get("format") or "")
        path = str(node.get("path") or "")
        if path:
            check_ref(path, fmt, row_scope, f"{loc}.path", allow_img)
        tpl = str(node.get("template") or "")
        for m in TOKEN_RE.finditer(tpl):
            check_ref(m.group(1), m.group(2) or "", row_scope, f"{loc}.template")

    def check_visible(cond: Any, row_scope: str | None, loc: str) -> None:
        if not isinstance(cond, dict) or not cond:
            return
        op = str(cond.get("op") or "")
        if op not in CONDITION_OPS:
            err("PRINT_CONDITION_INVALID", loc, f"Unsupported visibleWhen op: {op}")
        path = str(cond.get("path") or "")
        if not path:
            err("PRINT_CONDITION_INVALID", loc, "visibleWhen.path is required")
        else:
            check_ref(path, "", row_scope, f"{loc}.path")

    layout = artifact.get("layout")
    if not isinstance(layout, dict):
        err("PRINT_ARTIFACT_INVALID", "$.layout", "layout object is required")
        return issues

    paper = layout.get("paper") or {}
    width_mm = float(paper.get("widthMm") or 0)
    height_mm = float(paper.get("heightMm") or 0)
    if width_mm < 20:
        err("PRINT_LAYOUT_MEDIA_MISMATCH", "$.layout.paper.widthMm", "paper.widthMm must be >= 20")

    if layout_mode == "FLOW":
        hdr = layout.get("header") or {}
        if isinstance(hdr, dict):
            if hdr.get("organizationPath"):
                check_ref(str(hdr["organizationPath"]), "", None, "$.layout.header.organizationPath")
            if hdr.get("titlePath"):
                check_ref(str(hdr["titlePath"]), "", None, "$.layout.header.titlePath")
            for k in ("title", "subtitle", "continuationHeaderTemplate"):
                for m in TOKEN_RE.finditer(str(hdr.get(k) or "")):
                    check_ref(m.group(1), m.group(2) or "", None, f"$.layout.header.{k}")
        ftr = layout.get("footer") or {}
        if isinstance(ftr, dict):
            for k in ("leftTemplate", "rightTemplate"):
                for m in TOKEN_RE.finditer(str(ftr.get(k) or "")):
                    check_ref(m.group(1), m.group(2) or "", None, f"$.layout.footer.{k}")
        blocks = layout.get("blocks") or []
        if not blocks or len(blocks) > 100:
            err("PRINT_FLOW_BLOCKS_INVALID", "$.layout.blocks", "blocks must contain 1..100 entries")
        seen_ids: set[str] = set()
        for idx, blk in enumerate(blocks):
            loc = f"$.layout.blocks[{idx}]"
            if not isinstance(blk, dict):
                err("PRINT_LAYOUT_ELEMENT_INVALID", loc, "block must be an object")
                continue
            bid = str(blk.get("id") or "")
            if bid:
                if bid in seen_ids:
                    err("PRINT_LAYOUT_DUPLICATE_ID", loc, f"Duplicate block id: {bid}")
                seen_ids.add(bid)
            btype = str(blk.get("type") or "")
            if btype not in FLOW_BLOCKS:
                err("PRINT_LAYOUT_ELEMENT_INVALID", loc, f"Unsupported block type: {btype}")
                continue
            check_visible(blk.get("visibleWhen"), None, f"{loc}.visibleWhen")
            if btype == "fieldGrid":
                for fi, f in enumerate(blk.get("fields") or []):
                    check_visible(f.get("visibleWhen"), None, f"{loc}.fields[{fi}].visibleWhen")
                    check_binding(f, None, f"{loc}.fields[{fi}]")
            elif btype == "table":
                lp = str(blk.get("path") or "")
                referenced.add(lp)
                if lp not in fields_by_path or fields_by_path[lp].get("dataType") != "LIST":
                    err("PRINT_FIELD_SCOPE_INVALID", f"{loc}.path", f"Table path must be a LIST field: {lp}")
                for ci, c in enumerate(blk.get("columns") or []):
                    check_binding(c, lp, f"{loc}.columns[{ci}]")
                if isinstance(blk.get("summaryRow"), dict):
                    check_binding(blk["summaryRow"], None, f"{loc}.summaryRow")
            elif btype == "repeatGrid":
                lp = str(blk.get("path") or "")
                referenced.add(lp)
                if lp not in fields_by_path or fields_by_path[lp].get("dataType") != "LIST":
                    err("PRINT_FIELD_SCOPE_INVALID", f"{loc}.path", f"repeatGrid path must be a LIST field: {lp}")
                for li, ln in enumerate(blk.get("lines") or []):
                    check_visible(ln.get("visibleWhen"), lp, f"{loc}.lines[{li}].visibleWhen")
                    check_binding(ln, lp, f"{loc}.lines[{li}]")
            elif btype in ("section", "text", "qrcode"):
                check_binding(blk, None, loc)
            elif btype == "images":
                check_binding(blk, None, loc, allow_img=True)
            elif btype == "signature":
                for si, item in enumerate(blk.get("items") or []):
                    check_binding(item, None, f"{loc}.items[{si}]")
    else:
        elements = layout.get("elements") or []
        if not elements or len(elements) > 200:
            err("PRINT_CANVAS_ELEMENTS_INVALID", "$.layout.elements", "elements must contain 1..200 entries")
        seen_ids = set()
        for idx, el in enumerate(elements):
            loc = f"$.layout.elements[{idx}]"
            if not isinstance(el, dict):
                err("PRINT_LAYOUT_ELEMENT_INVALID", loc, "element must be an object")
                continue
            eid = str(el.get("id") or "")
            if eid:
                if eid in seen_ids:
                    err("PRINT_LAYOUT_DUPLICATE_ID", loc, f"Duplicate element id: {eid}")
                seen_ids.add(eid)
            etype = str(el.get("type") or "")
            if etype not in CANVAS_ELEMENTS:
                err("PRINT_LAYOUT_ELEMENT_INVALID", loc, f"Unsupported canvas element type: {etype}")
                continue
            x, y = float(el.get("xMm", -1)), float(el.get("yMm", -1))
            w, h = float(el.get("widthMm", -1)), float(el.get("heightMm", -1))
            bad_size = (w < 0 or h < 0 or (w == 0 and h == 0)) if etype == "line" else (w <= 0 or h <= 0)
            if x < 0 or y < 0 or bad_size or x + w > width_mm + 0.01 or (height_mm > 0 and y + h > height_mm + 0.01):
                err("PRINT_LAYOUT_ELEMENT_INVALID", loc, "Element exceeds paper bounds")
            check_visible(el.get("visibleWhen"), None, f"{loc}.visibleWhen")
            if etype in ("text", "barcode", "qrcode"):
                check_binding(el, None, loc)
            elif etype == "list":
                lp = str(el.get("path") or "")
                referenced.add(lp)
                if lp not in fields_by_path or fields_by_path[lp].get("dataType") != "LIST":
                    err("PRINT_FIELD_SCOPE_INVALID", f"{loc}.path", f"List element path must be a LIST field: {lp}")
                for ci, c in enumerate(el.get("columns") or []):
                    check_binding(c, lp, f"{loc}.columns[{ci}]")

    for fpath, fdef in fields_by_path.items():
        if fdef.get("requiredInTemplate"):
            if fpath not in referenced:
                err("PRINT_LAYOUT_REQUIRED_FIELD_MISSING", "$", f"Missing required template field: {fdef.get('label')} ({fpath})")
            elif fdef.get("dataType") == "LIST":
                for sub in fdef.get("itemFields", []):
                    if sub.get("requiredInTemplate") and f"{fpath}[].{sub['path']}" not in referenced:
                        err("PRINT_LAYOUT_REQUIRED_FIELD_MISSING", "$",
                            f"Missing required list item field: {fpath}.{sub['path']}")

    return issues


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate an external .rhn-print.json artifact against an exported kit")
    parser.add_argument("--kit", required=True, help="Path to unzipped design kit directory or .zip file")
    parser.add_argument("--artifact", required=True, help="Path to .rhn-print.json artifact")
    args = parser.parse_args()

    try:
        ctx, cat = load_kit(Path(args.kit))
        raw_artifact = Path(args.artifact).read_text(encoding="utf-8")
        artifact = load_strict_json(raw_artifact, args.artifact)
        issues = validate_artifact(ctx, cat, artifact)
    except Exception as exc:
        print(json.dumps({"valid": False, "issues": [{"severity": "ERROR", "code": "PRINT_ARTIFACT_PARSE_ERROR", "location": "$", "message": str(exc)}]}, ensure_ascii=False, indent=2))
        return 1

    valid = not any(i["severity"] == "ERROR" for i in issues)
    print(json.dumps({"valid": valid, "issues": issues}, ensure_ascii=False, indent=2))
    return 0 if valid else 1


if __name__ == "__main__":
    sys.exit(main())
