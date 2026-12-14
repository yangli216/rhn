package com.rhn.inpatient.application;

import com.rhn.platform.printing.api.PrintDataContract;
import com.rhn.platform.printing.api.PrintDataContractContributor;
import com.rhn.platform.printing.api.PrintFieldDefinition;
import com.rhn.platform.printing.api.PrintSampleScenario;
import com.rhn.shared.json.JsonCodec;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static com.rhn.platform.printing.api.PrintFieldDataType.BARCODE;
import static com.rhn.platform.printing.api.PrintFieldDataType.LIST;
import static com.rhn.platform.printing.api.PrintFieldDataType.STRING;

@Component
public class InpatientNursingPrintContracts implements PrintDataContractContributor {
    private final JsonCodec json;

    public InpatientNursingPrintContracts(JsonCodec json) { this.json = json; }

    @Override
    public List<PrintDataContract> contracts() {
        return List.of(identity("INPATIENT_WRISTBAND", InpatientIdentificationPrintData.WRISTBAND, "住院腕带", true),
                identity("INPATIENT_BEDSIDE_CARD", InpatientIdentificationPrintData.BEDSIDE_CARD, "住院床头卡", false),
                ward("INPATIENT_NURSE_EXECUTION_SHEET", InpatientWardPrintData.EXECUTION, "护士执行单"),
                ward("INPATIENT_ORAL_PREPARATION", InpatientWardPrintData.ORAL_PREPARATION, "口服药摆药单"),
                infusion("INPATIENT_INFUSION_LABEL", InpatientInfusionPrintData.LABEL, "住院输液瓶签", true),
                infusion("INPATIENT_INFUSION_CARD", InpatientInfusionPrintData.CARD, "住院输液卡", false));
    }

    private PrintDataContract identity(String type, String task, String title, boolean barcode) {
        var fields = new ArrayList<>(List.of(field("patientName", "姓名"), field("genderText", "性别"),
                field("ageText", "年龄"), field("admissionNo", "住院号"), field("allergyText", "过敏标识"),
                field("nursingLevelText", "护理级别")));
        Map<String, Object> sample = new LinkedHashMap<>(Map.of("patientName", "演示患者", "genderText", "女",
                "ageText", "46岁", "admissionNo", "ZY00000123", "allergyText", "药物过敏", "nursingLevelText", "一级护理"));
        if (barcode) {
            fields.add(PrintFieldDefinition.scalar("identityCode", "住院号条码", "身份信息", BARCODE,
                    false, true, List.of(), "仅编码当前住院号"));
            sample.put("identityCode", "ZY00000123");
        }
        return contract(type, task, title, InpatientIdentificationPrintData.SOURCE, "CANVAS", fields, sample);
    }

    private PrintDataContract ward(String type, String task, String title) {
        var rows = List.of(field("bedNo", "床号"), field("patientName", "患者"), field("admissionNo", "住院号"),
                field("itemName", "药品或项目"), field("doseText", "剂量"), field("scheduledTime", "计划时间"),
                field("signature", "签名"));
        var fields = List.of(field("wardName", "病区"), field("businessDate", "业务日期"), field("shiftText", "班次"),
                field("categoryText", "类别"), PrintFieldDefinition.list("rows", "执行任务", "任务清单", LIST,
                        false, true, List.of(), "当前病区本班的任务", rows));
        var sample = Map.<String,Object>of("wardName", "演示病区", "businessDate", "2026-12-09", "shiftText", "白班",
                "categoryText", "口服", "rows", List.of(Map.of("bedNo", "02", "patientName", "演示患者",
                        "admissionNo", "ZY00000123", "itemName", "演示药品", "doseText", "1 片",
                        "scheduledTime", "08:00", "signature", "")));
        return contract(type, task, title, InpatientWardPrintData.SOURCE, "FLOW", fields, sample);
    }

    private PrintDataContract infusion(String type, String task, String title, boolean label) {
        var fields = new ArrayList<>(List.of(field("patientName", "姓名"), field("admissionNo", "住院号"),
                field("bedNo", "床号"), field("scheduledTime", "计划时间"),
                PrintFieldDefinition.scalar("rateText", "滴速", "医嘱信息", STRING, true, false, List.of(), "医嘱已记录的滴速"),
                PrintFieldDefinition.scalar("occurrenceCode", "输液组次", "执行信息", label ? BARCODE : STRING,
                        false, true, List.of(), "仅编码当前输液组次标识")));
        var sample = new LinkedHashMap<String, Object>(Map.of("patientName", "演示患者", "admissionNo", "IP26120900001",
                "bedNo", "02", "scheduledTime", "2026-12-09 09:00", "rateText", "", "occurrenceCode", "124057000000000001"));
        if (label) {
            fields.add(field("medicationLines", "组内药品及用法"));
            sample.put("medicationLines", "演示药品甲  1 支  静脉滴注\n演示药品乙  1 支  静脉滴注");
        } else {
            var rows = List.of(field("itemName", "药品"), field("doseText", "剂量"), field("routeText", "途径"), field("supplyText", "供药状态"));
            fields.add(PrintFieldDefinition.list("medications", "组内药品", "医嘱信息", LIST,
                    false, true, List.of(), "该组次所包含的全部药品", rows));
            sample.put("medications", List.of(Map.of("itemName", "演示药品甲", "doseText", "1 支", "routeText", "静脉滴注", "supplyText", ""),
                    Map.of("itemName", "演示药品乙", "doseText", "1 支", "routeText", "静脉滴注", "supplyText", "药未到")));
        }
        return contract(type, task, title, InpatientInfusionPrintData.SOURCE, label ? "CANVAS" : "FLOW", fields, sample);
    }

    private PrintDataContract contract(String type, String task, String title, String source, String mode,
                                       List<PrintFieldDefinition> fields, Map<String, Object> sample) {
        var resource = new ClassPathResource("inpatient/printing/" + type.toLowerCase(Locale.ROOT) + ".json");
        try {
            return new PrintDataContract(type, task, "RHN.PRINT." + type + ".V1", 1, source, mode, "", fields,
                    List.of(new PrintSampleScenario("STANDARD", title, "虚构住院数据", sample)), "RHN_PRINT_" + mode + "_V2",
                    json.readObject(resource.getContentAsString(StandardCharsets.UTF_8)));
        } catch (IOException exception) {
            throw new UncheckedIOException(exception);
        }
    }

    private PrintFieldDefinition field(String path, String label) {
        return PrintFieldDefinition.scalar(path, label, "业务信息", STRING, false, true, List.of(), label);
    }
}
