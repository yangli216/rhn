package com.rhn.inpatient.application;

import com.rhn.inpatient.domain.CareEpisodeStatus;
import com.rhn.inpatient.domain.InpatientAppointmentStatus;
import com.rhn.platform.dictionary.api.SystemEnumContribution;
import com.rhn.platform.dictionary.api.SystemEnumDefinition;
import org.springframework.stereotype.Component;

import java.util.List;

import static com.rhn.platform.dictionary.api.SystemEnumDefinition.items;
import static com.rhn.platform.dictionary.api.SystemEnumDefinition.of;

/**
 * Inpatient admission, discharge and cost value sets. The admission and discharge codes mirror the request
 * validation in InpatientController; the cost line status lists the codes InpatientBillingService computes.
 * Item order is the order the registration form offers them in.
 */
@Component
class InpatientSystemEnums implements SystemEnumContribution {
    private static final List<SystemEnumDefinition> DEFINITIONS = List.of(
            of("VIS_INPATIENT_EPISODE_STATUS", "住院病程状态", "住院病程从预约、入院到出院的状态",
                    CareEpisodeStatus.class, items(
                            "PLANNED", "待入院", "已预约尚未入院", "PENDING_BED", "待分床", "已登记等待分配床位",
                            "ADMITTED", "在院", "患者在院", "ON_LEAVE", "请假外出", "在院期间请假外出",
                            "DISCHARGE_PENDING", "待出院", "已下达出院等待办理", "DISCHARGED", "已出院", "已办理出院")),
            of("VIS_INPATIENT_APPOINTMENT_STATUS", "住院预约状态", "门诊医生开立住院预约后的流转状态",
                    InpatientAppointmentStatus.class, items(
                            "PENDING", "待入院", "已开立预约等待入院登记调入",
                            "ADMITTED", "已入院", "已调入并成功办理入院登记",
                            "CANCELLED", "已取消", "预约已取消",
                            "EXPIRED", "已过期", "超过预计入院有效期仍未办理入院")),
            of("VIS_INPATIENT_ADMISSION_TYPE", "入院类型", "住院登记时的入院类型", items(
                    "GENERAL", "一般入院", "择期或普通入院", "EMERGENCY", "急诊入院", "经急诊收治入院",
                    "TRANSFER", "转院入院", "由其他医疗机构转入")),
            of("VIS_INPATIENT_ADMISSION_SOURCE", "入院来源", "患者入院的来源途径", items(
                    "OUTPATIENT", "门诊建议入院", "门诊医生建议入院", "EMERGENCY", "急诊入院", "急诊收治入院",
                    "REFERRAL", "转诊入院", "外院或下级机构转诊", "DIRECT", "直接入院", "未经门急诊直接入院")),
            of("VIS_INPATIENT_ADMISSION_METHOD", "入院方式", "患者到达病区的方式", items(
                    "WALKING", "步行", "步行入院", "WHEELCHAIR", "轮椅", "轮椅推送入院",
                    "STRETCHER", "平车", "平车推送入院", "AMBULANCE", "救护车", "救护车送达")),
            of("VIS_INPATIENT_CONDITION", "入院病情", "入院时的病情分级", items(
                    "GENERAL", "一般", "病情一般", "URGENT", "急症", "病情较急需尽快处置",
                    "CRITICAL", "危重", "病情危重需重点监护")),
            of("VIS_INPATIENT_NURSING_LEVEL", "护理级别", "住院患者的分级护理级别", items(
                    "LEVEL_III", "三级护理", "生活基本自理、病情稳定", "LEVEL_II", "二级护理", "病情稳定仍需部分协助",
                    "LEVEL_I", "一级护理", "病情趋向稳定的重症患者", "SPECIAL", "特级护理", "病情危重需随时观察抢救")),
            of("VIS_INPATIENT_DIET", "住院饮食", "住院登记时选择的饮食类别", items(
                    "NORMAL", "普通饮食", "无特殊饮食限制", "SOFT", "软食", "质软易消化饮食",
                    "LIQUID", "流质", "流质饮食", "FASTING", "禁食", "暂禁饮食")),
            of("VIS_INPATIENT_PAYMENT_METHOD", "住院付费方式", "住院登记时选择的医疗付费方式", items(
                    "BASIC_MEDICAL_INSURANCE", "基本医疗保险", "职工或城乡居民基本医疗保险", "SELF_PAY", "自费", "全自费",
                    "COMMERCIAL_INSURANCE", "商业保险", "商业健康保险", "OTHER", "其他", "其他付费方式")),
            of("VIS_INPATIENT_DISCHARGE_DISPOSITION", "离院方式", "办理出院时登记的离院去向", items(
                    "HOME", "回家", "医嘱离院回家", "TRANSFER", "转院", "转往其他医疗机构",
                    "DEATH", "死亡", "住院期间死亡", "OTHER", "其他", "其他离院方式")),
            of("BIL_INPATIENT_COST_LINE_STATUS", "住院费用明细状态", "住院费用明细行的记账或预估来源状态", items(
                    "POSTED", "已记账", "费用已记入住院账户", "PLANNED", "待执行", "医嘱任务尚未执行的预估费用",
                    "ACTIVE", "进行中", "医嘱或床位占用进行中的预估费用", "COMPLETED", "已完成", "床位占用已结束待记账")),
            of("VIS_INPATIENT_BED_TYPE", "住院床位类型", "床位档案的业务类型分类", items(
                    "PHYSICAL", "普通", "固定编制床位", "EXTRA", "加床", "临时加床，可随时撤除",
                    "VIRTUAL", "观察", "观察或留观床位", "HOME", "家庭病床预留", "家庭病床预留类型")),
            of("VIS_INPATIENT_ROOM_TYPE", "住院病房类型", "病房档案的房间类型分类", items(
                    "ORDINARY", "普通", "常规多人或标准病房", "SINGLE", "单人", "单人间病房",
                    "ISOLATION", "隔离", "隔离病房", "RESCUE", "抢救", "抢救病房")),
            of("VIS_INPATIENT_GENDER_RESTRICTION", "病房床位性别限制", "病房或床位允许收治的患者性别限制", items(
                    "ANY", "不限", "不限制患者性别", "1", "男", "仅收治男性患者",
                    "2", "女", "仅收治女性患者")),
            of("VIS_INPATIENT_BED_OPERATIONAL_STATUS", "住院床位运营状态", "床位在病区日常运营中的可用状态", items(
                    "AVAILABLE", "可用", "当前可收治患者", "CLEANING", "待清洁", "出院或转床后等待清洁消毒",
                    "BLOCKED", "封床", "暂不分配", "MAINTENANCE", "维护", "设备或设施维护中")),
            of("VIS_LOCATION_STATUS", "服务位置档案状态", "病区、病房或床位档案的启用停用状态", items(
                    "ACTIVE", "启用", "档案启用可用", "INACTIVE", "停用", "档案已停用")));

    @Override
    public List<SystemEnumDefinition> systemEnums() {
        return DEFINITIONS;
    }
}
