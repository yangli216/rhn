package com.rhn.billing.application;

import com.rhn.billing.api.InpatientInsuranceRegistrationGateway;
import com.rhn.billing.infrastructure.insurance.chs.ChsModels.InpatientRegistrationRequest;
import com.rhn.billing.infrastructure.insurance.chs.ChsModels.InpatientRegistrationResponse;
import com.rhn.billing.infrastructure.insurance.chs.ChsRejectedException;
import com.rhn.billing.infrastructure.insurance.chs.NationalInsuranceClient;
import org.springframework.stereotype.Component;

import static com.rhn.shared.api.BusinessErrors.conflict;

/** 以国家医保标准客户端实现住院登记端口，并把平台拒绝转换成稳定的业务错误码。 */
@Component
public class ChsInpatientInsuranceRegistrationGateway implements InpatientInsuranceRegistrationGateway {
    private final NationalInsuranceClient client;

    public ChsInpatientInsuranceRegistrationGateway(NationalInsuranceClient client) {
        this.client = client;
    }

    @Override
    public String insutypeOf(String coverageTypeCode) {
        return InsuranceTypeCodes.of(coverageTypeCode);
    }

    @Override
    public RegistrationResult register(RegistrationCommand command) {
        try {
            InpatientRegistrationResponse response = client.registerInpatient(new InpatientRegistrationRequest(
                    command.personNo(), command.insutype(), command.admittedAt(), null, null,
                    command.inpatientNo(), command.inpatientNo(),
                    command.atddrNo(), command.drName(),
                    command.departmentCode(), command.departmentName(), command.wardName(), command.bedNo(),
                    command.admDiagDscr(), command.diseCodg(), command.diseName(), command.operatorId()));
            return new RegistrationResult(response.mdtrtId(), response.setlId(), response.message());
        } catch (ChsRejectedException rejected) {
            throw conflict("CHS_" + rejected.infoCode(), rejected.getMessage());
        }
    }
}
