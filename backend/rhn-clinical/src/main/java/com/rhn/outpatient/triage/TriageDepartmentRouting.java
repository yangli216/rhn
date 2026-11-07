package com.rhn.outpatient.triage;

import tools.jackson.databind.JsonNode;
import com.rhn.shared.json.JsonCodec;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * 分诊科室推荐映射：症状类别 -> 科室专业编码（国家诊疗科目，对应科室的 SD_DEPT_TYPE）及分值。
 * 配置键 {@link #PARAMETER_KEY}；未配置或配置无法解析时使用 classpath 内置默认值
 * （与迁移 V1_131_10 写入的默认值相同，由测试保证一致）。
 *
 * <p>目标匹配：科室专业编码等于 code 或以 "code." 开头（"03" 覆盖 03.01 等内科各专业）即命中；
 * keyword 仅作为尚未维护专业编码（如自定义类型）的科室的名称兜底，可在配置中清空。
 */
public record TriageDepartmentRouting(int scoreStep, int scoreFloor, List<Rule> rules, Rule fallback,
                                      Unmatched unmatched) {
    public static final String PARAMETER_KEY = "outpatient.triage.department-routing";
    static final String DEFAULT_RESOURCE = "/triage/department-routing-default.json";

    public record Target(String code, String keyword) { }

    public record Alert(String condition, List<String> symptoms, String text) { }

    /** condition 为 OR 触发条件，requires 为必须同时满足的前置条件；symptoms 为主诉/症状关键字。 */
    public record Rule(String id, String condition, String requires, List<String> symptoms, int score,
                       String rationale, List<Alert> alerts, List<Target> targets) { }

    public record Unmatched(int score, String rationale, int limit) { }

    private static volatile TriageDepartmentRouting defaults;

    public static TriageDepartmentRouting defaults(JsonCodec json) {
        TriageDepartmentRouting value = defaults;
        if (value == null) {
            try (InputStream in = TriageDepartmentRouting.class.getResourceAsStream(DEFAULT_RESOURCE)) {
                if (in == null) throw new IllegalStateException("缺少分诊科室映射默认配置 " + DEFAULT_RESOURCE);
                value = parse(json.readTree(new String(in.readAllBytes(), StandardCharsets.UTF_8)));
            } catch (IOException e) {
                throw new IllegalStateException("分诊科室映射默认配置不可读", e);
            }
            defaults = value;
        }
        return value;
    }

    /** 解析配置；结构不合法返回 null，由调用方回落默认值。 */
    public static TriageDepartmentRouting parse(JsonNode root) {
        if (root == null || !root.isObject() || !root.path("rules").isArray()) return null;
        try {
            List<Rule> rules = new ArrayList<>();
            for (JsonNode node : root.path("rules")) rules.add(rule(node));
            Rule fallback = rule(root.path("fallback"));
            JsonNode un = root.path("unmatched");
            return new TriageDepartmentRouting(root.path("scoreStep").asInt(3), root.path("scoreFloor").asInt(60),
                    List.copyOf(rules), fallback, new Unmatched(un.path("score").asInt(70),
                    text(un, "rationale"), Math.max(1, un.path("limit").asInt(3))));
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static Rule rule(JsonNode node) {
        if (!node.isObject()) throw new IllegalArgumentException("规则必须为对象");
        List<Alert> alerts = new ArrayList<>();
        for (JsonNode alert : node.path("alerts")) {
            alerts.add(new Alert(blankToNull(text(alert, "condition")), strings(alert.path("symptoms")),
                    text(alert, "text")));
        }
        List<Target> targets = new ArrayList<>();
        for (JsonNode target : node.path("targets")) {
            String code = text(target, "code");
            String keyword = text(target, "keyword");
            if (!code.isEmpty() || !keyword.isEmpty()) targets.add(new Target(code, keyword));
        }
        return new Rule(text(node, "id"), blankToNull(text(node, "condition")), blankToNull(text(node, "requires")),
                strings(node.path("symptoms")), node.path("score").asInt(0), text(node, "rationale"),
                List.copyOf(alerts), List.copyOf(targets));
    }

    private static List<String> strings(JsonNode array) {
        List<String> values = new ArrayList<>();
        for (JsonNode item : array) if (item.isTextual() && !item.asString().isBlank()) values.add(item.asString());
        return List.copyOf(values);
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.path(field);
        return value.isTextual() ? value.asString().trim() : "";
    }

    private static String blankToNull(String value) { return value.isEmpty() ? null : value; }
}
