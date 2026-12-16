package com.rhn.inpatient.application;

import com.rhn.billing.api.InpatientBillingDirectory;
import com.rhn.billing.api.InpatientBillingDirectory.BillingSummarySnapshot;
import com.rhn.healthcore.api.AllergyDirectory;
import com.rhn.healthcore.api.AllergyDirectory.AllergySnapshot;
import com.rhn.healthcore.api.EncounterDiagnosisDirectory;
import com.rhn.healthcore.api.EncounterDiagnosisDirectory.DiagnosisSnapshot;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.healthcore.api.ResidentDirectory.ResidentSnapshot;
import com.rhn.inpatient.api.InpatientNursingViews.NursingAssessment;
import com.rhn.inpatient.api.InpatientViews.BootstrapView;
import com.rhn.inpatient.api.InpatientViews.EpisodeView;
import com.rhn.inpatient.api.InpatientViews.InsuranceRegistrationView;
import com.rhn.inpatient.api.InpatientViews.StationPatientSummaryView;
import com.rhn.inpatient.api.InpatientViews.StationSummaryListView;
import com.rhn.inpatient.domain.InpatientEpisodeDetail;
import com.rhn.inpatient.domain.InpatientNursingRecord;
import com.rhn.inpatient.domain.InpatientObservation;
import com.rhn.inpatient.domain.InpatientObservationGroup;
import com.rhn.inpatient.domain.InpatientOrderTask;
import com.rhn.inpatient.domain.InpatientOrderTaskStatus;
import com.rhn.inpatient.domain.InpatientOrderWorkflow;
import com.rhn.inpatient.infrastructure.InpatientEpisodeDetailRepository;
import com.rhn.inpatient.infrastructure.InpatientNursingRecordRepository;
import com.rhn.inpatient.infrastructure.InpatientObservationGroupRepository;
import com.rhn.inpatient.infrastructure.InpatientObservationRepository;
import com.rhn.inpatient.infrastructure.InpatientOrderTaskRepository;
import com.rhn.inpatient.infrastructure.InpatientOrderWorkflowRepository;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.platform.organization.api.StaffView;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class InpatientStationSummaryServiceTest {
    private static final Long TENANT_ID = 1L;
    private static final Long ORG_ID = 10L;
    private static final Long DEPT_ID = 20L;

    private final InpatientApplicationService inpatient = mock(InpatientApplicationService.class);
    private final ResidentDirectory residents = mock(ResidentDirectory.class);
    private final EncounterDiagnosisDirectory diagnoses = mock(EncounterDiagnosisDirectory.class);
    private final AllergyDirectory allergies = mock(AllergyDirectory.class);
    private final InpatientBillingDirectory billing = mock(InpatientBillingDirectory.class);
    private final OrganizationDirectory organizations = mock(OrganizationDirectory.class);
    private final InpatientEpisodeDetailRepository episodeDetails = mock(InpatientEpisodeDetailRepository.class);
    private final InpatientNursingRecordRepository nursingRecords = mock(InpatientNursingRecordRepository.class);
    private final InpatientObservationGroupRepository observationGroups = mock(InpatientObservationGroupRepository.class);
    private final InpatientObservationRepository observations = mock(InpatientObservationRepository.class);
    private final InpatientOrderWorkflowRepository workflows = mock(InpatientOrderWorkflowRepository.class);
    private final InpatientOrderTaskRepository orderTasks = mock(InpatientOrderTaskRepository.class);
    private final ExecutionContextProvider contextProvider = mock(ExecutionContextProvider.class);

    private final JsonCodec jsonCodec = new JsonCodec() {
        private final ObjectMapper mapper = JsonMapper.builder().findAndAddModules().build();

        @Override public String write(Object value) { return mapper.writeValueAsString(value); }
        @Override public JsonNode readTree(String value) { return mapper.readTree(value); }
        @Override public <T> T read(String value, Class<T> type) { return mapper.readValue(value, type); }
        @Override @SuppressWarnings("unchecked")
        public Map<String, Object> readObject(String value) { return mapper.readValue(value, LinkedHashMap.class); }
    };

    private InpatientStationSummaryService service;

    @BeforeEach
    void setUp() {
        when(contextProvider.requireCurrent()).thenReturn(new ExecutionContext(
                TENANT_ID, 50L, "doctor-1", "corr-1", Set.of("INPATIENT.ACCESS"),
                ORG_ID, DEPT_ID, "DEPARTMENT", Set.of(), Set.of(), 99L));
        service = new InpatientStationSummaryService(
                inpatient, residents, diagnoses, allergies, billing, organizations,
                episodeDetails, nursingRecords, observationGroups, observations,
                workflows, orderTasks, jsonCodec, contextProvider);
    }

    @Test
    void returns_empty_summary_without_touching_downstream_queries_when_no_episodes() {
        when(inpatient.bootstrap("ACTIVE", null)).thenReturn(new BootstrapView(List.of(), List.of()));

        StationSummaryListView result = service.summarize(null);

        assertTrue(result.patients().isEmpty());
        verifyNoInteractions(residents, diagnoses, allergies, billing, organizations,
                episodeDetails, nursingRecords, observationGroups, observations, workflows, orderTasks);
    }

    @Test
    void aggregates_clinical_safety_billing_weight_and_order_counts_in_batch() {
        EpisodeView ep1 = episode(101L, 1001L, 201L, "ZY001");
        EpisodeView ep2 = episode(102L, 1002L, 202L, "ZY002");
        when(inpatient.bootstrap("ACTIVE", null)).thenReturn(new BootstrapView(List.of(), List.of(ep1, ep2)));

        when(residents.requireSnapshots(eq(TENANT_ID), any())).thenReturn(Map.of(
                201L, new ResidentSnapshot(201L, "HR01", "张三", "1", LocalDate.of(1980, 1, 1), "13800138000", false),
                202L, new ResidentSnapshot(202L, "HR02", "李四", "2", LocalDate.of(1975, 5, 5), null, false)));

        InpatientEpisodeDetail detail1 = mock(InpatientEpisodeDetail.class);
        when(detail1.episodeId()).thenReturn(101L);
        when(detail1.responsibleNurseId()).thenReturn(301L);
        when(episodeDetails.findByTenantIdAndEpisodeIdIn(eq(TENANT_ID), any())).thenReturn(List.of(detail1));
        when(organizations.listStaff(TENANT_ID)).thenReturn(List.of(
                new StaffView(301L, 0L, "N01", "王护士", "2", "ACTIVE", Instant.now(), Instant.now())));

        when(diagnoses.findActiveDiagnosesByEncounters(eq(TENANT_ID), any(), eq("ADMISSION"))).thenReturn(Map.of(
                1001L, List.of(
                        new DiagnosisSnapshot(1L, 1001L, "ADMISSION", "I10", "原发性高血压", "SECONDARY", "CONFIRMED", "ACTIVE"),
                        new DiagnosisSnapshot(2L, 1001L, "ADMISSION", "J44.900", "慢性阻塞性肺疾病", "PRIMARY", "CONFIRMED", "ACTIVE")),
                1002L, List.of(
                        new DiagnosisSnapshot(3L, 1002L, "ADMISSION", "J18.900", "肺炎", "SECONDARY", "PROVISIONAL", "ACTIVE"))));

        when(allergies.activeForResidents(eq(TENANT_ID), any())).thenReturn(Map.of(
                201L, List.of(
                        new AllergySnapshot(11L, 1L, "ALLERGY", "DRUG", "HIGH", "SEVERE", null, "C01", "青霉素", "皮疹"),
                        new AllergySnapshot(12L, 2L, "ALLERGY", "DRUG", "HIGH", "MODERATE", null, "C02", "青霉素", "皮疹"),
                        new AllergySnapshot(13L, 3L, "ALLERGY", "DRUG", "LOW", "MILD", null, "C03", "头孢曲松", "瘙痒")),
                202L, List.of(
                        new AllergySnapshot(14L, null, "NO_KNOWN_DRUG_ALLERGY", "DRUG", null, null, null, null, null, null))));

        when(billing.summarizeAccounts(eq(TENANT_ID), any(), eq("CNY"))).thenReturn(Map.of(
                1001L, new BillingSummarySnapshot(new BigDecimal("1000.00"), new BigDecimal("1500.00"),
                        new BigDecimal("-500.00"), true),
                1002L, new BillingSummarySnapshot(new BigDecimal("3000.00"), new BigDecimal("800.00"),
                        new BigDecimal("2200.00"), false)));

        InpatientNursingRecord latestRec = mock(InpatientNursingRecord.class);
        when(latestRec.episodeId()).thenReturn(101L);
        when(latestRec.assessmentJson()).thenReturn(jsonCodec.write(new NursingAssessment(
                "ADMISSION", "WALKING", "NORMAL", "INDEPENDENT", "ASSISTED", "INTACT", "NORMAL",
                "HIGH", "MEDIUM", 2, List.of("防脱管"), "重点交班", List.of())));
        when(nursingRecords.findByTenantIdAndEpisodeIdInAndRecordTypeOrderByOccurredAtDescIdDesc(
                eq(TENANT_ID), any(), eq("ASSESSMENT"))).thenReturn(List.of(latestRec));

        InpatientObservationGroup latestGroup = mock(InpatientObservationGroup.class);
        when(latestGroup.id()).thenReturn(701L);
        when(latestGroup.episodeId()).thenReturn(101L);
        InpatientObservationGroup olderGroup = mock(InpatientObservationGroup.class);
        when(olderGroup.id()).thenReturn(700L);
        when(olderGroup.episodeId()).thenReturn(101L);
        when(observationGroups.findByTenantIdAndEpisodeIdInOrderByMeasuredAtDescIdDesc(eq(TENANT_ID), any()))
                .thenReturn(List.of(latestGroup, olderGroup));

        InpatientObservation latestWeight = mock(InpatientObservation.class);
        when(latestWeight.observationGroupId()).thenReturn(701L);
        when(latestWeight.observationCode()).thenReturn("BODY_WEIGHT");
        when(latestWeight.valueNumber()).thenReturn(new BigDecimal("68.5"));
        InpatientObservation olderWeight = mock(InpatientObservation.class);
        when(olderWeight.observationGroupId()).thenReturn(700L);
        when(olderWeight.observationCode()).thenReturn("BODY_WEIGHT");
        when(olderWeight.valueNumber()).thenReturn(new BigDecimal("69.0"));
        when(observations.findByTenantIdAndObservationGroupIdInOrderByObservationGroupIdAscIdAsc(eq(TENANT_ID), any()))
                .thenReturn(List.of(latestWeight, olderWeight));

        InpatientOrderWorkflow draftWf = mock(InpatientOrderWorkflow.class);
        when(draftWf.requestId()).thenReturn(801L);
        when(draftWf.episodeId()).thenReturn(101L);
        when(draftWf.workflowStatus()).thenReturn("DRAFT");
        InpatientOrderWorkflow signedWf = mock(InpatientOrderWorkflow.class);
        when(signedWf.requestId()).thenReturn(802L);
        when(signedWf.episodeId()).thenReturn(101L);
        when(signedWf.workflowStatus()).thenReturn("SIGNED");
        InpatientOrderWorkflow activeWf = mock(InpatientOrderWorkflow.class);
        when(activeWf.requestId()).thenReturn(803L);
        when(activeWf.episodeId()).thenReturn(101L);
        when(activeWf.workflowStatus()).thenReturn("ACTIVE");
        when(workflows.findByTenantIdAndEpisodeIdInOrderByUpdatedAtDesc(eq(TENANT_ID), any()))
                .thenReturn(List.of(draftWf, signedWf, activeWf));

        InpatientOrderTask overdueTask = mock(InpatientOrderTask.class);
        when(overdueTask.requestId()).thenReturn(803L);
        when(overdueTask.scheduledAt()).thenReturn(Instant.now().minus(1, ChronoUnit.HOURS));
        InpatientOrderTask upcomingTask = mock(InpatientOrderTask.class);
        when(upcomingTask.requestId()).thenReturn(803L);
        when(upcomingTask.scheduledAt()).thenReturn(Instant.now().plus(2, ChronoUnit.HOURS));
        when(orderTasks.findByTenantIdAndRequestIdInAndStatusOrderByScheduledAtAsc(
                eq(TENANT_ID), any(), eq(InpatientOrderTaskStatus.PLANNED)))
                .thenReturn(List.of(overdueTask, upcomingTask));

        StationSummaryListView summary = service.summarize("ACTIVE");

        assertEquals(2, summary.patients().size());
        StationPatientSummaryView first = summary.patients().get(0);
        assertEquals(101L, first.episodeId());
        assertEquals("13800138000", first.residentPhone());
        assertEquals(301L, first.responsibleNurseId());
        assertEquals("王护士", first.responsibleNurseName());
        assertEquals("J44.900", first.primaryDiagnosisCode());
        assertEquals("慢性阻塞性肺疾病", first.primaryDiagnosisDisplay());
        assertEquals("ALLERGY", first.allergyStatus());
        assertEquals(List.of("青霉素", "头孢曲松"), first.allergySubstances());
        assertEquals("HIGH", first.fallRiskLevel());
        assertEquals("MEDIUM", first.pressureInjuryRiskLevel());
        assertEquals(List.of("跌倒高风险", "防脱管"), first.riskFlags());
        assertEquals(new BigDecimal("1000.00"), first.depositAmount());
        assertEquals(new BigDecimal("1500.00"), first.totalChargeAmount());
        assertEquals(new BigDecimal("-500.00"), first.balanceAmount());
        assertTrue(first.arrears());
        assertEquals(new BigDecimal("68.5"), first.latestWeightKg());
        assertEquals(1, first.draftOrderCount());
        assertEquals(1, first.pendingVerificationOrderCount());
        assertEquals(2, first.pendingTaskCount());
        assertEquals(1, first.overdueTaskCount());

        StationPatientSummaryView second = summary.patients().get(1);
        assertEquals("肺炎", second.primaryDiagnosisDisplay());
        assertEquals("NO_KNOWN", second.allergyStatus());
        assertTrue(second.allergySubstances().isEmpty());
        assertFalse(second.arrears());
        assertNull(second.responsibleNurseName());
        assertNull(second.latestWeightKg());

        verify(diagnoses, times(1)).findActiveDiagnosesByEncounters(eq(TENANT_ID), any(), eq("ADMISSION"));
        verify(allergies, times(1)).activeForResidents(eq(TENANT_ID), any());
        verify(billing, times(1)).summarizeAccounts(eq(TENANT_ID), any(), eq("CNY"));
    }

    private static EpisodeView episode(Long episodeId, Long encounterId, Long residentId, String episodeNo) {
        return new EpisodeView(
                episodeId, 0L, episodeNo, "ADMITTED", residentId, "患者" + residentId, "HR" + residentId,
                "1", LocalDate.of(1980, 1, 1), ORG_ID, DEPT_ID, "综合病区", DEPT_ID, "内科",
                encounterId, "ENC" + encounterId, 100L, "综合病区", 200L, "101房", 300L, "01床",
                "GENERAL", "OUTPATIENT", null, "WALKING", "GENERAL", "SELF_PAY",
                null, null, null, null, null,
                "LEVEL_I", "NORMAL", 88L, "李医生", Instant.now(), null, null, null,
                InsuranceRegistrationView.notRequired());
    }
}
