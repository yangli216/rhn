package com.rhn.platform.printing.api;

import java.util.Map;

/** Controlled publication and delivery for a page placed by a clinical workflow. */
public interface OrderSheetPrinting {
    Version selectOrderSheetVersion(String taskCode, String purpose);

    PrintReceipt generateOrderSheetPage(Version version, PrintDataSnapshot data, String purpose,
                                        FixedOrderSheetLayout.Slice slice, Long originalJobId, String reprintReason);

    PrintReceipt orderSheetReceipt(Long jobId);

    record Version(String taskCode, Long templateVersionId, int versionNo, Long bindingId,
                   Long implementationId, String configJson) {}
}
