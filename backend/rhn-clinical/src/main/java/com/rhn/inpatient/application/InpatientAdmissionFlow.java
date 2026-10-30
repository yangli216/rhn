package com.rhn.inpatient.application;

import com.rhn.inpatient.api.InpatientViews.EpisodeView;
import com.rhn.inpatient.application.InpatientApplicationService.AdmissionCommand;
import org.springframework.stereotype.Service;

/**
 * 入院登记编排：临床入院事务（{@link InpatientApplicationService#admit}）提交后，再办理医保住院登记。
 * 本类刻意不开启事务，医保远程调用不会持有入院事务；医保失败只落库为 FAILED，不回滚入院。
 */
@Service
public class InpatientAdmissionFlow {
    private final InpatientApplicationService service;
    private final InpatientInsuranceRegistrationService insuranceRegistrations;

    public InpatientAdmissionFlow(InpatientApplicationService service,
                                  InpatientInsuranceRegistrationService insuranceRegistrations) {
        this.service = service;
        this.insuranceRegistrations = insuranceRegistrations;
    }

    /** 命令幂等重放时已有登记记录则不再调用医保，直接返回当前医保状态。 */
    public EpisodeView admit(AdmissionCommand command) {
        EpisodeView admitted = service.admit(command);
        insuranceRegistrations.registerOnAdmission(admitted.id(),
                service.insuranceRegistrationContext(admitted.id(), false));
        return service.episode(admitted.id());
    }

    /** 重试医保住院登记（需入院登记权限），返回最新周期视图。 */
    public EpisodeView retryInsuranceRegistration(Long episodeId) {
        insuranceRegistrations.retry(episodeId, service.insuranceRegistrationContext(episodeId, true));
        return service.episode(episodeId);
    }
}
