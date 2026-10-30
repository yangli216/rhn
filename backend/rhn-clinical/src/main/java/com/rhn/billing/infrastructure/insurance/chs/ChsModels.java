package com.rhn.billing.infrastructure.insurance.chs;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/**
 * National Healthcare Security Administration (CHS) Standard Data Models.
 * 对标国家医疗保障信息平台标准规范（1101 人员鉴权、2206 门诊预结算、2207 正式结算、2208 结算撤销）。
 */
public final class ChsModels {
    private ChsModels() {}

    // ==================== 1101 人员信息获取 ====================
    public record PersonInfoRequest(
            String psnCertType,   // 01 身份证, 02 医保电子凭证, 06 社保卡
            String certno,        // 证件号码 / Token
            String psnName
    ) {}

    public record PersonInfoResponse(
            String psnNo,             // 医保人员编号
            String psnCertType,       // 证件类型
            String certno,            // 证件号码
            String psnName,           // 人员姓名
            String gender,            // 性别 (1 男, 2 女)
            LocalDate birthday,       // 出生日期
            String insutype,          // 险种类型: 310 职工基本医疗保险, 390 城乡居民基本医疗保险
            String insutypeName,      // 险种名称
            BigDecimal balc,          // 个人账户余额
            String insuOptins,        // 参保地统筹区编码 (如 360100)
            String insuOptinsName,    // 参保地统筹区名称
            String psnType,           // 人员类别: 在职, 退休, 城乡居民等
            String status             // 参保状态: NORMAL
    ) {}

    // ==================== 2206 门诊预结算（试算分解） ====================
    public record PreSettleRequest(
            String psnNo,
            String insutype,
            Long settlementId,
            String settlementNo,
            BigDecimal medfeeSumamt,
            String organizationCode,
            String departmentCode,
            String practitionerCode,
            List<FeedetItem> feedetList,
            String mdtrtId,           // 就诊 ID（2201 返回，仅正式网关使用）
            String mdtrtCertType,     // 就诊凭证类型 01 电子凭证, 02 身份证, 03 社保卡
            String mdtrtCertNo        // 就诊凭证编号（正式网关使用，不入库不记日志）
    ) {
        public PreSettleRequest(String psnNo, String insutype, Long settlementId, String settlementNo, BigDecimal medfeeSumamt,
                                String organizationCode, String departmentCode, String practitionerCode, List<FeedetItem> feedetList) {
            this(psnNo, insutype, settlementId, settlementNo, medfeeSumamt, organizationCode, departmentCode,
                    practitionerCode, feedetList, null, null, null);
        }

        @Override public String toString() {
            return "PreSettleRequest[settlementNo=" + settlementNo + ", mdtrtId=" + mdtrtId + ", credentials=REDACTED]";
        }
    }

    public record FeedetItem(
            Long feedetId,
            String itemCode,
            String hilistCode,        // 医保目录编码
            String hilistName,        // 医保目录名称
            String listCategory,      // 1 药品, 2 诊疗服务, 3 耗材
            String chrgitmLv,         // 项目等级: 1 甲类 (全部纳入报销), 2 乙类 (先行自付部分), 3 丙类 (自费)
            BigDecimal cnt,           // 数量
            BigDecimal pric,          // 单价
            BigDecimal detItemFeeSumamt // 明细总额
    ) {}

    public record PreSettleResponse(
            String preSetlId,             // 医保预结算流水号
            BigDecimal medfeeSumamt,      // 医疗费用总额
            BigDecimal inscpAmt,          // 符合政策范围金额
            BigDecimal hifpPay,           // 统筹基金支付金额 (医保报销)
            BigDecimal cvdPay,            // 大病补充保险支付金额
            BigDecimal othPay,            // 其他基金支付金额 (公务员补助/救助)
            BigDecimal acctPay,           // 个人账户支出金额 (医保卡划扣)
            BigDecimal psnCashPay,        // 个人现金支付金额 (现金/移动自付)
            BigDecimal fulamtOwnpayAmt,   // 全自费金额
            BigDecimal preselfpayAmt,     // 先行自付金额
            String currency,
            String message
    ) {}

    // ==================== 2207 门诊正式结算 ====================
    public record SettleRequest(
            String preSetlId,             // 预结算流水号
            String psnNo,
            String settlementNo,
            String operatorId,
            String insutype           // 险种类型（正式网关使用）
    ) {
        public SettleRequest(String preSetlId, String psnNo, String settlementNo, String operatorId) {
            this(preSetlId, psnNo, settlementNo, operatorId, null);
        }
    }

    public record SettleResponse(
            String setlId,                // 正式医保结算流水号
            String preSetlId,             // 关联预结算流水号
            BigDecimal medfeeSumamt,      // 医疗总额
            BigDecimal hifpPay,           // 统筹基金支付
            BigDecimal cvdPay,            // 大病补充
            BigDecimal othPay,            // 其他基金
            BigDecimal acctPay,           // 个人账户支出
            BigDecimal psnCashPay,        // 个人自付现金
            Instant setlTime,             // 结算时间
            String message
    ) {}

    // ==================== 2205 费用明细撤销 / 2202 就诊登记撤销 ====================
    public record PreSettlementCancelRequest(
            String preSetlId,             // 原预结算流水（就诊ID:结算ID）
            String psnNo,
            String operatorId,
            String settlementNo,          // 费用明细上传时的收费批次号（chrg_bchno），登记时的 ipt_otp_no
            String insutype,
            boolean registrationCancel    // 就诊登记由本申请发起，需一并撤销(2202)
    ) {}

    // ==================== 2208 门诊结算撤销 ====================
    public record ReversalRequest(
            String setlId,                // 原医保结算流水号
            String psnNo,
            String operatorId,
            String reversalReason,
            boolean registrationCancel,   // 挂号场景：结算撤销后需撤销挂号登记(2202)
            String visitNo                // 登记时使用的就诊流水（ipt_otp_no）
    ) {
        public ReversalRequest(String setlId, String psnNo, String operatorId, String reversalReason) {
            this(setlId, psnNo, operatorId, reversalReason, false, null);
        }
    }

    public record ReversalResponse(
            String reversalId,            // 撤销流水号
            String originalSetlId,        // 原结算号
            Instant reversalTime,         // 撤销时间
            boolean success,
            String message
    ) {}

    // ==================== 2401 住院登记 ====================
    public record InpatientRegistrationRequest(
            String psnNo,             // 医保人员编号
            String insutype,          // 险种类型
            Instant begntime,         // 入院（开始）时间
            String mdtrtCertType,     // 就诊凭证类型；为空时正式网关沿用 1101 鉴权凭证
            String mdtrtCertNo,       // 就诊凭证编号（不入库不记日志）
            String iptNo,             // 住院号
            String medrcdno,          // 病历号
            String atddrNo,           // 主治医师编码
            String drName,            // 主治医师姓名
            String deptCode,          // 入院科室编码
            String deptName,          // 入院科室名称
            String wardareaName,      // 入院病区名称
            String bedNo,             // 床位号，未分床时为空
            String admDiagDscr,       // 入院诊断描述，可为空
            String diseCodg,          // 主诊断编码，可为空
            String diseName,          // 主诊断名称，可为空
            String operatorId         // 经办人编码，为空时使用网关默认经办人
    ) {
        @Override public String toString() {
            return "InpatientRegistrationRequest[iptNo=" + iptNo + ", insutype=" + insutype + ", credentials=REDACTED]";
        }
    }

    public record InpatientRegistrationResponse(
            String mdtrtId,           // 医保就诊 ID
            String setlId,            // 外部住院登记/结算流水（平台未返回时为空）
            String message
    ) {}
}
