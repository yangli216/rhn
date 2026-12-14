package com.rhn.platform.printing.api;

/** Additional business-scope checks for outputs of a particular source type. */
public interface PrintSourceAccess {
    boolean supports(String sourceType);

    void requireAccess(PrintSourceRef source, Long organizationId, Long departmentId);

    default boolean requiresUnclippedOutput() { return false; }

    default void requireReprint(String taskCode, PrintSourceRef source, long sourceVersion) {}
}
