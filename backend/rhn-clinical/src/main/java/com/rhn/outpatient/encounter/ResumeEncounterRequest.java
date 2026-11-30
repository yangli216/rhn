package com.rhn.outpatient.encounter;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;

import java.math.BigInteger;

public record ResumeEncounterRequest(
        @Size(max = 128) String commandCode,
        @Size(max = 128) String terminalCode,
        @Min(0) BigInteger expectedRevision
) {}
