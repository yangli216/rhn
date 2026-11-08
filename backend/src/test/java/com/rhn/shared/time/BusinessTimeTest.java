package com.rhn.shared.time;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;

class BusinessTimeTest {
    @Test
    void usesShanghaiZone() {
        assertThat(BusinessTime.ZONE.getId()).isEqualTo("Asia/Shanghai");
    }

    @Test
    void convertsBetweenInstantAndBusinessDate() {
        LocalDate date = LocalDate.of(2026, 3, 5);
        Instant start = BusinessTime.startOfDay(date);
        assertThat(start).isEqualTo(Instant.parse("2026-03-04T16:00:00Z"));
        assertThat(BusinessTime.toLocalDate(start)).isEqualTo(date);
        assertThat(BusinessTime.toLocalDate(start.minusSeconds(1))).isEqualTo(date.minusDays(1));
    }

    @Test
    void todayMatchesZoneClock() {
        LocalDate expected = LocalDate.now(BusinessTime.ZONE);
        assertThat(BusinessTime.today()).isBetween(expected.minusDays(1), expected.plusDays(1));
    }
}
