package com.rhn.inpatient.application;

import com.rhn.shared.time.BusinessTime;
import com.rhn.billing.api.InpatientInsuranceRegistrationGateway;
import com.rhn.billing.api.InpatientInsuranceRegistrationGateway.RegistrationCommand;
import com.rhn.billing.api.InpatientInsuranceRegistrationGateway.RegistrationResult;
import com.rhn.healthcore.api.CoverageDirectory;
import com.rhn.inpatient.domain.CareEpisode;
import com.rhn.inpatient.domain.InpatientEpisodeDetail;
import com.rhn.inpatient.domain.InpatientInsuranceRegistration;
import com.rhn.inpatient.infrastructure.CareEpisodeRepository;
import com.rhn.inpatient.infrastructure.InpatientEpisodeDetailRepository;
import com.rhn.inpatient.infrastructure.InpatientInsuranceRegistrationRepository;
import com.rhn.shared.api.BusinessException;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.text.Strings;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.Optional;

import static com.rhn.shared.api.BusinessErrors.notFound;

/**
 * 住院医保登记（国家医保 2401）。付费方式为基本医疗保险的住院周期在入院后登记；登记失败不抛业务异常，
 * 而是把 FAILED 状态与原因落库，临床入院不受影响，可通过 {@link #retry} 重试。
 * 医保远程调用在事务之外执行，结果再在短事务内落库。
 */
@Service
public class InpatientInsuranceRegistrationService {
    private static final Logger log = LoggerFactory.getLogger(InpatientInsuranceRegistrationService.class);
    public static final String BASIC_MEDICAL_INSURANCE = "BASIC_MEDICAL_INSURANCE";
    public static final String NOT_REQUIRED = "NOT_REQUIRED";

    /** 入院科室、病区、床位、主治医师、入院诊断描述、主诊断与经办人由调用方提供；床位与主治医师等选填项可为空。 */
    public record InpatientRegistrationContext(
            String admissionDepartmentCode, String admissionDepartmentName,
            String wardName, String bedNo,
            String atddrNo, String drName,
            String admDiagDscr, String diseCodg, String diseName,
            String operatorId) {
        public InpatientRegistrationContext(String admissionDepartmentCode, String admissionDepartmentName,
                                            String wardName, String bedNo) {
            this(admissionDepartmentCode, admissionDepartmentName, wardName, bedNo,
                    null, null, null, null, null, null);
        }

        static InpatientRegistrationContext empty() { return new InpatientRegistrationContext(null, null, null, null); }
    }

    /** status：NOT_REQUIRED | REGISTERED | FAILED。 */
    public record InsuranceRegistrationView(String status, String insuranceVisitNo, Instant registeredAt, String message) {}

    private final ExecutionContextProvider contextProvider;
    private final CareEpisodeRepository episodes;
    private final InpatientEpisodeDetailRepository details;
    private final InpatientInsuranceRegistrationRepository registrations;
    private final CoverageDirectory coverages;
    private final InpatientInsuranceRegistrationGateway insurance;
    private final TransactionTemplate transactions;

    public InpatientInsuranceRegistrationService(ExecutionContextProvider contextProvider, CareEpisodeRepository episodes,
                                                 InpatientEpisodeDetailRepository details,
                                                 InpatientInsuranceRegistrationRepository registrations,
                                                 CoverageDirectory coverages, InpatientInsuranceRegistrationGateway insurance,
                                                 PlatformTransactionManager transactionManager) {
        this.contextProvider = contextProvider; this.episodes = episodes; this.details = details;
        this.registrations = registrations; this.coverages = coverages; this.insurance = insurance;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    /** 仅基本医保的住院周期办理 2401；已登记成功则幂等返回，不重复调用医保。 */
    public InsuranceRegistrationView registerIfRequired(Long episodeId, InpatientRegistrationContext registrationContext) {
        return process(episodeId, registrationContext, false);
    }

    /**
     * 入院登记提交后的首次登记：该周期已有登记记录（成功或失败）时不再调用医保，只返回当前状态，
     * 使入院命令幂等重放不会重复办理；失败后的再次办理只能走 {@link #retry}。
     */
    public InsuranceRegistrationView registerOnAdmission(Long episodeId, InpatientRegistrationContext registrationContext) {
        return process(episodeId, registrationContext, true);
    }

    /** 重试登记：语义与 {@link #registerIfRequired} 相同，已登记成功的周期不会重复提交。 */
    public InsuranceRegistrationView retry(Long episodeId, InpatientRegistrationContext registrationContext) {
        return process(episodeId, registrationContext, false);
    }

    public InsuranceRegistrationView view(Long episodeId) {
        ExecutionContext context = contextProvider.requireCurrent();
        return transactions.execute(status -> {
            CareEpisode episode = requireEpisode(context, episodeId);
            if (!requiresRegistration(context, episodeId)) return notRequired();
            return registrations.findByTenantIdAndEpisodeId(context.tenantId(), episode.id())
                    .map(InpatientInsuranceRegistrationService::toView)
                    .orElseGet(() -> new InsuranceRegistrationView(InpatientInsuranceRegistration.FAILED, null, null,
                            "尚未办理医保住院登记"));
        });
    }

    private InsuranceRegistrationView process(Long episodeId, InpatientRegistrationContext registrationContext,
                                                boolean skipWhenAttempted) {
        ExecutionContext context = contextProvider.requireCurrent();
        InpatientRegistrationContext where = registrationContext == null ? InpatientRegistrationContext.empty() : registrationContext;

        record Prepared(InsuranceRegistrationView done, CareEpisode episode) {}
        Prepared prepared = transactions.execute(status -> {
            CareEpisode episode = requireEpisode(context, episodeId);
            if (!requiresRegistration(context, episodeId)) return new Prepared(notRequired(), episode);
            var existing = registrations.findByTenantIdAndEpisodeId(context.tenantId(), episode.id());
            if (existing.isPresent() && (skipWhenAttempted || existing.get().registered())) return new Prepared(toView(existing.get()), episode);
            return new Prepared(null, episode);
        });
        if (prepared.done() != null) return prepared.done();
        CareEpisode episode = prepared.episode();

        // 参保身份取自患者保障信息，取不到就如实记录失败，不伪造人员编号或险种。
        String coverageFailure = null, failureCode = null;
        Long coverageId = null; String insutype = null, personNo = null;
        try {
            var coverage = coverages.requireExistingActive(null, episode.residentId(), localDate(episode.startAt()), null);
            coverageId = coverage.id();
            insutype = insurance.insutypeOf(coverage.coverageTypeCode());
            personNo = coverages.findMemberNo(coverage.id(), episode.residentId()).filter(v -> !v.isBlank()).map(String::trim).orElse(null);
            if (personNo == null) { coverageFailure = "患者保障信息未登记医保个人编号，请先在保障信息中核实"; failureCode = "INPATIENT_INSURANCE_PERSON_NO_MISSING"; }
        } catch (BusinessException exception) {
            coverageFailure = exception.getMessage(); failureCode = exception.code();
        }
        if (coverageFailure == null && Strings.trimToNull(where.admissionDepartmentCode()) == null) {
            coverageFailure = "入院科室未确定，无法办理医保住院登记"; failureCode = "INPATIENT_INSURANCE_DEPARTMENT_REQUIRED";
        }

        RegistrationResult response = null;
        if (coverageFailure == null) {
            try {
                // 严禁将窗口登记员冒充主治医师：仅当业务上下文提供真实主治医师时才透传 atddr_no / dr_name。
                String atddrNo = Strings.trimToNull(where.atddrNo());
                String drName = Strings.trimToNull(where.drName());
                String operatorId = Strings.trimToNull(where.operatorId());
                if (operatorId == null) {
                    operatorId = Strings.trimToNull(context.actor());
                }
                if (operatorId == null && context.subjectId() != null) {
                    operatorId = String.valueOf(context.subjectId());
                }
                response = insurance.register(new RegistrationCommand(
                        personNo, insutype, episode.startAt(), episode.episodeNo(),
                        atddrNo, drName,
                        where.admissionDepartmentCode().trim(),
                        Strings.trimToNull(where.admissionDepartmentName()) == null
                                ? where.admissionDepartmentCode().trim() : where.admissionDepartmentName().trim(),
                        Strings.trimToNull(where.wardName()), Strings.trimToNull(where.bedNo()),
                        Strings.trimToNull(where.admDiagDscr()),
                        Strings.trimToNull(where.diseCodg()),
                        Strings.trimToNull(where.diseName()),
                        operatorId));
            } catch (BusinessException exception) {
                coverageFailure = exception.getMessage(); failureCode = exception.code();
            } catch (RuntimeException exception) {
                log.warn("医保住院登记异常 episodeId={}", episodeId, exception);
                coverageFailure = exception.getMessage() == null ? "医保住院登记异常，结果未知，请核对医保平台后重试" : exception.getMessage();
                failureCode = "INPATIENT_INSURANCE_REGISTRATION_ERROR";
            }
        }

        final Long coverageIdFinal = coverageId; final String insutypeFinal = insutype, personNoFinal = personNo;
        final String reason = coverageFailure, code = failureCode; final RegistrationResult result = response;
        return transactions.execute(status -> {
            var row = registrations.findByTenantIdAndEpisodeId(context.tenantId(), episode.id())
                    .orElseGet(() -> new InpatientInsuranceRegistration(context.tenantId(), episode.organizationId(),
                            episode.id(), episode.residentId(), context.subjectId()));
            if (row.registered()) return toView(row);
            row.identify(coverageIdFinal, insutypeFinal, personNoFinal);
            Instant now = Instant.now();
            if (result != null) row.succeed(result.insuranceVisitNo(), result.registrationSerialNo(), context.subjectId(), now);
            else row.fail(code, reason, context.subjectId(), now);
            try {
                return toView(registrations.saveAndFlush(row));
            } catch (DataIntegrityViolationException concurrent) {
                // 并发请求已为同一周期建立登记记录：以已落库的结果为准。
                return registrations.findByTenantIdAndEpisodeId(context.tenantId(), episode.id())
                        .map(InpatientInsuranceRegistrationService::toView).orElseThrow(() -> concurrent);
            }
        });
    }

    private boolean requiresRegistration(ExecutionContext context, Long episodeId) {
        Optional<InpatientEpisodeDetail> detail = details.findByEpisodeIdAndTenantId(episodeId, context.tenantId());
        return detail.map(InpatientEpisodeDetail::paymentMethodCode).filter(BASIC_MEDICAL_INSURANCE::equals).isPresent();
    }

    private CareEpisode requireEpisode(ExecutionContext context, Long episodeId) {
        return episodes.findByIdAndTenantId(episodeId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_EPISODE_NOT_FOUND", "住院周期不存在"));
    }

    private static java.time.LocalDate localDate(Instant instant) {
        return instant == null ? BusinessTime.today() : instant.atZone(BusinessTime.ZONE).toLocalDate();
    }

    private static InsuranceRegistrationView notRequired() {
        return new InsuranceRegistrationView(NOT_REQUIRED, null, null, null);
    }

    private static InsuranceRegistrationView toView(InpatientInsuranceRegistration row) {
        return row.registered()
                ? new InsuranceRegistrationView(InpatientInsuranceRegistration.REGISTERED, row.insuranceVisitNo(), row.registeredAt(), "医保住院登记成功")
                : new InsuranceRegistrationView(InpatientInsuranceRegistration.FAILED, null, null,
                        row.failureReason() == null ? "医保住院登记失败" : row.failureReason());
    }
}
