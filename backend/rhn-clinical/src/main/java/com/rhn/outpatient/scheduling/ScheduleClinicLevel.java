package com.rhn.outpatient.scheduling;

/** 号别（字典 SC_CLINIC_LEVEL）：排班的结构化属性，不再按名称关键字推断。 */
public enum ScheduleClinicLevel {
    GENERAL, ASSOCIATE_EXPERT, EXPERT, FAMOUS;

    /** 非普通号即专家类号别（副高专家、专家、名医）。 */
    public boolean isExpertClass() {
        return this != GENERAL;
    }

    /** 缺省或空值按普通号处理；非法编码抛出 IllegalArgumentException。 */
    public static ScheduleClinicLevel of(String code) {
        return code == null || code.isBlank() ? GENERAL : valueOf(code.trim());
    }
}
