package com.rhn.platform.printing.api;

import java.util.List;
import java.util.Map;

/** Layout operations for a published order sheet canvas and its authorized data snapshot. */
public interface FixedOrderSheetLayout {
    Measurement measureOrderSheet(String configJson, Map<String, Object> snapshot);

    byte[] renderOrderSheetPage(String configJson, Map<String, Object> snapshot, Slice slice);

    /** Order footprints correspond to snapshot order, with the header excluded from page capacity. */
    record Measurement(int pageCapacity, List<Integer> orderLineCounts) {
        public Measurement { orderLineCounts = List.copyOf(orderLineCounts); }
    }

    /** Line offsets are zero-based. Include the form only when printing to a fresh sheet. */
    record Slice(int sourceLine, int pageLine, int lineCount, boolean includeForm) {}
}
