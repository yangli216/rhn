package com.rhn.shared.time;

import com.rhn.shared.api.BusinessErrors;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;

/**
 * 业务时间唯一入口：业务时区（Asia/Shanghai）与落库时间口径。禁止在业务代码中使用无时区的 now() 或硬编码时区。
 * <ul>
 *   <li>操作/记录时间（发药、收款、签发等）：一律取服务器时钟 {@code Instant.now()}，请求不携带；</li>
 *   <li>用户选择的业务事实时间（收货、观察、起病等）：经 {@link #resolveFactTime} 缺省取服务器当前时间，
 *       晚于服务器当前时间 + {@link #CLOCK_SKEW} 的值以稳定错误码拒绝。</li>
 * </ul>
 */
public final class BusinessTime {
    public static final String ZONE_ID = "Asia/Shanghai";
    public static final ZoneId ZONE = ZoneId.of(ZONE_ID);
    /** 容忍的客户端时钟偏差；晚于服务器当前时间超过该值的业务事实时间视为未来时间。 */
    public static final Duration CLOCK_SKEW = Duration.ofMinutes(5);

    private BusinessTime() {
    }

    public static LocalDate today() {
        return LocalDate.now(ZONE);
    }

    public static LocalDateTime nowLocal() {
        return LocalDateTime.now(ZONE);
    }

    public static Instant startOfDay(LocalDate date) {
        return date.atStartOfDay(ZONE).toInstant();
    }

    public static LocalDate toLocalDate(Instant instant) {
        return instant.atZone(ZONE).toLocalDate();
    }

    /** 业务事实时间：缺省取服务器当前时间；晚于当前时间 + {@link #CLOCK_SKEW} 则以 {@code errorCode} 拒绝。 */
    public static Instant resolveFactTime(Instant value, String errorCode, String label) {
        Instant now = Instant.now();
        if (value == null) return now;
        if (value.isAfter(now.plus(CLOCK_SKEW))) {
            throw BusinessErrors.badRequest(errorCode, label + "不能晚于当前时间");
        }
        return value;
    }
}
