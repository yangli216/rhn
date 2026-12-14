package com.rhn.inpatient.application;

import com.rhn.shared.context.ExecutionContext;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.HexFormat;

final class InpatientPrintVersion {
    private InpatientPrintVersion() {}

    static boolean canPrint(ExecutionContext context) {
        return context.subjectId() != null && context.organizationId() != null && context.departmentId() != null
                && (context.hasAuthority("ROLE_ADMIN")
                || (context.hasAuthority("INPATIENT.ACCESS") && context.hasAuthority("INPATIENT.NURSING_RECORD")));
    }

    static String digest(Object... data) {
        try {
            byte[] value = Arrays.deepToString(data).getBytes(StandardCharsets.UTF_8);
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }

    static long asVersion(String token) {
        return Long.parseUnsignedLong(token.substring(0, 16), 16) & Long.MAX_VALUE;
    }
}
