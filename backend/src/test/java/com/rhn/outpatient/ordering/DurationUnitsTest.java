package com.rhn.outpatient.ordering;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class DurationUnitsTest {
    private static final BigDecimal TWO = BigDecimal.valueOf(2);

    @Test
    void convertsStandardUcumUnits() {
        assertThat(DurationUnits.toDays(TWO, "d")).contains(TWO);
        assertThat(DurationUnits.toDays(TWO, "wk")).hasValueSatisfying(v -> assertThat(v).isEqualByComparingTo("14"));
        assertThat(DurationUnits.toDays(TWO, "mo")).hasValueSatisfying(v -> assertThat(v).isEqualByComparingTo("60"));
    }

    @Test
    void keepsLegacyStoredValuesCompatible() {
        assertThat(DurationUnits.toDays(TWO, "DAY")).contains(TWO);
        assertThat(DurationUnits.toDays(TWO, "天")).contains(TWO);
        assertThat(DurationUnits.toDays(TWO, "W")).hasValueSatisfying(v -> assertThat(v).isEqualByComparingTo("14"));
        assertThat(DurationUnits.toDays(TWO, "周")).hasValueSatisfying(v -> assertThat(v).isEqualByComparingTo("14"));
        assertThat(DurationUnits.toDays(TWO, "MONTH")).hasValueSatisfying(v -> assertThat(v).isEqualByComparingTo("60"));
        assertThat(DurationUnits.toDays(TWO, "月")).hasValueSatisfying(v -> assertThat(v).isEqualByComparingTo("60"));
    }

    @Test
    void acceptsPlanTemplateUnits() {
        assertThat(DurationUnits.toDays(TWO, "w")).hasValueSatisfying(v -> assertThat(v).isEqualByComparingTo("14"));
        assertThat(DurationUnits.toDays(TWO, "m")).hasValueSatisfying(v -> assertThat(v).isEqualByComparingTo("60"));
    }

    @Test
    void unknownOrBlankUnitIsNotConverted() {
        assertThat(DurationUnits.toDays(TWO, "h")).isEmpty();
        assertThat(DurationUnits.toDays(TWO, "fortnight")).isEmpty();
        assertThat(DurationUnits.toDays(TWO, " ")).isEmpty();
        assertThat(DurationUnits.toDays(TWO, null)).isEmpty();
    }
}
