package com.rhn.ai.application;

import com.rhn.ai.api.ClinicalAssistantContracts.AnatomyFinding;
import com.rhn.ai.api.ClinicalAssistantContracts.DiagnosisInput;
import com.rhn.ai.api.ClinicalAssistantContracts.Draft;
import com.rhn.ai.api.ClinicalAssistantContracts.GenerateRequest;
import com.rhn.diagnostics.api.DiagnosticReportResponse;
import com.rhn.shared.text.Strings;

import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/** Validates optional BODY presentation hints against the inputs to the current analysis only. */
final class AnatomyFindingEvidence {
    private static final Set<String> KINDS = Set.of("pain", "inflammation", "nodule", "stone", "diffuse", "joint", "radiation", "region");
    private static final Pattern SUB_SITE = Pattern.compile("[\\p{IsHan}]{1,16}");
    private static final String NUMBER = "\\d{1,3}(?:\\.\\d{1,3})?";
    private static final String UNIT = "(?:mm|cm|毫米|厘米)";
    private static final Pattern SIZE = Pattern.compile("(?<![\\d.])(?:" + NUMBER + " *" + UNIT + "? *[x×*] *){0,2}"
            + NUMBER + " *" + UNIT + "(?![a-z²³0-9])", Pattern.CASE_INSENSITIVE);

    private final GenerateRequest input;
    private final Draft draft;
    private final List<DiagnosticReportResponse> reports;

    AnatomyFindingEvidence(GenerateRequest input, List<DiagnosticReportResponse> reports) {
        this.input = input;
        this.draft = input.draft().evidence();
        this.reports = reports;
    }

    AnatomyFinding enrich(AnatomyFinding clean, AnatomyFinding raw) {
        String quote = clean.detail() == null ? clean.label() : clean.detail();
        String evidence = switch (code(raw.evidence())) {
            case "report" -> isReportQuote(quote) ? "report" : "suspected";
            case "exam" -> contains(draft.physicalExam(), quote) || contains(input.voiceTranscript(), quote)
                    || contains(input.question(), quote) ? "exam" : "suspected";
            case "diagnosis" -> draft.diagnoses().stream().map(DiagnosisInput::display).anyMatch(quote::equals)
                    ? "diagnosis" : "suspected";
            case "symptom" -> "symptom";
            case "suspected" -> "suspected";
            default -> null;
        };
        String side = switch (code(raw.laterality())) {
            case "left" -> quote.contains("左") ? "left" : null;
            case "right" -> quote.contains("右") ? "right" : null;
            case "bilateral" -> quote.contains("双") || quote.contains("两侧") || quote.contains("两肺") ? "bilateral" : null;
            default -> null;
        };
        String subSite = Strings.trimToNull(raw.subSite());
        if (subSite != null && (!SUB_SITE.matcher(subSite).matches() || !quote.contains(subSite))) subSite = null;
        boolean positive = "POSITIVE".equals(clean.polarity());
        String kind = code(raw.kind());
        if (!positive || !KINDS.contains(kind)) kind = null;
        String size = positive && ("report".equals(evidence) || "exam".equals(evidence))
                ? measurement(quote, Strings.trimToNull(raw.sizeText())) : null;
        return new AnatomyFinding(clean.targetType(), clean.targetId(), clean.polarity(), clean.severity(),
                clean.label(), clean.detail(), side, subSite, evidence, kind, size);
    }

    private static String measurement(String quote, String size) {
        // Match one whole measurement, never a substring of 16 mm or 8×6 mm or a neighbouring lesion.
        if (size == null || size.length() > 32) return null;
        var match = SIZE.matcher(quote);
        return match.find() && match.group().equals(size) && !match.find() ? size : null;
    }

    private boolean isReportQuote(String quote) {
        if (contains(draft.auxiliaryExaminations(), quote)) return true;
        var selected = input.receptionSceneContext() == null ? null : input.receptionSceneContext().selectedReportIds();
        for (var report : reports) {
            if (selected != null && !selected.isEmpty() && !selected.contains(report.id())) continue;
            if (contains(report.conclusion(), quote)) return true;
            if (report.observations() != null && report.observations().stream().limit(30)
                    .anyMatch(item -> contains(item.valueString(), quote))) return true;
        }
        return false;
    }

    private static boolean contains(String source, String quote) {
        return source != null && quote.length() >= 2 && source.contains(quote);
    }

    private static String code(String text) {
        return text == null ? "" : text.trim().toLowerCase(Locale.ROOT);
    }

    record Site(String targetType, String targetId, String laterality, String subSite, String kind,
                String sizeText, String sourceQuote) {}

    static Site site(AnatomyFinding finding) {
        // Legacy BODY responses sometimes identify side/site only in the label or detail.
        // Tooth codes keep their previous one-finding-per-tooth priority rule.
        String quote = "BODY".equals(finding.targetType())
                ? finding.label() + "\n" + (finding.detail() == null ? "" : finding.detail()) : null;
        return new Site(finding.targetType(), finding.targetId(), finding.laterality(), finding.subSite(),
                finding.kind(), finding.sizeText(), quote);
    }
}
