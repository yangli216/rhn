package com.rhn.inpatient.api;

import java.time.Instant;
import java.util.List;

public record InpatientOrderSheetView(
        Long episodeId, String sheetType, boolean readOnly, String organizationName, String departmentName,
        String wardName, String bedNo, String patientName, String admissionNo, String genderText, String ageText,
        List<InpatientOrderSheetRow> orders) {
    public InpatientOrderSheetView { orders = List.copyOf(orders); }

    public record InpatientOrderSheetRow(String rowKey, Long orderId, long revision, String orderText, String orderingDoctor,
                      Instant startedAt, String verifyingNurse, Instant stoppedAt, String stoppingDoctor,
                      String stopVerifyingNurse, Instant stopVerifiedAt, boolean canVerifyStop,
                      Instant orderedAt, Instant executedAt, String executingNurse, String executionResult) {}
}
