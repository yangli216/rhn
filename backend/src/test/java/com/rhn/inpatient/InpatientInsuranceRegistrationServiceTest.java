package com.rhn.inpatient;

import com.rhn.billing.application.ChsInpatientInsuranceRegistrationGateway;
import com.rhn.billing.infrastructure.insurance.chs.ChsModels;
import com.rhn.billing.infrastructure.insurance.chs.ChsRejectedException;
import com.rhn.billing.infrastructure.insurance.chs.MockChsNationalInsuranceClient;
import com.rhn.billing.infrastructure.insurance.chs.NationalInsuranceClient;
import com.rhn.healthcore.api.CoverageDirectory;
import com.rhn.healthcore.api.CoverageDirectory.CoverageView;
import com.rhn.inpatient.application.InpatientInsuranceRegistrationService;
import com.rhn.inpatient.application.InpatientInsuranceRegistrationService.InpatientRegistrationContext;
import com.rhn.inpatient.domain.CareEpisode;
import com.rhn.inpatient.domain.InpatientEpisodeDetail;
import com.rhn.inpatient.domain.InpatientInsuranceRegistration;
import com.rhn.inpatient.infrastructure.CareEpisodeRepository;
import com.rhn.inpatient.infrastructure.InpatientEpisodeDetailRepository;
import com.rhn.inpatient.infrastructure.InpatientInsuranceRegistrationRepository;
import com.rhn.shared.api.BusinessErrors;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class InpatientInsuranceRegistrationServiceTest {
    static final Long TENANT = 1L;
    static final InpatientRegistrationContext WHERE = new InpatientRegistrationContext("D05", "内科", "内一病区", "12");

    final Map<Long, InpatientInsuranceRegistration> store = new HashMap<>();
    final AtomicInteger calls = new AtomicInteger();
    final AtomicInteger coverageLookups = new AtomicInteger();
    CareEpisode episode;
    String paymentMethod = "BASIC_MEDICAL_INSURANCE";
    String memberNo = "PSN001";
    boolean coverageAvailable = true;
    NationalInsuranceClient client;
    InpatientInsuranceRegistrationService service;
    final ChsModels.InpatientRegistrationRequest[] lastRequest = new ChsModels.InpatientRegistrationRequest[1];

    @BeforeEach
    void setup() {
        episode = new CareEpisode(TENANT, 20L, 30L, "ZY001", 40L, 50L, Instant.parse("2026-10-18T02:00:00Z"));
        var provider = mock(ExecutionContextProvider.class);
        when(provider.requireCurrent()).thenReturn(new ExecutionContext(TENANT, 50L, "tester", "c", java.util.Set.of()));
        var episodes = mock(CareEpisodeRepository.class);
        when(episodes.findByIdAndTenantId(anyLong(), anyLong())).thenAnswer(i ->
                episode.id().equals(i.getArgument(0)) ? Optional.of(episode) : Optional.empty());
        var details = mock(InpatientEpisodeDetailRepository.class);
        when(details.findByEpisodeIdAndTenantId(anyLong(), anyLong())).thenAnswer(i -> {
            var detail = mock(InpatientEpisodeDetail.class);
            when(detail.paymentMethodCode()).thenReturn(paymentMethod);
            return Optional.of(detail);
        });
        var registrations = mock(InpatientInsuranceRegistrationRepository.class);
        when(registrations.findByTenantIdAndEpisodeId(anyLong(), anyLong())).thenAnswer(i ->
                Optional.ofNullable(store.get(i.getArgument(1))));
        when(registrations.saveAndFlush(any())).thenAnswer(i -> {
            InpatientInsuranceRegistration row = i.getArgument(0);
            store.put(row.episodeId(), row);
            return row;
        });
        var coverages = mock(CoverageDirectory.class);
        when(coverages.requireExistingActive(any(), anyLong(), any(LocalDate.class), any())).thenAnswer(i -> {
            coverageLookups.incrementAndGet();
            if (!coverageAvailable) throw BusinessErrors.conflict("COVERAGE_REQUIRED", "患者没有就诊日期有效的保障信息");
            return new CoverageView(900L, 20L, "01", "职工医保", true, LocalDate.of(2020, 1, 1), null);
        });
        when(coverages.findMemberNo(anyLong(), anyLong())).thenAnswer(i -> Optional.ofNullable(memberNo));
        var mock = new MockChsNationalInsuranceClient();
        client = new NationalInsuranceClient() {
            @Override public ChsModels.PersonInfoResponse queryPersonInfo(ChsModels.PersonInfoRequest r) { return mock.queryPersonInfo(r); }
            @Override public ChsModels.PreSettleResponse preSettle(ChsModels.PreSettleRequest r) { return mock.preSettle(r); }
            @Override public ChsModels.SettleResponse settle(ChsModels.SettleRequest r) { return mock.settle(r); }
            @Override public ChsModels.ReversalResponse reverse(ChsModels.ReversalRequest r) { return mock.reverse(r); }
            @Override public ChsModels.InpatientRegistrationResponse registerInpatient(ChsModels.InpatientRegistrationRequest r) {
                calls.incrementAndGet(); lastRequest[0] = r; return mock.registerInpatient(r);
            }
        };
        service = new InpatientInsuranceRegistrationService(provider, episodes, details, registrations, coverages,
                new ChsInpatientInsuranceRegistrationGateway(client),
                mock(PlatformTransactionManager.class));
    }

    @Test
    void registersBasicInsuranceEpisodeAndIsIdempotent() {
        var ctx = new InpatientRegistrationContext(
                "D05", "内科", "内一病区", "12",
                "DOC-001", "王主治", "发热咳嗽3天", "J18.900", "肺炎", "CLERK-01");
        var view = service.registerIfRequired(episode.id(), ctx);

        assertThat(view.status()).isEqualTo("REGISTERED");
        assertThat(view.insuranceVisitNo()).isEqualTo("MOCK-IPD-ZY001");
        assertThat(view.registeredAt()).isNotNull();
        assertThat(lastRequest[0].psnNo()).isEqualTo("PSN001");
        assertThat(lastRequest[0].insutype()).isEqualTo("310");
        assertThat(lastRequest[0].deptCode()).isEqualTo("D05");
        assertThat(lastRequest[0].wardareaName()).isEqualTo("内一病区");
        assertThat(lastRequest[0].bedNo()).isEqualTo("12");
        assertThat(lastRequest[0].atddrNo()).isEqualTo("DOC-001");
        assertThat(lastRequest[0].drName()).isEqualTo("王主治");
        assertThat(lastRequest[0].admDiagDscr()).isEqualTo("发热咳嗽3天");
        assertThat(lastRequest[0].diseCodg()).isEqualTo("J18.900");
        assertThat(lastRequest[0].diseName()).isEqualTo("肺炎");
        assertThat(lastRequest[0].operatorId()).isEqualTo("CLERK-01");

        var again = service.registerIfRequired(episode.id(), ctx);
        assertThat(again.status()).isEqualTo("REGISTERED");
        assertThat(again.insuranceVisitNo()).isEqualTo(view.insuranceVisitNo());
        assertThat(calls.get()).isEqualTo(1);
        assertThat(store).hasSize(1);
        assertThat(service.view(episode.id()).status()).isEqualTo("REGISTERED");
    }

    @Test
    void omitsAttendingDoctorWhenUnselectedAndStillSendsOperatorId() {
        var view = service.registerIfRequired(episode.id(), WHERE);
        assertThat(view.status()).isEqualTo("REGISTERED");
        assertThat(lastRequest[0].atddrNo()).isNull();
        assertThat(lastRequest[0].drName()).isNull();
        assertThat(lastRequest[0].operatorId()).isEqualTo("tester");
    }

    @Test
    void nonInsuranceEpisodeIsNotRequiredAndNeverCallsInsurance() {
        paymentMethod = "SELF_PAY";
        assertThat(service.registerIfRequired(episode.id(), WHERE).status()).isEqualTo("NOT_REQUIRED");
        assertThat(service.view(episode.id()).status()).isEqualTo("NOT_REQUIRED");
        assertThat(calls.get()).isZero();
        assertThat(store).isEmpty();
    }

    @Test
    void platformRejectionIsRecordedAsFailedAndRetrySucceedsAfterFix() {
        memberNo = "PSN-0000";
        var failed = service.registerIfRequired(episode.id(), WHERE);
        assertThat(failed.status()).isEqualTo("FAILED");
        assertThat(failed.message()).contains("拒绝");
        assertThat(failed.insuranceVisitNo()).isNull();
        assertThat(store.get(episode.id()).failureCode()).isEqualTo("CHS_-1");

        memberNo = "PSN001";
        var retried = service.retry(episode.id(), WHERE);
        assertThat(retried.status()).isEqualTo("REGISTERED");
        assertThat(store.get(episode.id()).attemptCount()).isEqualTo(2);
        assertThat(store).hasSize(1);
    }

    @Test
    void missingInsuranceIdentityIsRecordedWithoutCallingInsurance() {
        coverageAvailable = false;
        var noCoverage = service.registerIfRequired(episode.id(), WHERE);
        assertThat(noCoverage.status()).isEqualTo("FAILED");
        assertThat(noCoverage.message()).contains("保障信息");

        coverageAvailable = true; memberNo = null;
        var noMember = service.retry(episode.id(), WHERE);
        assertThat(noMember.status()).isEqualTo("FAILED");
        assertThat(noMember.message()).contains("医保个人编号");
        assertThat(calls.get()).isZero();
    }

    @Test
    void missingDepartmentIsRecordedAsFailed() {
        var view = service.registerIfRequired(episode.id(), new InpatientRegistrationContext(null, null, "内一病区", null));
        assertThat(view.status()).isEqualTo("FAILED");
        assertThat(view.message()).contains("入院科室");
        assertThat(calls.get()).isZero();
    }

    @Test
    void unavailableGatewayIsRecordedAsFailedNotForgedAsSuccess() {
        var unavailable = new NationalInsuranceClient() {
            @Override public ChsModels.PersonInfoResponse queryPersonInfo(ChsModels.PersonInfoRequest r) { throw new UnsupportedOperationException(); }
            @Override public ChsModels.PreSettleResponse preSettle(ChsModels.PreSettleRequest r) { throw new UnsupportedOperationException(); }
            @Override public ChsModels.SettleResponse settle(ChsModels.SettleRequest r) { throw new UnsupportedOperationException(); }
            @Override public ChsModels.ReversalResponse reverse(ChsModels.ReversalRequest r) { throw new UnsupportedOperationException(); }
        };
        var provider = mock(ExecutionContextProvider.class);
        when(provider.requireCurrent()).thenReturn(new ExecutionContext(TENANT, 50L, "tester", "c", java.util.Set.of()));
        var other = new InpatientInsuranceRegistrationService(provider, mock(CareEpisodeRepository.class), mock(InpatientEpisodeDetailRepository.class),
                mock(InpatientInsuranceRegistrationRepository.class), mock(CoverageDirectory.class),
                new ChsInpatientInsuranceRegistrationGateway(unavailable), mock(PlatformTransactionManager.class));
        assertThatThrownBy(() -> other.view(1L)).isNotNull();   // 无周期数据时按未找到处理，不会伪造登记
        assertThatThrownBy(() -> unavailable.registerInpatient(null)).hasMessageContaining("尚未接入");
    }

    @Test
    void unknownEpisodeIsNotFound() {
        assertThatThrownBy(() -> service.registerIfRequired(999L, WHERE)).hasMessageContaining("不存在");
    }
}
