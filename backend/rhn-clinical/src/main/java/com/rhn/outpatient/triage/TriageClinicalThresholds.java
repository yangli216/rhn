package com.rhn.outpatient.triage;

/**
 * 预检分诊确定性规则的临床阈值集中定义。
 *
 * <p>来源说明：数值沿用本系统分诊规则初版（未引用某一外部标准的原文），属于最低安全分级的固定临床规则，
 * 因此集中为常量而不做租户/机构配置化，避免被误改后降低安全分级；调整须经临床负责人确认并同步测试。
 * 科室推荐分值与症状映射属于运营配置，见 {@link TriageDepartmentRouting}。
 */
final class TriageClinicalThresholds {
    private TriageClinicalThresholds() { }

    /** 字典 RESIDENT_GENDER 的女性代码（0 未知、1 男、2 女、9 未说明）。 */
    static final String GENDER_FEMALE = "2";
    static final String CONSCIOUSNESS_ALERT = "ALERT";

    /** 儿科接诊年龄上限（不含）。 */
    static final int PEDIATRIC_AGE_LIMIT = 14;

    static final double TEMPERATURE_CRITICAL_LOW = 35;
    static final double TEMPERATURE_CRITICAL_HIGH = 40;
    static final double TEMPERATURE_WARNING = 37.3;
    static final double TEMPERATURE_URGENT = 38;

    static final double SYSTOLIC_CRITICAL_LOW = 80;
    static final double SYSTOLIC_CRITICAL_HIGH = 180;
    static final double SYSTOLIC_WARNING = 150;
    static final double DIASTOLIC_CRITICAL_LOW = 50;
    static final double DIASTOLIC_CRITICAL_HIGH = 110;
    static final double DIASTOLIC_WARNING = 95;

    static final double PULSE_CRITICAL_LOW = 45;
    static final double PULSE_CRITICAL_HIGH = 130;
    static final double PULSE_WARNING_LOW_UPPER = 55;
    static final double PULSE_WARNING_HIGH_LOWER = 100;

    static final double RESPIRATORY_CRITICAL_LOW = 8;
    static final double RESPIRATORY_CRITICAL_HIGH = 30;
    static final double RESPIRATORY_WARNING = 24;

    static final double OXYGEN_CRITICAL = 93;
    static final double OXYGEN_WARNING = 95;

    static final double GLUCOSE_CRITICAL_LOW = 2.8;
    static final double GLUCOSE_CRITICAL_HIGH = 16.7;
    static final double GLUCOSE_WARNING_LOW_UPPER = 3.9;
    static final double GLUCOSE_WARNING_HIGH_LOWER = 11.1;

    static final int PAIN_SCORE_URGENT = 7;
}
