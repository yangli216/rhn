package com.rhn.outpatient.ordering;

import java.math.BigDecimal;
import java.util.Locale;
import java.util.Optional;

/**
 * 疗程单位到天数的换算。标准编码为 UCUM：d / wk / mo（月按 30 天）。
 * 其余写法仅为存量数据兼容（历史上存过 DAY/WEEK/MONTH、D/W 及中文），新数据不应再产生；
 * 方案模板的疗程单位为 d/w/m，其中 m 表示月（疗程语境下不是 UCUM 的“米”）。
 */
final class DurationUnits {
    private static final BigDecimal DAYS_PER_WEEK = BigDecimal.valueOf(7);
    private static final BigDecimal DAYS_PER_MONTH = BigDecimal.valueOf(30);

    private DurationUnits() {}

    /** 无法识别的单位返回 empty，由调用方决定是否拒绝。 */
    static Optional<BigDecimal> toDays(BigDecimal value, String unit) {
        if (value == null || unit == null) return Optional.empty();
        String key = unit.trim();
        switch (key) { // 中文存量值
            case "天", "日" -> { return Optional.of(value); }
            case "周" -> { return Optional.of(value.multiply(DAYS_PER_WEEK)); }
            case "月" -> { return Optional.of(value.multiply(DAYS_PER_MONTH)); }
            default -> { }
        }
        return switch (key.toLowerCase(Locale.ROOT)) {
            case "d", "day" -> Optional.of(value);
            case "wk", "w", "week" -> Optional.of(value.multiply(DAYS_PER_WEEK));
            case "mo", "m", "month" -> Optional.of(value.multiply(DAYS_PER_MONTH));
            default -> Optional.empty();
        };
    }
}
