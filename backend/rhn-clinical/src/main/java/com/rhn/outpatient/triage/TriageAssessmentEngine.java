package com.rhn.outpatient.triage;

import com.rhn.outpatient.api.OutpatientScheduleAvailabilityDirectory;
import com.rhn.outpatient.api.OutpatientScheduleAvailabilityDirectory.DepartmentAvailability;
import com.rhn.outpatient.api.OutpatientTriageAssessmentDirectory;
import com.rhn.outpatient.api.OutpatientTriageAssessmentDirectory.BaselineAssessment;
import com.rhn.outpatient.api.OutpatientTriageAssessmentDirectory.BaselineInput;
import com.rhn.outpatient.api.OutpatientTriageAssessmentDirectory.CandidateDepartment;
import com.rhn.outpatient.api.OutpatientTriageAssessmentDirectory.DepartmentRecommendation;
import com.rhn.outpatient.api.OutpatientTriageAssessmentDirectory.RuleAssessment;
import com.rhn.platform.configuration.api.ConfigurationDirectory;
import com.rhn.platform.configuration.api.ConfigurationValue;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static com.rhn.outpatient.triage.TriageClinicalThresholds.*;

@Service
public class TriageAssessmentEngine implements OutpatientTriageAssessmentDirectory {
    private static final ZoneId SHANGHAI_ZONE = ZoneId.of("Asia/Shanghai");

    private final OutpatientScheduleAvailabilityDirectory scheduleDirectory;
    private final ExecutionContextProvider contextProvider;
    private final ConfigurationDirectory configuration;
    private final JsonCodec json;

    public TriageAssessmentEngine(OutpatientScheduleAvailabilityDirectory scheduleDirectory,
                                  ExecutionContextProvider contextProvider,
                                  ConfigurationDirectory configuration, JsonCodec json) {
        this.scheduleDirectory = scheduleDirectory;
        this.contextProvider = contextProvider;
        this.configuration = configuration;
        this.json = json;
    }

    @Override
    @Transactional(readOnly = true)
    public BaselineAssessment assess(BaselineInput input) {
        ExecutionContext context = contextProvider.requireCurrent();
        Long organizationId = context.organizationId();
        RuleAssessment rule = assessRules(input);
        List<DepartmentAvailability> departments = organizationId == null ? List.of()
                : scheduleDirectory.listDepartmentAvailability(context.tenantId(), organizationId,
                LocalDate.now(SHANGHAI_ZONE));
        return new BaselineAssessment(rule, localRecommendations(input, departments, resolveRouting(context)), departments.stream()
                .map(value -> new CandidateDepartment(value.departmentId(), value.departmentName(),
                        value.availableSlotCount(), value.scheduledToday())).toList());
    }

    @Override
    public RuleAssessment assessRules(BaselineInput input) {
        List<String> reasons = new ArrayList<>();
        List<String> dangerSigns = new ArrayList<>();
        boolean critical = false;
        boolean warning = false;

        if (input.consciousness() != null && !CONSCIOUSNESS_ALERT.equalsIgnoreCase(input.consciousness())) {
            critical = true;
            add(dangerSigns, "意识状态异常");
            add(reasons, "意识状态异常，需立即评估");
        }
        if (outside(input.temperature(), TEMPERATURE_CRITICAL_LOW, TEMPERATURE_CRITICAL_HIGH, true)) {
            critical = true; add(dangerSigns, "体温严重异常"); add(reasons, "体温达到危急阈值");
        } else if (atLeast(input.temperature(), TEMPERATURE_WARNING)) warning = true;
        if (below(input.systolic(), SYSTOLIC_CRITICAL_LOW) || atLeast(input.systolic(), SYSTOLIC_CRITICAL_HIGH)) {
            critical = true; add(dangerSigns, "收缩压严重异常"); add(reasons, "收缩压达到危急阈值");
        } else if (atLeast(input.systolic(), SYSTOLIC_WARNING)) warning = true;
        if (below(input.diastolic(), DIASTOLIC_CRITICAL_LOW) || atLeast(input.diastolic(), DIASTOLIC_CRITICAL_HIGH)) {
            critical = true; add(dangerSigns, "舒张压严重异常"); add(reasons, "舒张压达到危急阈值");
        } else if (atLeast(input.diastolic(), DIASTOLIC_WARNING)) warning = true;
        if (below(input.pulseRate(), PULSE_CRITICAL_LOW) || above(input.pulseRate(), PULSE_CRITICAL_HIGH)) {
            critical = true; add(dangerSigns, "心率严重异常"); add(reasons, "心率达到危急阈值");
        } else if (between(input.pulseRate(), PULSE_CRITICAL_LOW, PULSE_WARNING_LOW_UPPER)
                || between(input.pulseRate(), PULSE_WARNING_HIGH_LOWER, PULSE_CRITICAL_HIGH)) warning = true;
        if (below(input.respiratoryRate(), RESPIRATORY_CRITICAL_LOW) || above(input.respiratoryRate(), RESPIRATORY_CRITICAL_HIGH)) {
            critical = true; add(dangerSigns, "呼吸频率严重异常"); add(reasons, "呼吸频率达到危急阈值");
        } else if (above(input.respiratoryRate(), RESPIRATORY_WARNING)) warning = true;
        if (below(input.oxygenSaturation(), OXYGEN_CRITICAL)) {
            critical = true; add(dangerSigns, "血氧饱和度低于93%"); add(reasons, "存在低氧血症风险");
        } else if (below(input.oxygenSaturation(), OXYGEN_WARNING)) warning = true;
        if (below(input.bloodGlucose(), GLUCOSE_CRITICAL_LOW) || atLeast(input.bloodGlucose(), GLUCOSE_CRITICAL_HIGH)) {
            critical = true; add(dangerSigns, "血糖达到危急阈值"); add(reasons, "血糖严重异常");
        } else if (between(input.bloodGlucose(), GLUCOSE_CRITICAL_LOW, GLUCOSE_WARNING_LOW_UPPER)
                || between(input.bloodGlucose(), GLUCOSE_WARNING_HIGH_LOWER, GLUCOSE_CRITICAL_HIGH)) warning = true;

        String clinicalText = (textOrEmpty(input.chiefComplaint()) + " " + textOrEmpty(input.symptoms())).toLowerCase(Locale.ROOT);
        boolean stroke = containsAny(clinicalText, "偏瘫", "口角歪斜", "言语不清", "突发肢体麻木");
        boolean chest = containsAny(clinicalText, "胸骨后压榨", "胸部压榨", "心前区压榨", "胸痛伴大汗");
        boolean severeBreathing = containsAny(clinicalText, "严重呼吸困难", "窒息", "咯血不止");
        if (stroke || chest || severeBreathing) {
            add(dangerSigns, stroke ? "疑似脑卒中征象" : chest ? "高危胸痛征象" : "严重呼吸道危险征象");
            add(reasons, "主诉存在需优先处置的危险征象");
        }

        String level;
        if (critical) level = "LEVEL_1_CRITICAL";
        else if ((input.painScore() != null && input.painScore() >= PAIN_SCORE_URGENT) || stroke || chest || severeBreathing) {
            level = "LEVEL_2_URGENT";
            if (input.painScore() != null && input.painScore() >= PAIN_SCORE_URGENT) add(reasons, "疼痛评分达到7分及以上");
        } else if (warning || atLeast(input.temperature(), TEMPERATURE_URGENT)) {
            level = "LEVEL_3_ROUTINE_URGENT";
            add(reasons, "生命体征存在预警，建议30分钟内接诊");
        } else {
            level = "LEVEL_4_NON_URGENT";
            add(reasons, "当前资料未触发急危重规则");
        }
        return new RuleAssessment(level, String.join("；", reasons), List.copyOf(reasons), List.copyOf(dangerSigns));
    }

    /** 解析当前机构的科室推荐映射；未配置或配置不合法时回落内置默认值（与迁移默认值一致）。 */
    TriageDepartmentRouting resolveRouting(ExecutionContext context) {
        if (configuration != null && context.tenantId() != null) {
            ConfigurationValue configured = configuration.resolveCurrent(context.tenantId(), context.subjectId(),
                    context.organizationId(), null, TriageDepartmentRouting.PARAMETER_KEY);
            if (configured != null && configured.value() != null) {
                TriageDepartmentRouting parsed = TriageDepartmentRouting.parse(configured.value());
                if (parsed != null) return parsed;
            }
        }
        return TriageDepartmentRouting.defaults(json);
    }

    List<DepartmentRecommendation> localRecommendations(BaselineInput input, List<DepartmentAvailability> departments,
                                                        TriageDepartmentRouting routing) {
        String text = (textOrEmpty(input.chiefComplaint()) + " " + textOrEmpty(input.symptoms())).toLowerCase(Locale.ROOT);
        LinkedHashMap<Long, DepartmentRecommendation> result = new LinkedHashMap<>();
        for (TriageDepartmentRouting.Rule rule : routing.rules()) {
            if (!triggered(rule, input, text)) continue;
            addMatching(result, departments, routing, rule, alertFor(rule, input, text));
        }
        if (result.isEmpty()) addMatching(result, departments, routing, routing.fallback(), null);
        if (result.isEmpty()) departments.stream().sorted(Comparator
                        .comparing(DepartmentAvailability::scheduledToday).reversed()
                        .thenComparing(Comparator.comparingInt(DepartmentAvailability::availableSlotCount).reversed()))
                .limit(routing.unmatched().limit()).forEach(value -> result.put(value.departmentId(),
                        response(value, routing.unmatched().score(), routing.unmatched().rationale(), null, "LOCAL_ASSIST")));
        return result.values().stream().limit(5).toList();
    }

    private static boolean triggered(TriageDepartmentRouting.Rule rule, BaselineInput input, String text) {
        if (rule.requires() != null && !conditionMet(rule.requires(), input)) return false;
        boolean byCondition = rule.condition() != null && conditionMet(rule.condition(), input);
        return byCondition || (!rule.symptoms().isEmpty() && containsAny(text, rule.symptoms().toArray(String[]::new)));
    }

    private static boolean conditionMet(String condition, BaselineInput input) {
        return switch (condition) {
            case "AGE_BELOW_PEDIATRIC_LIMIT" -> input.age() != null && input.age() < PEDIATRIC_AGE_LIMIT;
            case "BLOOD_PRESSURE_CRISIS" -> atLeast(input.systolic(), SYSTOLIC_CRITICAL_HIGH)
                    || atLeast(input.diastolic(), DIASTOLIC_CRITICAL_HIGH);
            case "FEVER_TEMPERATURE" -> atLeast(input.temperature(), TEMPERATURE_WARNING);
            case "OXYGEN_SATURATION_BELOW_93" -> below(input.oxygenSaturation(), OXYGEN_CRITICAL);
            case "FEMALE" -> GENDER_FEMALE.equals(textOrEmpty(input.gender()));
            default -> false;
        };
    }

    private static String alertFor(TriageDepartmentRouting.Rule rule, BaselineInput input, String text) {
        for (TriageDepartmentRouting.Alert alert : rule.alerts()) {
            boolean unconditional = alert.condition() == null && alert.symptoms().isEmpty();
            if (unconditional || (alert.condition() != null && conditionMet(alert.condition(), input))
                    || (!alert.symptoms().isEmpty() && containsAny(text, alert.symptoms().toArray(String[]::new)))) {
                return alert.text().isEmpty() ? null : alert.text();
            }
        }
        return null;
    }

    private static void addMatching(Map<Long, DepartmentRecommendation> target,
                                    List<DepartmentAvailability> departments, TriageDepartmentRouting routing,
                                    TriageDepartmentRouting.Rule rule, String alert) {
        for (int index = 0; index < rule.targets().size(); index++) {
            TriageDepartmentRouting.Target wanted = rule.targets().get(index);
            int adjusted = Math.max(routing.scoreFloor(), rule.score() - index * routing.scoreStep());
            departments.stream().filter(value -> matches(value, wanted))
                    .sorted(Comparator.comparing(DepartmentAvailability::scheduledToday).reversed()
                            .thenComparing(Comparator.comparingInt(DepartmentAvailability::availableSlotCount).reversed()))
                    .forEach(value -> target.putIfAbsent(value.departmentId(),
                            response(value, adjusted, rule.rationale(), alert, "LOCAL_ASSIST")));
        }
    }

    /** 优先按科室专业编码（诊疗科目，含下级专业）匹配；名称关键字仅作未维护编码科室的兜底。 */
    static boolean matches(DepartmentAvailability department, TriageDepartmentRouting.Target wanted) {
        String specialty = department.specialtyCode();
        if (!wanted.code().isEmpty() && specialty != null
                && (specialty.equals(wanted.code()) || specialty.startsWith(wanted.code() + "."))) return true;
        return !wanted.keyword().isEmpty() && department.departmentName() != null
                && department.departmentName().contains(wanted.keyword());
    }

    private static DepartmentRecommendation response(DepartmentAvailability value, int score,
                                                     String rationale, String alert, String source) {
        return new DepartmentRecommendation(value.departmentId(), value.departmentName(), score, rationale,
                value.availableSlotCount(), alert, value.scheduledToday());
    }

    public static String moreUrgent(String left, String right) {
        return urgency(left) <= urgency(right) ? left : right;
    }

    private static int urgency(String level) {
        return switch (level) {
            case "LEVEL_1_CRITICAL" -> 1;
            case "LEVEL_2_URGENT" -> 2;
            case "LEVEL_3_ROUTINE_URGENT" -> 3;
            default -> 4;
        };
    }

    private static boolean outside(BigDecimal value, double low, double high, boolean highInclusive) {
        return below(value, low) || (highInclusive ? atLeast(value, high) : above(value, high));
    }
    private static boolean below(BigDecimal value, double threshold) {
        return value != null && value.compareTo(BigDecimal.valueOf(threshold)) < 0;
    }
    private static boolean above(BigDecimal value, double threshold) {
        return value != null && value.compareTo(BigDecimal.valueOf(threshold)) > 0;
    }
    private static boolean atLeast(BigDecimal value, double threshold) {
        return value != null && value.compareTo(BigDecimal.valueOf(threshold)) >= 0;
    }
    private static boolean between(BigDecimal value, double lowInclusive, double highInclusive) {
        return value != null && value.compareTo(BigDecimal.valueOf(lowInclusive)) >= 0
                && value.compareTo(BigDecimal.valueOf(highInclusive)) <= 0;
    }
    private static boolean containsAny(String value, String... needles) {
        for (String needle : needles) if (value.contains(needle)) return true;
        return false;
    }
    private static void add(List<String> values, String value) {
        if (!values.contains(value)) values.add(value);
    }
    private static String textOrEmpty(String value) { return value == null ? "" : value.trim(); }
}
