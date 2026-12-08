package com.rhn.platform.printing.application;

import com.rhn.platform.printing.api.PrintDataContract;
import com.rhn.platform.printing.api.PrintDataContractContributor;
import com.rhn.platform.printing.api.PrintFieldDataType;
import com.rhn.platform.printing.api.PrintFieldDefinition;
import com.rhn.platform.printing.api.PrintSampleScenario;
import com.rhn.platform.printing.api.PrintTaskCodes;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static com.rhn.platform.printing.api.PrintFieldDataType.*;
import static com.rhn.platform.printing.api.PrintFieldDefinition.list;
import static com.rhn.platform.printing.api.PrintFieldDefinition.scalar;

/** Built-in authoritative print data contracts for all 12 standard HIS printing tasks. */
@Component
class DefaultPrintDataContractContributor implements PrintDataContractContributor {
    static final String FLOW_V2 = "RHN_PRINT_FLOW_V2";
    static final String CANVAS_V2 = "RHN_PRINT_CANVAS_V2";

    @Override
    public List<PrintDataContract> contracts() {
        return List.of(
                outpatientNoteContract(),
                outpatientPrescriptionContract(),
                applicationContract("LABORATORY_APPLICATION", PrintTaskCodes.LABORATORY_APPLICATION,
                        "RHN.PRINT.LABORATORY_APPLICATION.V1", "检验申请单", "LABORATORY"),
                applicationContract("EXAMINATION_APPLICATION", PrintTaskCodes.EXAMINATION_APPLICATION,
                        "RHN.PRINT.EXAMINATION_APPLICATION.V1", "检查申请单", "EXAMINATION"),
                applicationContract("TREATMENT_APPLICATION", PrintTaskCodes.TREATMENT_APPLICATION,
                        "RHN.PRINT.TREATMENT_APPLICATION.V1", "治疗申请单", "TREATMENT"),
                oralMedicationCardContract(),
                infusionLabelContract(),
                infusionPatrolCardContract(),
                registrationTicketContract(),
                laboratoryReportContract(),
                examinationReportContract(),
                specimenLabelContract()
        );
    }

    private List<PrintFieldDefinition> clinicalResidentFields() {
        return List.of(
                scalar("resident.fullName", "患者姓名", "患者信息", STRING, false, true,
                        List.of("EMPTY_UNRECORDED"), "居民/患者姓名"),
                scalar("resident.gender", "性别", "患者信息", ENUM, true, false,
                        List.of("GENDER", "EMPTY_UNRECORDED"), "性别编码或中文文本"),
                scalar("resident.birthDate", "出生日期", "患者信息", DATE, true, false,
                        List.of("AGE", "DATE", "EMPTY_UNRECORDED"), "出生日期（支持 AGE 格式化）"),
                scalar("resident.healthRecordNo", "健康档案号", "患者信息", STRING, true, true,
                        List.of("EMPTY_DASH", "EMPTY_UNRECORDED"), "居民健康档案编号"),
                scalar("resident.phone", "联系电话", "患者信息", STRING, true, false,
                        List.of("EMPTY_DASH"), "患者联系电话")
        );
    }

    private List<PrintFieldDefinition> cardResidentFields() {
        return List.of(
                scalar("patientName", "患者姓名", "患者信息", STRING, false, true,
                        List.of("EMPTY_UNRECORDED"), "患者姓名"),
                scalar("gender", "性别", "患者信息", ENUM, true, false,
                        List.of("GENDER", "EMPTY_BLANK"), "患者性别"),
                scalar("ageText", "年龄", "患者信息", STRING, true, false,
                        List.of("EMPTY_BLANK"), "年龄展示文本"),
                scalar("bedNo", "床号/就诊地点", "患者信息", STRING, true, false,
                        List.of("EMPTY_DASH"), "床号或门诊标识"),
                scalar("healthRecordNo", "健康档案号", "患者信息", STRING, true, false,
                        List.of("EMPTY_DASH"), "健康档案号")
        );
    }

    private Map<String, Object> residentSample(String name, String gender, String birthDate, String hrNo) {
        return mapOf(
                "id", 10001L,
                "fullName", name,
                "gender", gender,
                "birthDate", birthDate,
                "healthRecordNo", hrNo,
                "phone", "13800001234"
        );
    }

    private PrintDataContract outpatientNoteContract() {
        List<PrintFieldDefinition> fields = new ArrayList<>();
        fields.add(scalar("organizationName", "医疗机构名称", "机构信息", STRING, false, false, List.of(), "执业机构名称"));
        fields.add(scalar("departmentName", "就诊科室", "就诊信息", STRING, false, false, List.of(), "接诊科室名称"));
        fields.add(scalar("encounterNo", "门诊号", "就诊信息", STRING, false, true, List.of("EMPTY_UNRECORDED"), "门诊就诊流水号"));
        fields.add(scalar("visitedAt", "就诊时间", "就诊信息", DATETIME, false, false, List.of("DATETIME", "DATE"), "门诊接诊/就诊日期时间"));
        fields.add(scalar("title", "文书标题", "文书信息", STRING, true, false, List.of(), "文书标题"));
        fields.add(scalar("sourceVersion", "病历版本", "执行与追溯", NUMBER, false, false, List.of(), "已签署版本号"));
        fields.addAll(clinicalResidentFields());
        fields.add(scalar("content.chiefComplaint", "主诉", "病历正文", STRING, false, true, List.of("EMPTY_UNRECORDED"), "主诉"));
        fields.add(scalar("content.presentIllness", "现病史", "病历正文", STRING, true, false, List.of("EMPTY_UNRECORDED"), "现病史"));
        fields.add(scalar("content.pastHistory", "既往史", "病历正文", STRING, true, false, List.of("EMPTY_UNRECORDED"), "既往史"));
        fields.add(scalar("content.medicalHistory", "既往史(兼容字段)", "病历正文", STRING, true, false, List.of("EMPTY_UNRECORDED"), "既往史兼容键"));
        fields.add(scalar("content.personalHistory", "个人史", "病历正文", STRING, true, false, List.of("EMPTY_UNRECORDED", "EMPTY_BLANK"), "居住职业及烟酒嗜好等个人史"));
        fields.add(scalar("content.familyHistory", "家族史", "病历正文", STRING, true, false, List.of("EMPTY_UNRECORDED", "EMPTY_BLANK"), "家族遗传病及同类疾病史"));
        fields.add(scalar("content.maritalHistory", "婚育史", "病历正文", STRING, true, false, List.of("EMPTY_UNRECORDED", "EMPTY_BLANK"), "婚姻及生育史"));
        fields.add(scalar("content.allergyHistory", "过敏史", "病历正文", STRING, true, false, List.of("EMPTY_UNRECORDED"), "药物及食物过敏史"));
        fields.add(scalar("content.medicationHistory", "用药史", "病历正文", STRING, true, false, List.of("EMPTY_BLANK"), "近期用药史"));
        fields.add(scalar("content.physicalExam", "体格检查", "病历正文", STRING, true, false, List.of("EMPTY_UNRECORDED"), "体格检查记录"));
        fields.add(scalar("content.specialistExam", "专科检查", "病历正文", STRING, true, false, List.of("EMPTY_UNRECORDED", "EMPTY_BLANK"), "神经/精神/五官/妇科等专科体格检查所见"));
        fields.add(scalar("content.auxiliaryExaminations", "辅助检查", "病历正文", STRING, true, false, List.of("EMPTY_BLANK"), "辅助检查摘要"));
        fields.add(scalar("content.diagnosis", "初步诊断文本", "病历正文", STRING, true, false, List.of("EMPTY_UNRECORDED"), "诊断摘要文本"));
        fields.add(list("content.diagnoses", "诊断列表", "病历正文", LIST, true, false, List.of("JOIN_DIAGNOSES"), "结构化诊断列表",
                List.of(
                        scalar("code", "诊断编码", "诊断明细", STRING, true, false, List.of(), "ICD-10 编码"),
                        scalar("display", "诊断名称", "诊断明细", STRING, false, true, List.of(), "诊断名称"),
                        scalar("type", "诊断类型", "诊断明细", ENUM, true, false, List.of(), "PRIMARY/SECONDARY")
                )));
        fields.add(scalar("content.treatmentPlan", "处理意见", "病历正文", STRING, true, false, List.of("EMPTY_UNRECORDED"), "诊疗与处置意见"));
        fields.add(scalar("content.healthEducation", "健康宣教", "病历正文", STRING, true, false, List.of("EMPTY_BLANK"), "健康宣教内容"));
        fields.add(scalar("content.followUp", "随访复诊", "病历正文", STRING, true, false, List.of("EMPTY_BLANK"), "复诊建议"));
        fields.add(scalar("content.vitalSigns.temperature", "体温(℃)", "生命体征", NUMBER, true, false, List.of("EMPTY_DASH"), "体温"));
        fields.add(scalar("content.vitalSigns.systolic", "收缩压(mmHg)", "生命体征", NUMBER, true, false, List.of("EMPTY_DASH"), "收缩压"));
        fields.add(scalar("content.vitalSigns.diastolic", "舒张压(mmHg)", "生命体征", NUMBER, true, false, List.of("EMPTY_DASH"), "舒张压"));
        fields.add(scalar("content.vitalSigns.pulseRate", "脉搏(次/分)", "生命体征", NUMBER, true, false, List.of("EMPTY_DASH"), "脉搏"));
        fields.add(scalar("content.vitalSigns.respiratoryRate", "呼吸(次/分)", "生命体征", NUMBER, true, false, List.of("EMPTY_DASH"), "呼吸频率"));
        fields.add(scalar("content.vitalSigns.heightCm", "身高(cm)", "生命体征", NUMBER, true, false, List.of("EMPTY_DASH"), "身高"));
        fields.add(scalar("content.vitalSigns.weightKg", "体重(kg)", "生命体征", NUMBER, true, false, List.of("EMPTY_DASH"), "体重"));
        fields.add(scalar("content.vitalSigns.bmi", "BMI(kg/m²)", "生命体征", NUMBER, true, false, List.of("EMPTY_DASH"), "体质指数（由身高体重自动计算）"));
        fields.add(scalar("content.vitalSigns.oxygenSaturation", "血氧饱和度(%)", "生命体征", NUMBER, true, false, List.of("EMPTY_DASH"), "经皮血氧饱和度"));
        fields.add(list("orders.medications", "本次处方药品明细", "诊疗与处置", LIST, true, false, List.of(), "本次就诊开立的有效处方药品列表",
                List.of(
                        scalar("medicationName", "药品名称", "处方明细", STRING, false, true, List.of(), "药品通用名"),
                        scalar("specification", "规格", "处方明细", STRING, true, false, List.of(), "包装或制剂规格"),
                        scalar("doseValue", "单次剂量", "处方明细", NUMBER, true, false, List.of(), "每次用量"),
                        scalar("doseUnit", "剂量单位", "处方明细", STRING, true, false, List.of("UNIT_CN", "EMPTY_BLANK"), "剂量单位"),
                        scalar("routeName", "给药途径", "处方明细", STRING, true, false, List.of(), "口服/静滴等"),
                        scalar("frequencyName", "用药频次", "处方明细", STRING, true, false, List.of(), "qd/bid等"),
                        scalar("quantity", "数量", "处方明细", NUMBER, false, false, List.of(), "开立数量"),
                        scalar("quantityUnit", "数量单位", "处方明细", STRING, false, false, List.of("UNIT_CN"), "盒/瓶/袋等"),
                        scalar("instruction", "用药说明", "处方明细", STRING, true, false, List.of("EMPTY_BLANK"), "补充说明"),
                        scalar("totalAmount", "金额(元)", "处方明细", AMOUNT, true, false, List.of("AMOUNT_2"), "药品金额")
                )));
        fields.add(list("orders.services", "本次检查检验及处置明细", "诊疗与处置", LIST, true, false, List.of(), "本次就诊开立的有效检查/检验/治疗项目",
                List.of(
                        scalar("serviceTypeText", "项目类别", "处置明细", STRING, true, false, List.of(), "检查/检验/治疗/处置"),
                        scalar("itemName", "项目名称", "处置明细", STRING, false, true, List.of(), "申请项目名称"),
                        scalar("bodySiteText", "检查部位", "处置明细", STRING, true, false, List.of("EMPTY_DASH"), "检查部位"),
                        scalar("quantityText", "数量", "处置明细", STRING, true, false, List.of(), "数量及单位"),
                        scalar("clinicalDescription", "说明备注", "处置明细", STRING, true, false, List.of("EMPTY_DASH"), "临床说明")
                )));
        fields.add(scalar("orders.treatmentSummary", "处置治疗汇总", "诊疗与处置", STRING, true, false, List.of("EMPTY_BLANK"), "本次就诊的检查检验处置项目与处方药品逐行汇总文本（无医嘱时回退处理意见）"));
        fields.add(scalar("signedBy", "签署人标识", "执行与追溯", STRING, true, false, List.of(), "签署医师账号"));
        fields.add(scalar("signedByName", "接诊医师", "执行与追溯", STRING, false, true, List.of("EMPTY_UNRECORDED"), "签署医师姓名"));
        fields.add(scalar("signedAt", "签署时间", "执行与追溯", DATETIME, false, false, List.of("DATETIME", "DATE"), "电子签署时间"));
        fields.add(scalar("signatureMeaning", "签署含义", "执行与追溯", STRING, true, false, List.of(), "法定签署含义"));
        fields.add(scalar("signatureEvidenceId", "签名存证号", "执行与追溯", STRING, true, false, List.of("EMPTY_DASH"), "电子签章存证编码"));
        fields.add(scalar("purposeText", "打印用途", "执行与追溯", STRING, true, false, List.of(), "患者副本/临床使用/归档副本"));

        Map<String, Object> std = mapOf(
                "title", "门诊病历",
                "organizationName", "青禾镇中心卫生院",
                "departmentName", "全科医疗科",
                "encounterNo", "MZ202612040018",
                "visitedAt", "2026-12-04T02:05:00Z",
                "sourceVersion", 1,
                "purposeText", "患者副本",
                "resident", residentSample("张晓宁", "2", "1980-03-12", "HR20260912001"),
                "content", mapOf(
                        "chiefComplaint", "发热伴咽痛三天",
                        "presentIllness", "患者三天前受凉后出现发热，最高体温38.4℃，伴咽痛及轻度干咳，无胸闷气促。",
                        "pastHistory", "否认高血压、糖尿病病史",
                        "personalHistory", "否认吸烟饮酒史，无疫区及毒物接触史",
                        "familyHistory", "否认家族遗传病及同类疾病史",
                        "maritalHistory", "已婚已育，配偶及子女体健",
                        "allergyHistory", "青霉素过敏（皮疹）",
                        "medicationHistory", "自服布洛芬缓释胶囊1次",
                        "physicalExam", "T 38.1℃，P 88次/分，BP 118/76mmHg，咽部充血，双侧扁桃体I度肿大。",
                        "specialistExam", "咽后壁轻度充血，双侧扁桃体未见脓性分泌物",
                        "auxiliaryExaminations", "血常规：WBC 10.6×10^9/L，CRP 14mg/L",
                        "diagnosis", "急性上呼吸道感染",
                        "diagnoses", List.of(mapOf("code", "J06.900", "display", "急性上呼吸道感染", "type", "PRIMARY")),
                        "treatmentPlan", "1. 予以抗感染及对症退热治疗；2. 多饮水休息，48小时体温不退复诊。",
                        "healthEducation", "清淡饮食，注意室内通风，避免受凉。",
                        "followUp", "3日后随访复查。",
                        "vitalSigns", mapOf("temperature", "38.1", "systolic", 118, "diastolic", 76, "pulseRate", 88,
                                "respiratoryRate", 18, "heightCm", 165, "weightKg", 56, "bmi", 20.6, "oxygenSaturation", 98)
                ),
                "orders", mapOf(
                        "medications", List.of(
                                mapOf("medicationName", "阿莫西林胶囊", "specification", "0.25g×24粒/盒",
                                        "doseValue", 0.5, "doseUnit", "g", "routeName", "口服",
                                        "frequencyName", "每日三次", "quantity", 1, "quantityUnit", "盒",
                                        "instruction", "饭后服用", "totalAmount", 18.50)
                        ),
                        "services", List.of(
                                mapOf("serviceTypeText", "检验", "itemName", "血常规（五分类）",
                                        "bodySiteText", "-", "quantityText", "1 次", "clinicalDescription", "急查白细胞及CRP")
                        ),
                        "treatmentSummary", "血常规（五分类）：急查白细胞及CRP\n阿莫西林胶囊 0.25g×24粒/盒 × 1盒 口服 每次0.5g 每日三次"
                ),
                "signedBy", "101",
                "signedByName", "陈立明",
                "signedAt", "2026-12-04T02:20:00Z",
                "signatureMeaning", "接诊医师签署",
                "signatureEvidenceId", "EV-20261204-8810"
        );
        Map<String, Object> longDoc = new LinkedHashMap<>(std);
        longDoc.put("content", mapOf(
                "chiefComplaint", "反复咳嗽咳痰伴喘息10余年，加重1周入院评估后门诊随诊",
                "presentIllness", "患者10年前起每逢冬春季节反复出现咳嗽、咳白色黏痰，近1周受凉后咳嗽加剧，咳黄脓痰，伴夜间胸闷、活动后气短，自行吸入短效支气管舒张剂缓解有限。".repeat(4),
                "pastHistory", "慢性支气管炎病史10年；高血压病史6年，规律服用氨氯地平5mg qd，血压控制尚可。",
                "personalHistory", "既往吸烟史20年（20支/日），已戒烟2年，无职业粉尘长期接触史。",
                "familyHistory", "父亲有慢性支气管炎病史，母亲健在。",
                "maritalHistory", "已婚已育，家庭关系和睦。",
                "allergyHistory", "磺胺类药物过敏，青霉素皮试阳性",
                "physicalExam", "T 37.6℃，P 94次/分，R 22次/分，BP 134/82mmHg，SpO2 94%。桶状胸，双肺呼吸音粗，可闻及散在哮鸣音及湿性啰音。",
                "specialistExam", "胸廓呈桶状，双肺叩诊过清音，呼气相延长。",
                "diagnosis", "慢性阻塞性肺疾病急性加重；高血压病2级",
                "diagnoses", List.of(
                        mapOf("code", "J44.100", "display", "慢性阻塞性肺疾病伴有急性加重", "type", "PRIMARY"),
                        mapOf("code", "I10.x00", "display", "原发性高血压", "type", "SECONDARY")
                ),
                "treatmentPlan", "1. 完善胸部CT、肺功能复查及痰培养；2. 规范吸入支气管舒张剂联合糖皮质激素；3. 监测血氧与血压变化，如有气促加重立即急诊。".repeat(3),
                "healthEducation", "严格戒烟，练习缩唇呼吸与腹式呼吸，秋冬季节建议接种流感疫苗。",
                "followUp", "1周后呼吸专科门诊复诊带检查结果。",
                "vitalSigns", mapOf("temperature", "37.6", "systolic", 134, "diastolic", 82, "pulseRate", 94,
                        "respiratoryRate", 22, "heightCm", 172, "weightKg", 68, "bmi", 23.0, "oxygenSaturation", 94)
        ));

        Map<String, Object> starter = mapOf(
                "paper", mapOf("widthMm", 210, "heightMm", 148, "marginTopMm", 10, "marginRightMm", 10, "marginBottomMm", 12, "marginLeftMm", 10),
                "header", mapOf("organizationPath", "organizationName", "title", "门诊病历记录单", "badge", "受控文书", "showDivider", true,
                        "continuationHeaderTemplate", "门诊病历（续页） · {{resident.fullName}}  {{encounterNo}}"),
                "footer", mapOf("leftTemplate", "{{resident.fullName}}  {{encounterNo}}", "rightTemplate", "{{purposeText}}", "showPageNumber", true),
                "blocks", List.of(
                        mapOf("id", "pat_grid", "type", "fieldGrid", "columns", 3, "borderStyle", "GRID", "fields", List.of(
                                mapOf("id", "f_name", "label", "姓名", "path", "resident.fullName"),
                                mapOf("id", "f_gender", "label", "性别", "path", "resident.gender", "format", "GENDER"),
                                mapOf("id", "f_age", "label", "年龄", "path", "resident.birthDate", "format", "AGE"),
                                mapOf("id", "f_hr", "label", "档案号", "path", "resident.healthRecordNo"),
                                mapOf("id", "f_enc", "label", "门诊号", "path", "encounterNo"),
                                mapOf("id", "f_dept", "label", "科室", "path", "departmentName")
                        )),
                        mapOf("id", "sec_cc", "type", "section", "title", "主诉", "path", "content.chiefComplaint", "style", "INLINE"),
                        mapOf("id", "sec_pi", "type", "section", "title", "现病史", "path", "content.presentIllness", "style", "INLINE"),
                        mapOf("id", "sec_allergy", "type", "section", "title", "过敏史", "path", "content.allergyHistory", "style", "INLINE"),
                        mapOf("id", "sec_pe", "type", "section", "title", "体格检查", "path", "content.physicalExam", "style", "INLINE"),
                        mapOf("id", "sec_diag", "type", "section", "title", "临床诊断", "path", "content.diagnoses", "format", "JOIN_DIAGNOSES", "style", "HIGHLIGHT"),
                        mapOf("id", "sec_plan", "type", "section", "title", "处理意见", "path", "content.treatmentPlan", "style", "BOX"),
                        mapOf("id", "sign_bar", "type", "signature", "columns", 3, "keepTogether", true, "items", List.of(
                                mapOf("id", "s_doc", "label", "接诊医师", "path", "signedByName"),
                                mapOf("id", "s_time", "label", "签署时间", "path", "signedAt", "format", "DATETIME"),
                                mapOf("id", "s_ver", "label", "病历版本", "template", "V{{sourceVersion}}")
                        ))
                )
        );
        return new PrintDataContract("OUTPATIENT_NOTE", PrintTaskCodes.OUTPATIENT_MEDICAL_RECORD,
                "RHN.PRINT.OUTPATIENT_NOTE.V1", 1, "ClinicalDocument", "FLOW", "",
                fields, List.of(
                new PrintSampleScenario("STANDARD", "标准病历", "常规急性上呼吸道感染门诊病历", std),
                new PrintSampleScenario("LONG_MULTI_PAGE", "超长续页病历", "用于验证长现病史/处理意见自动续页与页眉页脚", longDoc)
        ), FLOW_V2, starter);
    }

    private PrintDataContract outpatientPrescriptionContract() {
        List<PrintFieldDefinition> fields = new ArrayList<>();
        fields.add(scalar("organizationName", "医疗机构名称", "机构信息", STRING, false, false, List.of(), "执业机构名称"));
        fields.add(scalar("departmentName", "开方科室", "就诊信息", STRING, false, false, List.of(), "开立科室"));
        fields.add(scalar("encounterNo", "门诊号", "就诊信息", STRING, false, false, List.of(), "就诊流水号"));
        fields.add(scalar("prescriptionNo", "处方号", "处方信息", STRING, false, true, List.of("EMPTY_UNRECORDED"), "处方唯一编号"));
        fields.add(scalar("categoryCode", "处方分类", "处方信息", ENUM, true, false, List.of(), "WESTERN / CHINESE_PATENT / HERBAL"));
        fields.add(scalar("title", "处方标题", "处方信息", STRING, true, false, List.of(), "处方笺标题"));
        fields.add(scalar("treatmentPrinciple", "治法治则", "处方信息", STRING, true, false, List.of("EMPTY_BLANK"), "中医治法治则"));
        fields.add(scalar("note", "处方备注", "处方信息", STRING, true, false, List.of("EMPTY_BLANK"), "特别说明或草药煎服嘱托"));
        fields.add(scalar("totalAmount", "处方金额", "费用信息", AMOUNT, true, false, List.of("AMOUNT_2", "AMOUNT_CN"), "药品总金额（元）"));
        fields.add(scalar("authoredBy", "开方医师标识", "执行与追溯", STRING, true, false, List.of(), "开方医师账号或姓名"));
        fields.add(scalar("authoredByName", "开方医师", "执行与追溯", STRING, false, true, List.of("EMPTY_UNRECORDED"), "开方医师姓名"));
        fields.add(scalar("authoredAt", "开具时间", "执行与追溯", DATETIME, false, false, List.of("DATETIME", "DATE"), "处方开立时间"));
        fields.add(scalar("purposeText", "打印用途", "执行与追溯", STRING, true, false, List.of(), "输出用途"));
        fields.addAll(clinicalResidentFields());
        fields.add(list("diagnoses", "临床诊断", "处方信息", LIST, true, false, List.of("JOIN_DIAGNOSES"), "处方关联诊断",
                List.of(
                        scalar("code", "诊断编码", "诊断明细", STRING, true, false, List.of(), "ICD 编码"),
                        scalar("display", "诊断名称", "诊断明细", STRING, false, true, List.of(), "诊断名称"),
                        scalar("primary", "是否主诊断", "诊断明细", BOOLEAN, true, false, List.of(), "主诊断标记")
                )));
        fields.add(list("medications", "药品明细", "药品信息", LIST, false, true, List.of(), "处方药品列表",
                List.of(
                        scalar("medicationName", "药品通用名", "药品明细", STRING, false, true, List.of(), "药品名称"),
                        scalar("medicationCode", "药品编码", "药品明细", STRING, true, false, List.of(), "院内药品编码"),
                        scalar("productName", "商品名", "药品明细", STRING, true, false, List.of("EMPTY_BLANK"), "商品别名"),
                        scalar("specification", "规格", "药品明细", STRING, false, false, List.of("EMPTY_DASH"), "包装/制剂规格"),
                        scalar("quantity", "数量", "药品明细", NUMBER, false, false, List.of(), "发药数量"),
                        scalar("quantityUnit", "数量单位", "药品明细", STRING, false, false, List.of("UNIT_CN"), "发药包装单位"),
                        scalar("doseValue", "单次剂量", "药品明细", NUMBER, true, false, List.of("EMPTY_DASH"), "单次用量数值"),
                        scalar("doseUnit", "剂量单位", "药品明细", STRING, true, false, List.of("UNIT_CN", "EMPTY_BLANK"), "剂量单位"),
                        scalar("durationValue", "疗程/剂数", "药品明细", NUMBER, true, false, List.of("EMPTY_BLANK"), "疗程或中药剂数"),
                        scalar("durationUnit", "疗程单位", "药品明细", STRING, true, false, List.of("UNIT_CN", "EMPTY_BLANK"), "天/剂等"),
                        scalar("routeCode", "途径编码", "药品明细", STRING, true, false, List.of(), "给药途径编码"),
                        scalar("routeName", "给药途径", "药品明细", STRING, true, false, List.of("EMPTY_DASH"), "给药途径名称"),
                        scalar("frequencyCode", "频次编码", "药品明细", STRING, true, false, List.of(), "用药频次编码"),
                        scalar("frequencyName", "频次名称", "药品明细", STRING, true, false, List.of("EMPTY_DASH"), "用药频次中文"),
                        scalar("instruction", "用药嘱托", "药品明细", STRING, true, false, List.of("EMPTY_BLANK"), "如饭后服用、先煎/后下")
                )));

        Map<String, Object> western = mapOf(
                "title", "门诊处方笺",
                "categoryCode", "WESTERN",
                "organizationName", "青禾镇中心卫生院",
                "departmentName", "内科门诊",
                "encounterNo", "MZ202612040021",
                "prescriptionNo", "CF20261204009",
                "authoredAt", "2026-12-04T03:10:00Z",
                "authoredByName", "陈立明",
                "totalAmount", 68.50,
                "purposeText", "患者副本",
                "note", "请按时按量服药，如有皮疹立即停药就诊",
                "resident", residentSample("李思源", "1", "1992-07-08", "HR20260912088"),
                "diagnoses", List.of(mapOf("code", "J06.900", "display", "急性上呼吸道感染", "primary", true)),
                "medications", List.of(
                        mapOf("medicationName", "阿莫西林胶囊", "specification", "0.25g×24粒/盒", "quantity", 2, "quantityUnit", "盒",
                                "doseValue", 0.5, "doseUnit", "g", "routeCode", "PO", "routeName", "口服",
                                "frequencyCode", "TID", "frequencyName", "每日三次", "instruction", "饭后服用"),
                        mapOf("medicationName", "连花清瘟胶囊", "specification", "0.35g×24粒/盒", "quantity", 1, "quantityUnit", "盒",
                                "doseValue", 1.4, "doseUnit", "g", "routeCode", "PO", "routeName", "口服",
                                "frequencyCode", "TID", "frequencyName", "每日三次", "instruction", "温水送服")
                )
        );
        Map<String, Object> herbal = mapOf(
                "title", "中药饮片处方笺",
                "categoryCode", "HERBAL",
                "organizationName", "青禾镇中心卫生院",
                "departmentName", "中医科",
                "encounterNo", "MZ202612040033",
                "prescriptionNo", "ZY20261204004",
                "authoredAt", "2026-12-04T04:05:00Z",
                "authoredByName", "林仲景",
                "treatmentPrinciple", "疏风宣肺，清热解毒",
                "totalAmount", 112.80,
                "purposeText", "患者副本",
                "note", "共7剂，水煎服，每日1剂，分早晚两次温服",
                "resident", residentSample("周文博", "1", "1974-11-02", "HR20260912102"),
                "diagnoses", List.of(mapOf("code", "BNP010", "display", "感冒（风热犯肺证）", "primary", true)),
                "medications", List.of(
                        mapOf("medicationName", "金银花", "specification", "饮片", "doseValue", 10, "doseUnit", "g", "quantity", 70, "quantityUnit", "g", "instruction", "后下"),
                        mapOf("medicationName", "连翘", "specification", "饮片", "doseValue", 10, "doseUnit", "g", "quantity", 70, "quantityUnit", "g", "instruction", ""),
                        mapOf("medicationName", "薄荷", "specification", "饮片", "doseValue", 6, "doseUnit", "g", "quantity", 42, "quantityUnit", "g", "instruction", "后下"),
                        mapOf("medicationName", "荆芥", "specification", "饮片", "doseValue", 10, "doseUnit", "g", "quantity", 70, "quantityUnit", "g", "instruction", ""),
                        mapOf("medicationName", "牛蒡子", "specification", "饮片", "doseValue", 10, "doseUnit", "g", "quantity", 70, "quantityUnit", "g", "instruction", "先煎"),
                        mapOf("medicationName", "甘草", "specification", "饮片", "doseValue", 6, "doseUnit", "g", "quantity", 42, "quantityUnit", "g", "instruction", "")
                )
        );

        Map<String, Object> starter = mapOf(
                "paper", mapOf("widthMm", 210, "heightMm", 148, "marginTopMm", 9, "marginRightMm", 10, "marginBottomMm", 11, "marginLeftMm", 10),
                "header", mapOf("organizationPath", "organizationName", "titlePath", "title", "badge", "普通处方", "showDivider", true,
                        "continuationHeaderTemplate", "{{title}}（续页） · {{resident.fullName}}  {{prescriptionNo}}"),
                "footer", mapOf("leftTemplate", "处方号：{{prescriptionNo}}  {{resident.fullName}}", "rightTemplate", "金额：¥{{totalAmount|AMOUNT_2}}", "showPageNumber", true),
                "blocks", List.of(
                        mapOf("id", "pat_grid", "type", "fieldGrid", "columns", 3, "borderStyle", "GRID", "fields", List.of(
                                mapOf("id", "f_name", "label", "姓名", "path", "resident.fullName"),
                                mapOf("id", "f_gender", "label", "性别", "path", "resident.gender", "format", "GENDER"),
                                mapOf("id", "f_age", "label", "年龄", "path", "resident.birthDate", "format", "AGE"),
                                mapOf("id", "f_hr", "label", "档案号", "path", "resident.healthRecordNo"),
                                mapOf("id", "f_dept", "label", "科别", "path", "departmentName"),
                                mapOf("id", "f_time", "label", "开方时间", "path", "authoredAt", "format", "DATETIME")
                        )),
                        mapOf("id", "diag_sec", "type", "section", "title", "临床诊断", "path", "diagnoses", "format", "JOIN_DIAGNOSES", "style", "HIGHLIGHT"),
                        mapOf("id", "rp_label", "type", "text", "text", "Rp.", "fontSize", 14, "bold", true, "spacingAfter", 2),
                        mapOf("id", "western_tbl", "type", "table", "path", "medications",
                                "visibleWhen", mapOf("path", "categoryCode", "op", "NEQ", "value", "HERBAL"),
                                "repeatHeader", true, "showRowIndex", true, "borderStyle", "HORIZONTAL",
                                "endMarkerText", "——（以下空白）——",
                                "columns", List.of(
                                        mapOf("id", "c_name", "label", "药品名称 / 规格", "template", "{{medicationName}}  {{specification}}", "width", 3.2, "bold", true),
                                        mapOf("id", "c_dose", "label", "单次剂量", "template", "{{doseValue}}{{doseUnit|UNIT_CN}}", "width", 1.1),
                                        mapOf("id", "c_use", "label", "用法", "template", "{{routeName}} · {{frequencyName}}", "width", 1.8),
                                        mapOf("id", "c_qty", "label", "数量", "template", "{{quantity}}{{quantityUnit|UNIT_CN}}", "width", 0.9, "align", "RIGHT")
                                )),
                        mapOf("id", "herbal_grid", "type", "repeatGrid", "path", "medications",
                                "visibleWhen", mapOf("path", "categoryCode", "op", "EQ", "value", "HERBAL"),
                                "columns", 3, "cellBorder", true,
                                "endMarkerText", "——（以下空白）——",
                                "lines", List.of(
                                        mapOf("template", "{{medicationName}}  {{doseValue}}{{doseUnit|UNIT_CN}}", "fontSize", 9.5, "bold", true),
                                        mapOf("template", "{{instruction}}", "fontSize", 8)
                                )),
                        mapOf("id", "note_sec", "type", "section", "title", "处方备注", "path", "note", "style", "INLINE", "hideWhenEmpty", true),
                        mapOf("id", "sign_bar", "type", "signature", "columns", 4, "keepTogether", true, "items", List.of(
                                mapOf("id", "s_doc", "label", "开方医师", "path", "authoredByName"),
                                mapOf("id", "s_audit", "label", "审方药师", "blankLine", true),
                                mapOf("id", "s_disp", "label", "调配/复核", "blankLine", true),
                                mapOf("id", "s_amt", "label", "药费合计", "template", "¥{{totalAmount|AMOUNT_2}}")
                        ))
                )
        );
        return new PrintDataContract("OUTPATIENT_PRESCRIPTION", PrintTaskCodes.OUTPATIENT_WESTERN_PRESCRIPTION,
                "RHN.PRINT.OUTPATIENT_PRESCRIPTION.V1", 1, "Prescription", "FLOW", "",
                fields, List.of(
                new PrintSampleScenario("WESTERN", "西成药处方", "常规双药西成药处方样例", western),
                new PrintSampleScenario("HERBAL", "中药饮片处方", "草药饮片三列网格与先煎/后下嘱托样例", herbal)
        ), FLOW_V2, starter);
    }

    private PrintDataContract applicationContract(String documentType, String taskCode, String payloadSchema,
                                                  String title, String serviceType) {
        List<PrintFieldDefinition> fields = new ArrayList<>();
        fields.add(scalar("organizationName", "医疗机构名称", "机构信息", STRING, false, false, List.of(), "执业机构名称"));
        fields.add(scalar("orderingDepartmentName", "开单科室", "就诊信息", STRING, true, false, List.of(), "申请开立科室"));
        fields.add(scalar("departmentName", "执行科室", "就诊信息", STRING, false, false, List.of(), "检查/检验/治疗执行科室"));
        fields.add(scalar("encounterNo", "门诊号", "就诊信息", STRING, false, false, List.of(), "门诊流水号"));
        fields.add(scalar("requestNo", "申请单号", "申请信息", STRING, false, true, List.of("EMPTY_UNRECORDED"), "申请单编号"));
        fields.add(scalar("serviceTypeText", "项目分类", "申请信息", STRING, true, false, List.of(), "检验/检查/治疗"));
        fields.add(scalar("itemName", "主申请项目", "申请信息", STRING, true, false, List.of(), "首项申请名称"));
        fields.add(scalar("quantityText", "数量文本", "申请信息", STRING, true, false, List.of(), "项目数量及单位"));
        fields.add(scalar("clinicalSummary", "病情摘要", "申请信息", STRING, true, false, List.of("EMPTY_DASH"), "临床症状及病史摘要"));
        fields.add(scalar("clinicalDescription", "临床说明", "申请信息", STRING, true, false, List.of("EMPTY_DASH"), "临床说明与补充摘要"));
        fields.add(scalar("reason", "申请目的", "申请信息", STRING, true, false, List.of("EMPTY_DASH"), "申请原因"));
        if ("LABORATORY".equals(serviceType)) {
            fields.add(scalar("specimenType", "标本类型", "申请信息", STRING, true, false, List.of("EMPTY_DASH"), "建议采集标本"));
        }
        if ("EXAMINATION".equals(serviceType)) {
            fields.add(scalar("examinationType", "检查类别", "申请信息", STRING, true, false, List.of("EMPTY_DASH"), "影像/超声/心电等类别"));
            fields.add(scalar("examinationPurpose", "检查目的", "申请信息", STRING, true, false, List.of("EMPTY_BLANK"), "临床检查目的"));
        }
        fields.add(scalar("authoredBy", "申请医师标识", "执行与追溯", STRING, true, false, List.of(), "开立医师账号或姓名"));
        fields.add(scalar("authoredByName", "申请医师", "执行与追溯", STRING, false, true, List.of("EMPTY_UNRECORDED"), "开立医师姓名"));
        fields.add(scalar("authoredAt", "开具时间", "执行与追溯", DATETIME, false, false, List.of("DATETIME", "DATE"), "申请开立时间"));
        fields.add(scalar("businessDate", "业务日期", "执行与追溯", DATE, true, false, List.of("DATE"), "业务日期"));
        fields.addAll(clinicalResidentFields());
        fields.add(list("items", "申请项目明细", "申请信息", LIST, false, true, List.of(), "申请单内包含的诊疗项目",
                List.of(
                        scalar("itemCode", "项目编码", "项目明细", STRING, true, false, List.of(), "项目编码"),
                        scalar("itemName", "项目名称", "项目明细", STRING, false, true, List.of(), "申请项目名称"),
                        scalar("bodySiteText", "检查部位", "项目明细", STRING, true, false, List.of("EMPTY_BLANK"), "部位描述"),
                        scalar("quantityText", "数量", "项目明细", STRING, false, false, List.of(), "项目数量"),
                        scalar("clinicalDescription", "项目备注", "项目明细", STRING, true, false, List.of("EMPTY_DASH"), "明细备注")
                )));

        String extraLabel = "LABORATORY".equals(serviceType) ? "标本类型" : "EXAMINATION".equals(serviceType) ? "检查类别" : "项目分类";
        String extraPath = "LABORATORY".equals(serviceType) ? "specimenType" : "EXAMINATION".equals(serviceType) ? "examinationType" : "serviceTypeText";

        Map<String, Object> std = new LinkedHashMap<>();
        std.put("title", title);
        std.put("organizationName", "青禾镇中心卫生院");
        std.put("orderingDepartmentName", "全科门诊");
        std.put("departmentName", "LABORATORY".equals(serviceType) ? "检验科" : "EXAMINATION".equals(serviceType) ? "医学影像科" : "门诊治疗室");
        std.put("encounterNo", "MZ202612040025");
        std.put("requestNo", "SQ20261204007");
        std.put("serviceType", serviceType);
        std.put("serviceTypeText", "LABORATORY".equals(serviceType) ? "检验" : "EXAMINATION".equals(serviceType) ? "检查" : "治疗");
        std.put("itemName", "LABORATORY".equals(serviceType) ? "血常规+CRP" : "EXAMINATION".equals(serviceType) ? "胸部正侧位DR" : "雾化吸入治疗");
        std.put("quantityText", "1 项");
        std.put("specimenType", "静脉全血");
        std.put("examinationType", "X线摄影");
        std.put("examinationPurpose", "排查肺部感染");
        std.put("clinicalSummary", "发热伴咳嗽三天");
        std.put("clinicalDescription", "发热伴咳嗽三天，双肺呼吸音粗");
        std.put("reason", "明确感染指标及肺部病变");
        std.put("authoredByName", "陈立明");
        std.put("authoredAt", "2026-12-04T02:35:00Z");
        std.put("businessDate", "2026-12-04");
        std.put("resident", residentSample("张晓宁", "2", "1980-03-12", "HR20260912001"));
        std.put("items", List.of(mapOf(
                "itemCode", "SRV-001",
                "itemName", std.get("itemName"),
                "bodySiteText", "EXAMINATION".equals(serviceType) ? "胸部" : "",
                "quantityText", "1 项",
                "clinicalDescription", "-"
        )));

        Map<String, Object> starter = mapOf(
                "paper", mapOf("widthMm", 210, "heightMm", 297, "marginTopMm", 12, "marginRightMm", 12, "marginBottomMm", 12, "marginLeftMm", 12),
                "header", mapOf("organizationPath", "organizationName", "title", title, "badge", "申请单", "showDivider", true),
                "footer", mapOf("leftTemplate", "申请单号：{{requestNo}}  {{resident.fullName}}", "rightTemplate", "执行科室：{{departmentName}}", "showPageNumber", true),
                "blocks", List.of(
                        mapOf("id", "pat_grid", "type", "fieldGrid", "columns", 3, "borderStyle", "GRID", "fields", List.of(
                                mapOf("id", "f_name", "label", "姓名", "path", "resident.fullName"),
                                mapOf("id", "f_gender", "label", "性别", "path", "resident.gender", "format", "GENDER"),
                                mapOf("id", "f_age", "label", "年龄", "path", "resident.birthDate", "format", "AGE"),
                                mapOf("id", "f_hr", "label", "档案号", "path", "resident.healthRecordNo"),
                                mapOf("id", "f_req", "label", "申请单号", "path", "requestNo"),
                                mapOf("id", "f_extra", "label", extraLabel, "path", extraPath)
                        )),
                        mapOf("id", "sec_desc", "type", "section", "title", "临床说明", "path", "clinicalDescription", "style", "INLINE"),
                        mapOf("id", "sec_reason", "type", "section", "title", "申请目的", "path", "reason", "style", "INLINE"),
                        mapOf("id", "items_tbl", "type", "table", "path", "items", "showRowIndex", true, "columns", List.of(
                                mapOf("id", "c_item", "label", "申请项目", "path", "itemName", "width", 3, "bold", true),
                                mapOf("id", "c_site", "label", "部位", "path", "bodySiteText", "width", 1.5),
                                mapOf("id", "c_qty", "label", "数量", "path", "quantityText", "width", 1, "align", "RIGHT")
                        )),
                        mapOf("id", "sign_bar", "type", "signature", "columns", 3, "keepTogether", true, "items", List.of(
                                mapOf("id", "s_doc", "label", "申请医师", "path", "authoredByName"),
                                mapOf("id", "s_dept", "label", "执行科室", "path", "departmentName"),
                                mapOf("id", "s_time", "label", "开具时间", "path", "authoredAt", "format", "DATETIME")
                        ))
                )
        );
        return new PrintDataContract(documentType, taskCode, payloadSchema, 1, "ServiceRequest", "FLOW", "",
                fields, List.of(new PrintSampleScenario("STANDARD", "标准申请单", "常规门诊申请单样例", std)),
                FLOW_V2, starter);
    }

    private PrintDataContract oralMedicationCardContract() {
        List<PrintFieldDefinition> fields = new ArrayList<>(cardResidentFields());
        fields.add(scalar("taskNo", "执行任务号", "执行与追溯", STRING, true, false, List.of("EMPTY_DASH"), "关联申请单/任务号"));
        fields.add(scalar("medicationName", "药品名称", "药品信息", STRING, false, true, List.of(), "口服药品名称"));
        fields.add(scalar("doseText", "单次剂量", "药品信息", STRING, false, true, List.of(), "单次剂量展示"));
        fields.add(scalar("routeName", "给药途径", "药品信息", STRING, true, false, List.of(), "给药途径"));
        fields.add(scalar("frequencyName", "频次", "药品信息", STRING, true, false, List.of(), "频次名称"));
        fields.add(scalar("scheduledAtText", "计划时间", "执行与追溯", STRING, true, false, List.of(), "计划执行时点"));
        fields.add(scalar("instruction", "用药嘱托", "药品信息", STRING, true, false, List.of(), "核对与服用提示"));
        fields.add(scalar("safetyFlagsText", "安全提示", "执行与追溯", STRING, true, false, List.of(), "皮试/高警示标记"));
        fields.add(scalar("barcode", "执行条码", "执行与追溯", BARCODE, false, true, List.of(), "床旁扫码条码值"));

        Map<String, Object> std = mapOf(
                "patientName", "张晓宁", "gender", "女", "ageText", "46岁", "bedNo", "留观3床",
                "healthRecordNo", "HR20260912001", "taskNo", "ZL2026120401", "barcode", "2612040001",
                "medicationName", "阿莫西林胶囊", "doseText", "0.5g", "routeName", "口服",
                "frequencyName", "TID", "scheduledAtText", "12-04 14:30",
                "instruction", "饭后温水服用", "safetyFlagsText", "常规核对"
        );
        Map<String, Object> starter = mapOf(
                "paper", mapOf("widthMm", 80, "heightMm", 55),
                "elements", List.of(
                        mapOf("id", "title", "type", "text", "xMm", 2, "yMm", 2, "widthMm", 76, "heightMm", 6,
                                "text", "口服药卡", "fontSize", 12, "bold", true, "align", "CENTER"),
                        mapOf("id", "pat", "type", "text", "xMm", 2, "yMm", 9, "widthMm", 50, "heightMm", 6,
                                "template", "{{patientName}}  {{gender}} {{ageText}}", "fontSize", 9.5, "bold", true),
                        mapOf("id", "bed", "type", "text", "xMm", 53, "yMm", 9, "widthMm", 25, "heightMm", 6,
                                "template", "{{bedNo}}", "fontSize", 9, "align", "RIGHT"),
                        mapOf("id", "med", "type", "text", "xMm", 2, "yMm", 16, "widthMm", 76, "heightMm", 12,
                                "template", "{{medicationName}}  {{doseText}}", "fontSize", 10, "bold", true, "border", true),
                        mapOf("id", "usage", "type", "text", "xMm", 2, "yMm", 29, "widthMm", 76, "heightMm", 6,
                                "template", "{{routeName}} · {{frequencyName}} · {{scheduledAtText}}", "fontSize", 8.5),
                        mapOf("id", "instr", "type", "text", "xMm", 2, "yMm", 36, "widthMm", 44, "heightMm", 12,
                                "template", "{{instruction}}\n{{safetyFlagsText}}", "fontSize", 8),
                        mapOf("id", "bc", "type", "barcode", "xMm", 48, "yMm", 37, "widthMm", 30, "heightMm", 13,
                                "path", "barcode", "showText", true)
                )
        );
        return new PrintDataContract("ORAL_MEDICATION_CARD", PrintTaskCodes.ORAL_MEDICATION_CARD,
                "RHN.PRINT.ORAL_MEDICATION_CARD.V1", 1, "MedicationExecutionTask", "CANVAS", "",
                fields, List.of(new PrintSampleScenario("STANDARD", "标准口服药卡", "80mm 热敏口服给药核对卡", std)),
                CANVAS_V2, starter);
    }

    private PrintDataContract infusionLabelContract() {
        List<PrintFieldDefinition> fields = new ArrayList<>(cardResidentFields());
        fields.add(scalar("taskNo", "执行任务号", "执行与追溯", STRING, true, false, List.of(), "关联任务号"));
        fields.add(scalar("infusionGroupText", "输液组药品与剂量", "药品信息", STRING, false, true, List.of(), "同组溶媒与主药换行拼接"));
        fields.add(scalar("routeName", "给药途径", "药品信息", STRING, true, false, List.of(), "静滴/静推"));
        fields.add(scalar("frequencyName", "频次", "药品信息", STRING, true, false, List.of(), "给药频次"));
        fields.add(scalar("rateText", "滴速", "执行与追溯", STRING, true, false, List.of(), "医嘱滴速"));
        fields.add(scalar("safetyFlagsText", "安全/皮试警示", "执行与追溯", STRING, false, true, List.of(), "皮试与高警示标识"));
        fields.add(scalar("scheduledAtText", "计划时间", "执行与追溯", STRING, true, false, List.of(), "计划输液时间"));
        fields.add(scalar("barcode", "瓶签条码", "执行与追溯", BARCODE, false, true, List.of(), "输液核对条码"));

        Map<String, Object> std = mapOf(
                "patientName", "张晓宁", "gender", "女", "ageText", "46岁", "bedNo", "输液2座",
                "healthRecordNo", "HR20260912001", "taskNo", "SY2026120403", "barcode", "2612040003",
                "infusionGroupText", "0.9%氯化钠注射液 250ml\n注射用头孢曲松钠 2g",
                "routeName", "静滴", "frequencyName", "QD", "rateText", "40滴/分",
                "safetyFlagsText", "皮试结果已放行", "scheduledAtText", "12-04 14:30"
        );
        Map<String, Object> longNames = new LinkedHashMap<>(std);
        longNames.put("infusionGroupText", "5%葡萄糖氯化钠注射液（软袋双阀） 500ml\n注射用阿莫西林钠克拉维酸钾 1.2g\n维生素C注射液 2g");

        Map<String, Object> starter = mapOf(
                "paper", mapOf("widthMm", 70, "heightMm", 50),
                "elements", List.of(
                        mapOf("id", "title", "type", "text", "xMm", 2, "yMm", 1.5, "widthMm", 38, "heightMm", 5.5,
                                "text", "输液瓶签", "fontSize", 10.5, "bold", true),
                        mapOf("id", "time", "type", "text", "xMm", 40, "yMm", 1.5, "widthMm", 28, "heightMm", 5.5,
                                "template", "{{scheduledAtText}}", "fontSize", 8, "align", "RIGHT"),
                        mapOf("id", "pat", "type", "text", "xMm", 2, "yMm", 7.5, "widthMm", 66, "heightMm", 5.5,
                                "template", "{{patientName}}  {{bedNo}}  {{healthRecordNo}}", "fontSize", 8.5, "bold", true),
                        mapOf("id", "grp", "type", "text", "xMm", 2, "yMm", 13.5, "widthMm", 66, "heightMm", 17.5,
                                "template", "{{infusionGroupText}}", "fontSize", 8.5, "border", true, "overflow", "SHRINK"),
                        mapOf("id", "route", "type", "text", "xMm", 2, "yMm", 32, "widthMm", 37, "heightMm", 5.5,
                                "template", "{{routeName}} · {{rateText}}", "fontSize", 8),
                        mapOf("id", "safe", "type", "text", "xMm", 2, "yMm", 38.5, "widthMm", 37, "heightMm", 6,
                                "template", "{{safetyFlagsText}}", "fontSize", 8, "bold", true),
                        mapOf("id", "bc", "type", "barcode", "xMm", 40, "yMm", 32.5, "widthMm", 28, "heightMm", 13,
                                "path", "barcode", "showText", true)
                )
        );
        return new PrintDataContract("INFUSION_LABEL", PrintTaskCodes.INFUSION_LABEL,
                "RHN.PRINT.INFUSION_LABEL.V1", 1, "MedicationExecutionTask", "CANVAS", "",
                fields, List.of(
                new PrintSampleScenario("STANDARD", "标准输液瓶签", "70×50mm 标准两药配伍输液标签", std),
                new PrintSampleScenario("LONG_MULTI_PAGE", "多药长药名压测", "验证长药名在70×50标签框内的收缩与溢出保护", longNames)
        ), CANVAS_V2, starter);
    }

    private PrintDataContract infusionPatrolCardContract() {
        List<PrintFieldDefinition> fields = new ArrayList<>(cardResidentFields());
        fields.add(scalar("infusionGroupText", "输液组内容", "药品信息", STRING, false, true, List.of(), "输液药品组合"));
        fields.add(scalar("startedAtText", "开始时间", "执行与追溯", STRING, true, false, List.of("EMPTY_DASH"), "输液开始时间"));
        fields.add(scalar("siteText", "穿刺部位", "执行与追溯", STRING, true, false, List.of("EMPTY_DASH"), "穿刺部位"));
        fields.add(scalar("rateText", "初始滴速", "执行与追溯", STRING, true, false, List.of("EMPTY_DASH"), "起始滴速"));
        fields.add(scalar("endedAtText", "结束时间", "执行与追溯", STRING, true, false, List.of("EMPTY_DASH"), "拔针结束时间"));
        fields.add(scalar("checkerName", "核对人", "执行与追溯", STRING, true, false, List.of("EMPTY_BLANK"), "双人核对护士"));
        fields.add(list("patrolRows", "巡视记录明细", "执行与追溯", LIST, true, true, List.of(), "定时巡视记录行",
                List.of(
                        scalar("timeText", "巡视时间", "巡视行", STRING, true, true, List.of(), "巡视时间点"),
                        scalar("rateText", "滴速", "巡视行", STRING, true, false, List.of(), "当时滴速"),
                        scalar("observation", "观察与穿刺情况", "巡视行", STRING, true, true, List.of(), "巡视观察记录"),
                        scalar("operatorName", "巡视护士", "巡视行", STRING, true, false, List.of(), "执行签名")
                )));

        Map<String, Object> std = mapOf(
                "patientName", "张晓宁", "gender", "女", "ageText", "46岁", "bedNo", "输液2座",
                "healthRecordNo", "HR20260912001", "infusionGroupText", "0.9%氯化钠 250ml + 头孢曲松钠 2g",
                "startedAtText", "2026-12-04 14:30", "siteText", "左前臂贵要静脉", "rateText", "40滴/分",
                "endedAtText", "", "checkerName", "李护士",
                "patrolRows", List.of(
                        mapOf("timeText", "14:45", "rateText", "40滴/分", "observation", "穿刺点无渗血肿胀，患者无不适", "operatorName", "王护士"),
                        mapOf("timeText", "15:15", "rateText", "40滴/分", "observation", "输液通畅，生命体征平稳", "operatorName", "王护士")
                )
        );
        Map<String, Object> starter = mapOf(
                "paper", mapOf("widthMm", 148, "heightMm", 210, "marginTopMm", 10, "marginRightMm", 10, "marginBottomMm", 10, "marginLeftMm", 10),
                "header", mapOf("title", "输液巡视卡", "subtitle", "WS/T 433—2023 静脉治疗巡视记录", "showDivider", true),
                "footer", mapOf("leftTemplate", "{{patientName}}  {{bedNo}}", "showPageNumber", true),
                "blocks", List.of(
                        mapOf("id", "pat_grid", "type", "fieldGrid", "columns", 2, "fields", List.of(
                                mapOf("id", "f_name", "label", "患者姓名", "path", "patientName"),
                                mapOf("id", "f_bed", "label", "床/座号", "path", "bedNo"),
                                mapOf("id", "f_grp", "label", "输液组", "path", "infusionGroupText"),
                                mapOf("id", "f_start", "label", "开始时间", "path", "startedAtText"),
                                mapOf("id", "f_site", "label", "穿刺部位", "path", "siteText"),
                                mapOf("id", "f_rate", "label", "初始滴速", "path", "rateText")
                        )),
                        mapOf("id", "patrol_tbl", "type", "table", "path", "patrolRows", "emptyText", "手工巡视留白区",
                                "columns", List.of(
                                        mapOf("id", "c_t", "label", "巡视时间", "path", "timeText", "width", 1.1),
                                        mapOf("id", "c_r", "label", "滴速", "path", "rateText", "width", 0.9),
                                        mapOf("id", "c_o", "label", "穿刺部位及输液反应观察", "path", "observation", "width", 2.8),
                                        mapOf("id", "c_op", "label", "巡视人", "path", "operatorName", "width", 1.0)
                                )),
                        mapOf("id", "sign_bar", "type", "signature", "columns", 2, "items", List.of(
                                mapOf("id", "s_end", "label", "拔针结束时间", "path", "endedAtText"),
                                mapOf("id", "s_chk", "label", "复核人签名", "path", "checkerName")
                        ))
                )
        );
        return new PrintDataContract("INFUSION_PATROL_CARD", PrintTaskCodes.INFUSION_PATROL_CARD,
                "RHN.PRINT.INFUSION_PATROL_CARD.V1", 1, "MedicationExecutionTask", "FLOW", "",
                fields, List.of(new PrintSampleScenario("STANDARD", "标准输液巡视卡", "A5 纵向输液巡视卡", std)),
                FLOW_V2, starter);
    }

    private PrintDataContract registrationTicketContract() {
        List<PrintFieldDefinition> fields = List.of(
                scalar("organizationName", "机构名称", "机构信息", STRING, false, false, List.of(), "医疗机构名称"),
                scalar("ticketNo", "候诊排队序号", "排队信息", STRING, false, true, List.of(), "排队叫号号"),
                scalar("sequenceNo", "顺序号", "排队信息", NUMBER, true, false, List.of(), "排队数字序号"),
                scalar("registrationNo", "挂号单号", "就诊信息", STRING, false, true, List.of(), "挂号唯一编号"),
                scalar("residentName", "患者姓名", "患者信息", STRING, false, true, List.of(), "挂号患者姓名"),
                scalar("gender", "性别", "患者信息", ENUM, true, false, List.of("GENDER"), "患者性别"),
                scalar("healthRecordNo", "健康档案号", "患者信息", STRING, true, false, List.of("EMPTY_DASH"), "健康档案号"),
                scalar("departmentName", "就诊科室", "就诊信息", STRING, false, true, List.of(), "挂号科室"),
                scalar("locationName", "诊室地址", "就诊信息", STRING, true, false, List.of(), "候诊诊室位置"),
                scalar("practitionerName", "接诊医生", "就诊信息", STRING, true, false, List.of(), "出诊医师"),
                scalar("serviceName", "诊疗项目", "就诊信息", STRING, true, false, List.of(), "号别/服务名称"),
                scalar("sdDayPartText", "出诊时段", "就诊信息", STRING, true, false, List.of(), "上午/下午/当日出诊"),
                scalar("payableAmount", "自费实收", "费用信息", AMOUNT, true, false, List.of("AMOUNT_2"), "自费实收金额"),
                scalar("paymentMethodName", "支付方式", "费用信息", STRING, true, false, List.of(), "支付渠道名称"),
                scalar("baseFee", "挂号总费用", "费用信息", AMOUNT, true, false, List.of("AMOUNT_2"), "总挂号费"),
                scalar("insuranceDeduction", "医保统筹/减免", "费用信息", AMOUNT, true, false, List.of("AMOUNT_2"), "医保抵扣金额"),
                scalar("seniorDiscount", "优待减免", "费用信息", AMOUNT, true, false, List.of("AMOUNT_2"), "优待减免金额"),
                scalar("registeredAtText", "挂号时间", "执行与追溯", STRING, false, false, List.of(), "挂号登记时间"),
                scalar("validUntilText", "效期截止", "执行与追溯", STRING, true, false, List.of(), "号源有效截止时间"),
                scalar("barcode", "挂号条码", "执行与追溯", BARCODE, false, true, List.of(), "挂号单条码")
        );

        Map<String, Object> std = mapOf(
                "title", "门诊挂号就诊凭条", "organizationName", "青禾镇中心卫生院",
                "ticketNo", "A012", "sequenceNo", 12, "registrationNo", "GH202612040012", "barcode", "GH202612040012",
                "residentName", "张晓宁", "gender", "2", "healthRecordNo", "HR20260912001",
                "departmentName", "全科医疗科", "locationName", "门诊楼1层 2诊室", "practitionerName", "陈立明",
                "serviceName", "普通门诊", "sdDayPartText", "下午出诊", "payableAmount", "10.00",
                "paymentMethodName", "微信支付", "baseFee", "15.00", "insuranceDeduction", "5.00", "seniorDiscount", "0.00",
                "registeredAtText", "2026-12-04 14:15", "validUntilText", "2026-12-04 17:30:00前"
        );
        Map<String, Object> starter = mapOf(
                "paper", mapOf("widthMm", 80, "heightMm", 140),
                "elements", List.of(
                        mapOf("id", "org", "type", "text", "xMm", 2, "yMm", 2.5, "widthMm", 76, "heightMm", 7.5,
                                "template", "{{organizationName}}", "fontSize", 10.5, "bold", true, "align", "CENTER"),
                        mapOf("id", "sub", "type", "text", "xMm", 2, "yMm", 10.5, "widthMm", 76, "heightMm", 5,
                                "text", "门诊挂号就诊凭条", "fontSize", 8.5, "align", "CENTER"),
                        mapOf("id", "line1", "type", "line", "xMm", 2, "yMm", 16, "widthMm", 76, "heightMm", 0),
                        mapOf("id", "t_lbl", "type", "text", "xMm", 2, "yMm", 18, "widthMm", 76, "heightMm", 5,
                                "text", "候诊排队序号", "fontSize", 8, "align", "CENTER"),
                        mapOf("id", "t_no", "type", "text", "xMm", 2, "yMm", 23, "widthMm", 76, "heightMm", 14,
                                "template", "{{ticketNo}}", "fontSize", 26, "bold", true, "align", "CENTER"),
                        mapOf("id", "line2", "type", "line", "xMm", 2, "yMm", 38, "widthMm", 76, "heightMm", 0),
                        mapOf("id", "reg_no", "type", "text", "xMm", 3, "yMm", 40, "widthMm", 74, "heightMm", 5.5,
                                "template", "挂号单号：{{registrationNo}}", "fontSize", 8.5),
                        mapOf("id", "pat", "type", "text", "xMm", 3, "yMm", 46, "widthMm", 74, "heightMm", 5.5,
                                "template", "患者姓名：{{residentName}}", "fontSize", 9, "bold", true),
                        mapOf("id", "dept", "type", "text", "xMm", 3, "yMm", 52, "widthMm", 74, "heightMm", 5.5,
                                "template", "就诊科室：{{departmentName}}", "fontSize", 9, "bold", true),
                        mapOf("id", "loc", "type", "text", "xMm", 3, "yMm", 58, "widthMm", 74, "heightMm", 5.5,
                                "template", "诊室位置：{{locationName}}", "fontSize", 8.5),
                        mapOf("id", "doc", "type", "text", "xMm", 3, "yMm", 64, "widthMm", 74, "heightMm", 5.5,
                                "template", "接诊医生：{{practitionerName}}（{{sdDayPartText}}）", "fontSize", 8.5),
                        mapOf("id", "fee", "type", "text", "xMm", 3, "yMm", 70, "widthMm", 74, "heightMm", 5.5,
                                "template", "自费实收：¥{{payableAmount}}（{{paymentMethodName}}）", "fontSize", 8.5, "bold", true),
                        mapOf("id", "time", "type", "text", "xMm", 3, "yMm", 76, "widthMm", 74, "heightMm", 5.5,
                                "template", "挂号时间：{{registeredAtText}}", "fontSize", 8),
                        mapOf("id", "bc", "type", "barcode", "xMm", 15, "yMm", 85, "widthMm", 50, "heightMm", 14,
                                "path", "barcode", "showText", true),
                        mapOf("id", "tip", "type", "text", "xMm", 2, "yMm", 103, "widthMm", 76, "heightMm", 8,
                                "template", "效期截止：{{validUntilText}}\n请前往候诊区关注叫号大屏", "fontSize", 7.5, "align", "CENTER")
                )
        );
        return new PrintDataContract("OUTPATIENT_REGISTRATION_TICKET", PrintTaskCodes.OUTPATIENT_REGISTRATION_TICKET,
                "RHN.PRINT.OUTPATIENT_REGISTRATION_TICKET.V1", 1, "PatientRegistration", "CANVAS", "",
                fields, List.of(new PrintSampleScenario("STANDARD", "标准挂号凭条", "80mm 热敏挂号就诊凭条", std)),
                CANVAS_V2, starter);
    }

    private PrintDataContract laboratoryReportContract() {
        List<PrintFieldDefinition> fields = new ArrayList<>();
        fields.add(scalar("organizationName", "医疗机构名称", "机构信息", STRING, false, false, List.of(), "医疗机构名称"));
        fields.add(scalar("departmentName", "检验科室", "执行与追溯", STRING, false, false, List.of(), "报告科室"));
        fields.add(scalar("title", "报告名称", "报告信息", STRING, false, false, List.of(), "检验报告标题"));
        fields.add(scalar("reportNo", "报告编号", "报告信息", STRING, false, true, List.of(), "外部或系统报告号"));
        fields.add(scalar("reportVersion", "报告版本", "报告信息", NUMBER, false, false, List.of(), "报告版本号"));
        fields.addAll(clinicalResidentFields());
        fields.add(scalar("conclusion", "结果说明", "报告信息", STRING, true, false, List.of("EMPTY_BLANK"), "检验综合结论"));
        fields.add(scalar("correctionReason", "更正原因", "报告信息", STRING, true, false, List.of("EMPTY_BLANK"), "更正报告原因说明"));
        fields.add(scalar("authorName", "检验/录入人", "执行与追溯", STRING, true, false, List.of(), "报告录入人"));
        fields.add(scalar("signerName", "审核/签发人", "执行与追溯", STRING, false, true, List.of(), "报告签发人"));
        fields.add(scalar("issuedAt", "签发时间", "执行与追溯", DATETIME, false, false, List.of("DATETIME", "DATE"), "报告签发时间"));
        fields.add(list("items", "检验指标明细", "检验结果", LIST, false, true, List.of(), "检验指标行",
                List.of(
                        scalar("name", "指标名称", "指标明细", STRING, false, true, List.of(), "检验项目/指标名称"),
                        scalar("value", "测定结果", "指标明细", STRING, false, true, List.of(), "带比较符的测定值"),
                        scalar("unit", "单位", "指标明细", STRING, true, false, List.of("EMPTY_DASH"), "结果单位"),
                        scalar("range", "参考区间", "指标明细", STRING, true, false, List.of("EMPTY_DASH"), "医学参考范围"),
                        scalar("flag", "提示标志", "指标明细", STRING, true, false, List.of(), "偏高/偏低/正常/危急")
                )));

        Map<String, Object> std = mapOf(
                "title", "临床血细胞分析检验报告", "organizationName", "青禾镇中心卫生院", "departmentName", "医学检验科",
                "reportNo", "LIS202612040081", "reportVersion", 1,
                "resident", residentSample("张晓宁", "2", "1980-03-12", "HR20260912001"),
                "items", List.of(
                        mapOf("name", "白细胞计数 (WBC)", "value", "11.4", "unit", "10^9/L", "range", "3.5～9.5", "flag", "H"),
                        mapOf("name", "红细胞计数 (RBC)", "value", "4.32", "unit", "10^12/L", "range", "3.8～5.1", "flag", "正常"),
                        mapOf("name", "血红蛋白 (HGB)", "value", "128", "unit", "g/L", "range", "115～150", "flag", "正常"),
                        mapOf("name", "C反应蛋白 (CRP)", "value", "18.6", "unit", "mg/L", "range", "0～10", "flag", "H")
                ),
                "conclusion", "白细胞及CRP轻度升高，建议结合临床症状评估。",
                "correctionReason", "",
                "authorName", "周检验", "signerName", "王主任", "issuedAt", "2026-12-04T03:45:00Z"
        );
        Map<String, Object> starter = mapOf(
                "paper", mapOf("widthMm", 210, "heightMm", 297, "marginTopMm", 12, "marginRightMm", 12, "marginBottomMm", 12, "marginLeftMm", 12),
                "header", mapOf("organizationPath", "organizationName", "titlePath", "title", "subtitle", "{{departmentName}}", "badge", "检验报告", "showDivider", true,
                        "continuationHeaderTemplate", "{{title}}（续页） · {{resident.fullName}}  {{reportNo}}"),
                "footer", mapOf("leftTemplate", "报告号：{{reportNo}}  V{{reportVersion}}", "rightTemplate", "签发：{{signerName}}", "showPageNumber", true),
                "blocks", List.of(
                        mapOf("id", "pat_grid", "type", "fieldGrid", "columns", 3, "borderStyle", "GRID", "fields", List.of(
                                mapOf("id", "f_name", "label", "姓名", "path", "resident.fullName"),
                                mapOf("id", "f_gender", "label", "性别", "path", "resident.gender", "format", "GENDER"),
                                mapOf("id", "f_age", "label", "年龄", "path", "resident.birthDate", "format", "AGE"),
                                mapOf("id", "f_hr", "label", "档案号", "path", "resident.healthRecordNo"),
                                mapOf("id", "f_rno", "label", "报告编号", "path", "reportNo"),
                                mapOf("id", "f_ver", "label", "报告版本", "template", "V{{reportVersion}}")
                        )),
                        mapOf("id", "lab_tbl", "type", "table", "path", "items", "repeatHeader", true, "showRowIndex", true, "columns", List.of(
                                mapOf("id", "c_name", "label", "检验项目", "path", "name", "width", 3, "bold", true),
                                mapOf("id", "c_val", "label", "结果", "path", "value", "width", 1.5, "align", "RIGHT", "bold", true),
                                mapOf("id", "c_unit", "label", "单位", "path", "unit", "width", 1.5),
                                mapOf("id", "c_range", "label", "参考区间", "path", "range", "width", 2.2),
                                mapOf("id", "c_flag", "label", "提示", "path", "flag", "width", 1.0, "align", "CENTER")
                        )),
                        mapOf("id", "sec_concl", "type", "section", "title", "结果说明", "path", "conclusion", "style", "INLINE", "hideWhenEmpty", true),
                        mapOf("id", "sec_corr", "type", "section", "title", "更正原因", "path", "correctionReason", "style", "HIGHLIGHT", "hideWhenEmpty", true),
                        mapOf("id", "sign_bar", "type", "signature", "columns", 3, "items", List.of(
                                mapOf("id", "s_auth", "label", "检验者", "path", "authorName"),
                                mapOf("id", "s_sign", "label", "审核签发", "path", "signerName"),
                                mapOf("id", "s_time", "label", "签发时间", "path", "issuedAt", "format", "DATETIME")
                        ))
                )
        );
        return new PrintDataContract("LABORATORY_REPORT", PrintTaskCodes.LABORATORY_REPORT,
                "RHN.PRINT.LABORATORY_REPORT.V1", 1, "DiagnosticReport", "FLOW", "",
                fields, List.of(new PrintSampleScenario("STANDARD", "标准检验报告", "A4 检验指标报告样例", std)),
                FLOW_V2, starter);
    }

    private PrintDataContract examinationReportContract() {
        List<PrintFieldDefinition> fields = new ArrayList<>();
        fields.add(scalar("organizationName", "医疗机构名称", "机构信息", STRING, false, false, List.of(), "医疗机构名称"));
        fields.add(scalar("departmentName", "检查科室", "执行与追溯", STRING, false, false, List.of(), "检查科室"));
        fields.add(scalar("title", "报告名称", "报告信息", STRING, false, false, List.of(), "检查报告标题"));
        fields.add(scalar("reportNo", "报告编号", "报告信息", STRING, false, true, List.of(), "检查报告编号"));
        fields.add(scalar("reportVersion", "报告版本", "报告信息", NUMBER, false, false, List.of(), "报告版本号"));
        fields.addAll(clinicalResidentFields());
        fields.add(scalar("findings", "检查所见", "报告信息", STRING, false, true, List.of("EMPTY_UNRECORDED"), "影像/功能检查所见"));
        fields.add(scalar("conclusion", "检查结论", "报告信息", STRING, false, true, List.of("EMPTY_UNRECORDED"), "检查诊断意见"));
        fields.add(scalar("correctionReason", "更正原因", "报告信息", STRING, true, false, List.of("EMPTY_BLANK"), "更正说明"));
        fields.add(list("images", "关键图像", "图像信息", IMAGE_LIST, true, false, List.of(), "授权随报告输出的关键图像", List.of()));
        fields.add(scalar("authorName", "操作/录入人", "执行与追溯", STRING, true, false, List.of(), "报告录入人"));
        fields.add(scalar("signerName", "签发医师", "执行与追溯", STRING, false, true, List.of(), "审核签发医师"));
        fields.add(scalar("issuedAt", "签发时间", "执行与追溯", DATETIME, false, false, List.of("DATETIME", "DATE"), "签发时间"));

        Map<String, Object> std = mapOf(
                "title", "数字化X线摄影检查报告", "organizationName", "青禾镇中心卫生院", "departmentName", "医学影像科",
                "reportNo", "PACS20261204019", "reportVersion", 1,
                "resident", residentSample("张晓宁", "2", "1980-03-12", "HR20260912001"),
                "findings", "双肺纹理增多、增粗，右下肺野见少许斑片状模糊影；心影大小形态在正常范围，双侧膈面光整，肋膈角锐利。",
                "conclusion", "1. 右下肺少许炎性改变，建议结合临床；2. 心膈未见明显异常。",
                "correctionReason", "",
                "images", List.of(),
                "authorName", "孙技师", "signerName", "吴主任", "issuedAt", "2026-12-04T04:10:00Z"
        );
        Map<String, Object> starter = mapOf(
                "paper", mapOf("widthMm", 210, "heightMm", 297, "marginTopMm", 12, "marginRightMm", 12, "marginBottomMm", 12, "marginLeftMm", 12),
                "header", mapOf("organizationPath", "organizationName", "titlePath", "title", "subtitle", "{{departmentName}}", "badge", "检查报告", "showDivider", true),
                "footer", mapOf("leftTemplate", "报告号：{{reportNo}}  V{{reportVersion}}", "rightTemplate", "签发：{{signerName}}", "showPageNumber", true),
                "blocks", List.of(
                        mapOf("id", "pat_grid", "type", "fieldGrid", "columns", 3, "borderStyle", "GRID", "fields", List.of(
                                mapOf("id", "f_name", "label", "姓名", "path", "resident.fullName"),
                                mapOf("id", "f_gender", "label", "性别", "path", "resident.gender", "format", "GENDER"),
                                mapOf("id", "f_age", "label", "年龄", "path", "resident.birthDate", "format", "AGE"),
                                mapOf("id", "f_hr", "label", "档案号", "path", "resident.healthRecordNo"),
                                mapOf("id", "f_rno", "label", "报告编号", "path", "reportNo"),
                                mapOf("id", "f_ver", "label", "报告版本", "template", "V{{reportVersion}}")
                        )),
                        mapOf("id", "sec_find", "type", "section", "title", "检查所见", "path", "findings", "style", "BOX"),
                        mapOf("id", "sec_concl", "type", "section", "title", "检查结论", "path", "conclusion", "style", "HIGHLIGHT"),
                        mapOf("id", "img_blk", "type", "images", "title", "关键图像", "path", "images", "maxHeightMm", 110),
                        mapOf("id", "sec_corr", "type", "section", "title", "更正原因", "path", "correctionReason", "style", "INLINE", "hideWhenEmpty", true),
                        mapOf("id", "sign_bar", "type", "signature", "columns", 3, "items", List.of(
                                mapOf("id", "s_auth", "label", "检查技师", "path", "authorName"),
                                mapOf("id", "s_sign", "label", "签发医师", "path", "signerName"),
                                mapOf("id", "s_time", "label", "签发时间", "path", "issuedAt", "format", "DATETIME")
                        ))
                )
        );
        return new PrintDataContract("EXAMINATION_REPORT", PrintTaskCodes.EXAMINATION_REPORT,
                "RHN.PRINT.EXAMINATION_REPORT.V1", 1, "DiagnosticReport", "FLOW", "",
                fields, List.of(new PrintSampleScenario("STANDARD", "标准检查报告", "A4 影像检查报告样例", std)),
                FLOW_V2, starter);
    }

    private PrintDataContract specimenLabelContract() {
        List<PrintFieldDefinition> fields = new ArrayList<>();
        fields.add(scalar("organizationName", "机构名称", "机构信息", STRING, true, false, List.of(), "医疗机构名称"));
        fields.add(scalar("departmentName", "采集科室", "执行与追溯", STRING, true, false, List.of(), "标本采集或检验科室"));
        fields.addAll(clinicalResidentFields());
        fields.add(scalar("specimenNo", "标本号", "标本信息", STRING, false, true, List.of(), "标本唯一条码号"));
        fields.add(scalar("specimenName", "标本类型", "标本信息", STRING, false, true, List.of(), "静脉血/尿液等"));
        fields.add(scalar("containerName", "容器类型", "标本信息", STRING, true, false, List.of("EMPTY_BLANK"), "真空采血管颜色及类型"));
        fields.add(scalar("itemsText", "检验项目", "标本信息", STRING, false, false, List.of(), "合管检验项目顿号拼接"));
        fields.add(scalar("collectedAt", "采集时间", "执行与追溯", DATETIME, true, false, List.of("DATETIME"), "标本采集时间"));
        fields.add(scalar("barcode", "标本条码", "执行与追溯", BARCODE, false, true, List.of(), "一维条码值"));

        Map<String, Object> std = mapOf(
                "organizationName", "青禾镇中心卫生院", "departmentName", "检验科采血窗",
                "resident", residentSample("张晓宁", "2", "1980-03-12", "HR20260912001"),
                "specimenNo", "BB202612040088", "barcode", "BB202612040088",
                "specimenName", "静脉全血", "containerName", "紫帽 EDTA 管",
                "itemsText", "血常规、超敏CRP", "collectedAt", "2026-12-04T02:40:00Z"
        );
        Map<String, Object> starter = mapOf(
                "paper", mapOf("widthMm", 60, "heightMm", 40),
                "elements", List.of(
                        mapOf("id", "pat", "type", "text", "xMm", 2, "yMm", 2, "widthMm", 56, "heightMm", 5,
                                "template", "{{resident.fullName}}  {{resident.gender|GENDER}}  {{resident.healthRecordNo}}",
                                "fontSize", 8, "bold", true),
                        mapOf("id", "spec", "type", "text", "xMm", 2, "yMm", 7.5, "widthMm", 56, "heightMm", 5,
                                "template", "{{specimenName}} · {{containerName}}", "fontSize", 7.5),
                        mapOf("id", "items", "type", "text", "xMm", 2, "yMm", 13, "widthMm", 56, "heightMm", 6,
                                "template", "{{itemsText}}", "fontSize", 7.5, "overflow", "SHRINK"),
                        mapOf("id", "no", "type", "text", "xMm", 2, "yMm", 19.5, "widthMm", 56, "heightMm", 4.5,
                                "template", "{{specimenNo}}", "fontSize", 7.5, "align", "CENTER"),
                        mapOf("id", "bc", "type", "barcode", "xMm", 2, "yMm", 24.5, "widthMm", 56, "heightMm", 13,
                                "path", "barcode", "moduleWidthMm", 0.25, "quietZoneMm", 2.5, "showText", false)
                )
        );
        return new PrintDataContract("SPECIMEN_LABEL", PrintTaskCodes.SPECIMEN_LABEL,
                "RHN.PRINT.SPECIMEN_LABEL.V1", 1, "DiagnosticSpecimen", "CANVAS", "",
                fields, List.of(new PrintSampleScenario("STANDARD", "标准标本标签", "60×40mm 检验标本条码标签", std)),
                CANVAS_V2, starter);
    }

    private static Map<String, Object> mapOf(Object... pairs) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) {
            map.put((String) pairs[i], pairs[i + 1]);
        }
        return map;
    }
}
