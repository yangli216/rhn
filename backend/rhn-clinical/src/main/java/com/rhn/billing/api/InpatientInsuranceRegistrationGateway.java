package com.rhn.billing.api;

import java.time.Instant;

/**
 * 医保接入边界提供给住院模块的出站端口：办理国家医保 2401 住院登记。
 * 住院模块不直接依赖医保标准客户端与报文模型；平台明确拒绝时抛出携带稳定 code 的业务异常。
 */
public interface InpatientInsuranceRegistrationGateway {
    /** 保障类型到医保险种编码的映射；无法映射时抛出业务异常。 */
    String insutypeOf(String coverageTypeCode);

    /** 办理住院登记；平台拒绝抛业务异常（code 形如 CHS_xxxx），网络等未知结果以运行时异常抛出。 */
    RegistrationResult register(RegistrationCommand command);

    record RegistrationCommand(
            String personNo, String insutype, Instant admittedAt, String inpatientNo,
            String atddrNo, String drName,
            String departmentCode, String departmentName, String wardName, String bedNo,
            String admDiagDscr, String diseCodg, String diseName, String operatorId) {}

    record RegistrationResult(String insuranceVisitNo, String registrationSerialNo, String message) {}
}
