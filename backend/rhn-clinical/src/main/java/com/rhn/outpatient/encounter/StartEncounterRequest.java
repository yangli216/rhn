package com.rhn.outpatient.encounter;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;
import jakarta.validation.constraints.NotEmpty;

import java.math.BigInteger;
import java.util.Map;

public record StartEncounterRequest(
        @Size(max = 128) String commandCode,
        @NotEmpty Map<String, Boolean> factorResults,
        @Size(max = 128) String terminalCode,
        @Min(0) BigInteger expectedRevision
) {
}
