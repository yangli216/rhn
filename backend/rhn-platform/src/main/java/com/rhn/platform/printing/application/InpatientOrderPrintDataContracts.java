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

import static com.rhn.platform.printing.api.PrintFieldDataType.DATETIME;
import static com.rhn.platform.printing.api.PrintFieldDataType.LIST;
import static com.rhn.platform.printing.api.PrintFieldDataType.STRING;
import static com.rhn.platform.printing.api.PrintFieldDefinition.list;
import static com.rhn.platform.printing.api.PrintFieldDefinition.scalar;

@Component
class InpatientOrderPrintDataContracts implements PrintDataContractContributor {
    static final String LONG_TERM = "INPATIENT_LONG_TERM_ORDER_SHEET";
    static final String TEMPORARY = "INPATIENT_TEMPORARY_ORDER_SHEET";
    private static final String SAMPLE_MEDICATION_ORDER =
            "演示药品注射液（预览专用） [10 mL/支]  剂量与给药频次示例  请核对完整显示";

    @Override
    public List<PrintDataContract> contracts() {
        return List.of(contract(true), contract(false));
    }

    private PrintDataContract contract(boolean longTerm) {
        String documentType = longTerm ? LONG_TERM : TEMPORARY;
        String taskCode = longTerm ? PrintTaskCodes.INPATIENT_LONG_TERM_ORDER_SHEET : PrintTaskCodes.INPATIENT_TEMPORARY_ORDER_SHEET;
        String title = longTerm ? "长期医嘱单" : "临时医嘱单";
        List<OrderColumn> columns = longTerm ? List.of(
                new OrderColumn("startedAt", "日期", DATETIME, 18, "开始"),
                new OrderColumn("startTime", "时间", STRING, 11, "开始"),
                new OrderColumn("orderText", "医嘱", STRING, 61, "开始"),
                new OrderColumn("groupMark", "组", STRING, 5, "开始"),
                new OrderColumn("orderingDoctor", "医生签名", STRING, 15, "开始"),
                new OrderColumn("verifyingNurse", "护士签名", STRING, 15, "开始"),
                new OrderColumn("stoppedAt", "日期", DATETIME, 19, "停止"),
                new OrderColumn("stopTime", "时间", STRING, 12, "停止"),
                new OrderColumn("stoppingDoctor", "医生签名", STRING, 15, "停止"),
                new OrderColumn("stopVerifyingNurse", "护士签名", STRING, 15, "停止")) : List.of(
                new OrderColumn("orderedAt", "日期", DATETIME, 18, "开立"),
                new OrderColumn("orderTime", "时间", STRING, 11, "开立"),
                new OrderColumn("orderText", "医嘱", STRING, 66, "开立"),
                new OrderColumn("orderingDoctor", "医生签名", STRING, 16, "开立"),
                new OrderColumn("executedAt", "日期", DATETIME, 18, "执行"),
                new OrderColumn("executionTime", "时间", STRING, 11, "执行"),
                new OrderColumn("executingNurse", "护士签名", STRING, 16, "执行"),
                new OrderColumn("executionResult", "执行结果及原因", STRING, 30, "执行"));
        List<PrintFieldDefinition> fields = List.of(
                headerField("organizationName", "医疗机构", false, false),
                headerField("departmentName", "科别", false, false),
                headerField("wardName", "病区", true, false),
                headerField("genderText", "性别", true, false),
                headerField("ageText", "年龄", true, false),
                headerField("bedNo", "床号", true, false),
                headerField("patientName", "患者姓名", false, true),
                headerField("admissionNo", "住院号", false, true),
                scalar("pageNumber", "页码", "版式", PrintFieldDataType.NUMBER, false, true, List.of(), "医嘱单页码"),
                list("orders", "医嘱明细", "医嘱", LIST, false, true, List.of(), "医嘱单行",
                        columns.stream().map(this::columnField).toList()));
        return new PrintDataContract(documentType, taskCode, "RHN.PRINT." + documentType + ".V1", 1,
                "InpatientOrderSheet", "CANVAS", null, fields, List.of(sample(longTerm)),
                ConfigurablePdfRenderer.CANVAS_V2_SCHEMA, starter(title, columns));
    }

    private PrintFieldDefinition headerField(String path, String label, boolean nullable, boolean required) {
        return scalar(path, label, "住院信息", STRING, nullable, required, List.of(), label);
    }

    private PrintFieldDefinition columnField(OrderColumn column) {
        boolean nullable = !List.of("orderedAt", "startedAt", "orderText", "orderingDoctor").contains(column.path());
        List<String> formatters = column.type() == DATETIME ? List.of("DATE") : List.of();
        return scalar(column.path(), column.label(), "医嘱明细", column.type(), nullable,
                !"groupMark".equals(column.path()), formatters, column.label());
    }

    private PrintSampleScenario sample(boolean longTerm) {
        List<Map<String, String>> orders = longTerm ? List.of(Map.ofEntries(
                Map.entry("startedAt", "2026-12-09T02:00:00Z"), Map.entry("startTime", "10:00"),
                Map.entry("orderText", SAMPLE_MEDICATION_ORDER),
                Map.entry("orderingDoctor", "示例医生"), Map.entry("verifyingNurse", "示例护士"),
                Map.entry("stoppedAt", "2026-12-09T05:00:00Z"), Map.entry("stopTime", "13:00"),
                Map.entry("stoppingDoctor", "示例医生"), Map.entry("stopVerifyingNurse", "示例护士"))) : List.of(
                Map.of("orderedAt", "2026-12-09T02:00:00Z", "orderTime", "10:00", "orderText", SAMPLE_MEDICATION_ORDER,
                        "orderingDoctor", "示例医生", "executedAt", "2026-12-09T02:05:00Z", "executionTime", "10:05", "executingNurse", "示例护士"),
                Map.of("orderedAt", "2026-12-09T02:10:00Z", "orderTime", "10:10", "orderText", "测量体温并记录",
                        "orderingDoctor", "示例医生", "executionResult", "未执行：患者外出检查"));
        return new PrintSampleScenario("STANDARD", "医嘱单演示", "包含长医嘱与停嘱或未执行示例", Map.of(
                "organizationName", "示例医院", "departmentName", "内科", "wardName", "内科病区", "bedNo", "12",
                "genderText", "女", "ageText", "42岁", "patientName", "演示患者", "admissionNo", "DEMO-001", "pageNumber", 1, "orders", orders));
    }

    private Map<String, Object> starter(String title, List<OrderColumn> columns) {
        List<Map<String, Object>> elements = new ArrayList<>();
        elements.add(canvasText("organization", "{{organizationName}}", 12, 12, 186, 7, 12, "CENTER"));
        elements.add(canvasText("title", title, 12, 20, 186, 9, 14, "CENTER"));
        elements.add(patientHeader("patientName", "姓名", 12, 31, "LEFT"));
        elements.add(patientHeader("genderText", "性别", 43, 22, "LEFT"));
        elements.add(patientHeader("ageText", "年龄", 65, 24, "LEFT"));
        elements.add(patientHeader("departmentName", "科别", 89, 25, "LEFT"));
        elements.add(patientHeader("wardName", "病区", 114, 31, "LEFT"));
        elements.add(patientHeader("bedNo", "床号", 145, 21, "LEFT"));
        elements.add(patientHeader("admissionNo", "住院号", 166, 32, "RIGHT"));
        int offset = 0;
        List<Map<String, Object>> bindings = new ArrayList<>();
        for (OrderColumn column : columns) {
            Map<String, Object> binding = new LinkedHashMap<>(Map.of("id", column.path(), "path", column.path(),
                    "xOffsetMm", offset, "widthMm", column.width(), "fontSize", 8, "align", "LEFT", "label", column.label(), "headerGroup", column.group()));
            if (column.type() == DATETIME) binding.put("format", "DATE");
            bindings.add(binding);
            offset += column.width();
        }
        elements.add(Map.ofEntries(Map.entry("id", "orders"), Map.entry("type", "list"), Map.entry("path", "orders"),
                Map.entry("fixedLines", true), Map.entry("textLinesPerRow", 2),
                Map.entry("xMm", 12), Map.entry("yMm", 42), Map.entry("widthMm", offset), Map.entry("heightMm", 240),
                Map.entry("rowHeightMm", 7.5), Map.entry("columns", bindings)));
        elements.add(canvasText("page", "第 {{pageNumber}} 页", 160, 282, 38, 4, 7, "RIGHT"));
        return Map.of("paper", Map.of("widthMm", 210, "heightMm", 297, "marginMm", 12), "elements", elements);
    }

    private Map<String, Object> patientHeader(String path, String label, int x, int width, String align) {
        Map<String, Object> element = new LinkedHashMap<>(canvasText(path, label + "：{{" + path + "}}", x, 30, width, 10, 9, align));
        element.put("overflow", "SHRINK");
        return element;
    }

    private Map<String, Object> canvasText(String id, String template, int x, int y, int width, int height, int font, String align) {
        return Map.of("id", id, "type", "text", "template", template, "xMm", x, "yMm", y,
                "widthMm", width, "heightMm", height, "fontSize", font, "align", align);
    }

    private record OrderColumn(String path, String label, PrintFieldDataType type, int width, String group) {}
}
