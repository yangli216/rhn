package com.rhn.shared.time;

import com.rhn.shared.api.BusinessException;

import org.junit.jupiter.api.Test;

import java.time.Instant;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class BusinessTimeFactTimeTest {
    @Test
    void missing_fact_time_defaults_to_server_now() {
        Instant before = Instant.now();
        Instant value = BusinessTime.resolveFactTime(null, "X_TIME_IN_FUTURE", "时间");
        assertFalse(value.isBefore(before));
        assertFalse(value.isAfter(Instant.now()));
    }

    @Test
    void past_and_near_future_fact_times_are_kept() {
        Instant past = Instant.parse("2020-01-01T00:00:00Z");
        assertEquals(past, BusinessTime.resolveFactTime(past, "X_TIME_IN_FUTURE", "时间"));
        Instant withinSkew = Instant.now().plusSeconds(120);
        assertEquals(withinSkew, BusinessTime.resolveFactTime(withinSkew, "X_TIME_IN_FUTURE", "时间"));
    }

    @Test
    void fact_time_beyond_clock_skew_is_rejected_with_stable_code() {
        BusinessException error = assertThrows(BusinessException.class, () -> BusinessTime.resolveFactTime(
                Instant.now().plusSeconds(600), "X_TIME_IN_FUTURE", "收货时间"));
        assertEquals("X_TIME_IN_FUTURE", error.code());
        assertTrue(error.getMessage().contains("收货时间"));
    }
}
