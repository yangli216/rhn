package com.rhn.ai.application;

import com.rhn.platform.printing.api.PrintAuthoringDirectory;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringCandidateStatus;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringCandidateView;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringContextView;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringMediaView;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintAuthoringSourceKind;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintPreflightArtifactCommand;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintValidationIssueView;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintValidationReportView;
import com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintValidationSeverity;
import com.rhn.platform.printing.api.PrintCapabilityCatalog;
import com.rhn.platform.printing.api.PrintDataContract;
import com.rhn.platform.printing.api.PrintFieldDataType;
import com.rhn.platform.printing.api.PrintFieldDefinition;
import com.rhn.shared.api.BusinessException;
import com.rhn.shared.json.JsonCodec;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class PrintTemplateAiServiceTest {
    private final JsonCodec jsonCodec = createJsonCodec();

    @Test
    void generates_and_auto_repairs_when_first_preflight_is_invalid() {
        PrintAuthoringDirectory authoring = mock(PrintAuthoringDirectory.class);
        PrintTemplateAiModelGateway gateway = mock(PrintTemplateAiModelGateway.class);
        PrintTemplateAiService service = new PrintTemplateAiService(authoring, gateway, jsonCodec);

        when(gateway.capabilities()).thenReturn(new PrintTemplateAiModelGateway.ModelCapabilities(true, false, "qwen-plus", "ok"));
        when(authoring.context(10L, null)).thenReturn(sampleContext(null, null, null));

        String badOut = jsonCodec.write(Map.of("templateName", "处方V2", "layoutSchema", "RHN_PRINT_FLOW_V2",
                "layout", Map.of("blocks", List.of(Map.of("id", "b1", "type", "text", "text", "missing")))));
        String goodOut = jsonCodec.write(Map.of("templateName", "处方V2", "layoutSchema", "RHN_PRINT_FLOW_V2",
                "layout", Map.of("blocks", List.of(Map.of("id", "b1", "type", "text", "template", "{{prescriptionNo}}")))));

        when(gateway.completeJson(anyString(), anyString(), anyString())).thenReturn(badOut, goodOut);

        PrintAuthoringCandidateView invalidCand = candidate(1L, PrintAuthoringCandidateStatus.INVALID,
                List.of(new PrintValidationIssueView(PrintValidationSeverity.ERROR, "PRINT_LAYOUT_REQUIRED_FIELD_MISSING", "", "$", "缺少处方号")));
        PrintAuthoringCandidateView validCand = candidate(2L, PrintAuthoringCandidateStatus.VALIDATED, List.of());
        when(authoring.preflightArtifact(any())).thenReturn(invalidCand, validCand);

        var result = service.generate(new PrintTemplateAiService.PrintAiGenerateCommand(10L, 20L, null, "生成A5处方", null));
        assertTrue(result.selfRepaired());
        assertEquals(PrintAuthoringCandidateStatus.VALIDATED, result.candidate().candidateStatus());
        verify(gateway, times(2)).completeJson(anyString(), anyString(), anyString());
    }

    @Test
    void patches_element_by_id_and_rejects_stale_baseline_conflict() {
        PrintAuthoringDirectory authoring = mock(PrintAuthoringDirectory.class);
        PrintTemplateAiModelGateway gateway = mock(PrintTemplateAiModelGateway.class);
        PrintTemplateAiService service = new PrintTemplateAiService(authoring, gateway, jsonCodec);

        when(gateway.capabilities()).thenReturn(new PrintTemplateAiModelGateway.ModelCapabilities(true, false, "qwen-plus", "ok"));
        when(authoring.context(10L, 100L)).thenReturn(sampleContext(100L, 3L, "HASH_NEW"));

        BusinessException conflict = assertThrows(BusinessException.class, () -> service.patch(
                new PrintTemplateAiService.PrintAiPatchCommand(10L, 100L, 20L, 2L, "HASH_OLD", "el_1", "改大字号", null, null)));
        assertEquals("PRINT_BASELINE_CONFLICT", conflict.code());

        when(gateway.completeJson(anyString(), anyString(), anyString())).thenReturn(jsonCodec.write(Map.of(
                "summary", "放大标题字号",
                "operations", List.of(Map.of("op", "UPDATE", "targetId", "el_1", "payload", Map.of("fontSize", 14)))
        )));
        when(authoring.preflightArtifact(any())).thenReturn(candidate(3L, PrintAuthoringCandidateStatus.VALIDATED, List.of()));

        var res = service.patch(new PrintTemplateAiService.PrintAiPatchCommand(
                10L, 100L, 20L, 3L, "HASH_NEW", "el_1", "放大标题字号", null, null));
        assertEquals(1, res.diffs().size());
        assertEquals("el_1", res.diffs().getFirst().elementId());
        assertEquals(PrintTemplateAiService.PrintAiDiffKind.UPDATE, res.diffs().getFirst().kind());
    }

    @Test
    void patch_normalizes_table_header_flags_and_strips_unsupported_top_keys_from_live_json() {
        PrintAuthoringDirectory authoring = mock(PrintAuthoringDirectory.class);
        PrintTemplateAiModelGateway gateway = mock(PrintTemplateAiModelGateway.class);
        PrintTemplateAiService service = new PrintTemplateAiService(authoring, gateway, jsonCodec);

        when(gateway.capabilities()).thenReturn(new PrintTemplateAiModelGateway.ModelCapabilities(true, false, "qwen-plus", "ok"));
        when(authoring.context(10L, 100L)).thenReturn(sampleContext(100L, 3L, "HASH_NEW"));

        when(gateway.completeJson(anyString(), anyString(), anyString())).thenReturn(jsonCodec.write(Map.of(
                "summary", "隐藏表头和列头",
                "operations", List.of(Map.of(
                        "op", "UPDATE",
                        "targetId", "tbl_2",
                        "payload", Map.of("showHeader", false, "showColumnHeader", false, "repeatHeader", false))))));

        org.mockito.ArgumentCaptor<com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintPreflightArtifactCommand> captor =
                org.mockito.ArgumentCaptor.forClass(com.rhn.platform.printing.api.PrintAuthoringDirectory.PrintPreflightArtifactCommand.class);
        when(authoring.preflightArtifact(captor.capture()))
                .thenReturn(candidate(3L, PrintAuthoringCandidateStatus.VALIDATED, List.of()));

        String dirtyLiveJson = jsonCodec.write(Map.of(
                "schemaVersion", "2.0",
                "elements", List.of(Map.of("id", "stale")),
                "blocks", List.of(Map.of("id", "tbl_2", "type", "table", "title", "药品明细"))));

        var res = service.patch(new PrintTemplateAiService.PrintAiPatchCommand(
                10L, 100L, 20L, 3L, "HASH_NEW", "tbl_2", "隐藏表头和列头", null, null, dirtyLiveJson));

        var artifact = jsonCodec.readObject(captor.getValue().artifactJson());
        @SuppressWarnings("unchecked")
        Map<String, Object> layout = (Map<String, Object>) artifact.get("layout");
        assertEquals(false, layout.containsKey("schemaVersion"));
        assertEquals(false, layout.containsKey("elements"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> blocks = (List<Map<String, Object>>) layout.get("blocks");
        Map<String, Object> table = blocks.getFirst();
        assertEquals(false, table.containsKey("showColumnHeader"));
        assertEquals(Boolean.FALSE, table.get("showTitle"));
        assertEquals(Boolean.FALSE, table.get("showHeader"));
        assertEquals(Boolean.FALSE, table.get("repeatHeader"));
        assertEquals(false, res.diffs().getFirst().summary().contains("showColumnHeader"));
    }

    @Test
    void image_generation_forwards_unresolved_mappings_as_blocking_notes() {
        PrintAuthoringDirectory authoring = mock(PrintAuthoringDirectory.class);
        PrintTemplateAiModelGateway gateway = mock(PrintTemplateAiModelGateway.class);
        PrintTemplateAiService service = new PrintTemplateAiService(authoring, gateway, jsonCodec);

        when(gateway.capabilities()).thenReturn(new PrintTemplateAiModelGateway.ModelCapabilities(true, true, "qwen-vl", "ok"));
        when(authoring.context(10L, null)).thenReturn(sampleContext(null, null, null));
        when(gateway.completeVisionJson(anyString(), anyString(), anyString(), anyString(), anyString()))
                .thenReturn(jsonCodec.write(Map.of(
                        "templateName", "识图处方",
                        "layoutSchema", "RHN_PRINT_FLOW_V2",
                        "layout", Map.of(
                                "page", Map.of("marginTopMm", 15),
                                "blocks", List.of(Map.of("id", "b1", "type", "text", "text", "title"))
                        ),
                        "unresolvedMappings", List.of(Map.of("detectedLabel", "医保特殊病种章", "suggestedPath", "", "reason", "当前业务契约未提供"))
                )));
        when(authoring.preflightArtifact(any())).thenAnswer(inv -> {
            PrintPreflightArtifactCommand cmd = inv.getArgument(0);
            assertFalse(cmd.blockingNotes().isEmpty());
            assertFalse(cmd.artifactJson().contains("\"page\":"));
            assertTrue(cmd.artifactJson().contains("\"paper\":"));
            return candidate(9L, PrintAuthoringCandidateStatus.VALIDATED, List.of(
                    new PrintValidationIssueView(PrintValidationSeverity.WARNING, "PRINT_AI_IMAGE_UNRESOLVED_MAPPING", "", "$", cmd.blockingNotes().getFirst())));
        });

        var result = service.generateFromImage(new PrintTemplateAiService.PrintAiImageCommand(
                10L, 20L, null, "image/png", "AQID", "按图生成", null));
        assertEquals(1, result.unresolvedMappings().size());
        assertEquals(PrintAuthoringCandidateStatus.VALIDATED, result.candidate().candidateStatus());
        assertFalse(result.selfRepaired());
    }

    @Test
    void generateFromImage_auto_repairs_when_first_preflight_has_blocking_error() {
        PrintAuthoringDirectory authoring = mock(PrintAuthoringDirectory.class);
        PrintTemplateAiModelGateway gateway = mock(PrintTemplateAiModelGateway.class);
        PrintTemplateAiService service = new PrintTemplateAiService(authoring, gateway, jsonCodec);

        when(gateway.capabilities()).thenReturn(new PrintTemplateAiModelGateway.ModelCapabilities(true, true, "deepseek-4.1", "ok"));
        when(authoring.context(10L, null)).thenReturn(sampleContext(null, null, null));
        when(gateway.completeVisionJson(anyString(), anyString(), anyString(), anyString(), anyString()))
                .thenReturn(jsonCodec.write(Map.of(
                        "templateName", "精神科门诊病历",
                        "layoutSchema", "RHN_PRINT_FLOW_V2",
                        "layout", Map.of("blocks", List.of(Map.of("id", "b1", "type", "text", "text", "缺必显字段"))),
                        "unresolvedMappings", List.of(Map.of("detectedLabel", "身高", "suggestedPath", "", "reason", "当前业务契约未提供身高字段"))
                )));
        when(gateway.completeJson(anyString(), anyString(), anyString()))
                .thenReturn(jsonCodec.write(Map.of(
                        "templateName", "精神科门诊病历",
                        "layoutSchema", "RHN_PRINT_FLOW_V2",
                        "layout", Map.of("blocks", List.of(Map.of("id", "b1", "type", "text", "template", "{{prescriptionNo}}")))
                )));

        PrintAuthoringCandidateView invalidCand = candidate(11L, PrintAuthoringCandidateStatus.INVALID, List.of(
                new PrintValidationIssueView(PrintValidationSeverity.ERROR, "PRINT_LAYOUT_REQUIRED_FIELD_MISSING", "", "$", "缺少必显字段"),
                new PrintValidationIssueView(PrintValidationSeverity.WARNING, "PRINT_AI_IMAGE_UNRESOLVED_MAPPING", "", "$", "参考图区域“身高”无法确定字段映射")
        ));
        PrintAuthoringCandidateView repairedCand = candidate(12L, PrintAuthoringCandidateStatus.VALIDATED, List.of(
                new PrintValidationIssueView(PrintValidationSeverity.WARNING, "PRINT_AI_IMAGE_UNRESOLVED_MAPPING", "", "$", "参考图区域“身高”无法确定字段映射")
        ));
        when(authoring.preflightArtifact(any())).thenReturn(invalidCand, repairedCand);

        var result = service.generateFromImage(new PrintTemplateAiService.PrintAiImageCommand(
                10L, 20L, null, "image/png", "AQID", "参考样张实现", null));
        assertTrue(result.selfRepaired());
        assertEquals(PrintAuthoringCandidateStatus.VALIDATED, result.candidate().candidateStatus());
        verify(gateway, times(1)).completeJson(anyString(), anyString(), anyString());
    }

    @Test
    void generateFromImage_recovers_false_unresolved_mappings_that_exist_in_contract() {
        PrintAuthoringDirectory authoring = mock(PrintAuthoringDirectory.class);
        PrintTemplateAiModelGateway gateway = mock(PrintTemplateAiModelGateway.class);
        PrintTemplateAiService service = new PrintTemplateAiService(authoring, gateway, jsonCodec);

        List<PrintFieldDefinition> noteFields = List.of(
                PrintFieldDefinition.scalar("content.specialistExam", "专科检查", "病历正文", PrintFieldDataType.STRING, true, false, List.of("EMPTY_BLANK"), "专科检查"),
                PrintFieldDefinition.scalar("content.vitalSigns.pulseRate", "脉搏(次/分)", "生命体征", PrintFieldDataType.NUMBER, true, false, List.of("EMPTY_DASH"), "脉搏"),
                PrintFieldDefinition.scalar("content.vitalSigns.systolic", "收缩压(mmHg)", "生命体征", PrintFieldDataType.NUMBER, true, false, List.of("EMPTY_DASH"), "收缩压"),
                PrintFieldDefinition.scalar("content.vitalSigns.diastolic", "舒张压(mmHg)", "生命体征", PrintFieldDataType.NUMBER, true, false, List.of("EMPTY_DASH"), "舒张压"),
                PrintFieldDefinition.scalar("content.vitalSigns.heightCm", "身高(cm)", "生命体征", PrintFieldDataType.NUMBER, true, false, List.of("EMPTY_DASH"), "身高"),
                PrintFieldDefinition.scalar("content.vitalSigns.weightKg", "体重(kg)", "生命体征", PrintFieldDataType.NUMBER, true, false, List.of("EMPTY_DASH"), "体重"),
                PrintFieldDefinition.scalar("content.vitalSigns.bmi", "BMI(kg/m²)", "生命体征", PrintFieldDataType.NUMBER, true, false, List.of("EMPTY_DASH"), "BMI"),
                PrintFieldDefinition.scalar("orders.treatmentSummary", "处置治疗汇总", "诊疗与处置", PrintFieldDataType.STRING, true, false, List.of("EMPTY_BLANK"), "处置汇总")
        );
        PrintAuthoringContextView noteCtx = new PrintAuthoringContextView(
                10L, "门诊病历",
                new PrintDataContract("OUTPATIENT_NOTE", "OP.MEDICAL_RECORD.PRINT",
                        "RHN.PRINT.OUTPATIENT_NOTE.V1", 1, "ClinicalDocument", "FLOW", "CHASH-NOTE",
                        noteFields, List.of(), "RHN_PRINT_FLOW_V2",
                        Map.of("paper", Map.of("widthMm", 210, "heightMm", 148),
                                "blocks", List.of(Map.of("id", "sec_pe", "type", "section", "path", "content.physicalExam")))),
                new PrintCapabilityCatalog("2026.12.V2", List.of("RHN_PRINT_FLOW_V2"), List.of("text", "section", "fieldGrid"), List.of(), List.of(), List.of(), List.of(), Map.of()),
                List.of(new PrintAuthoringMediaView(20L, "A5_LANDSCAPE", "A5 横向", "SHEET",
                        BigDecimal.valueOf(210), BigDecimal.valueOf(148), "LANDSCAPE",
                        BigDecimal.TEN, BigDecimal.TEN, BigDecimal.TEN, BigDecimal.TEN, 300)),
                null, null, null, "RHN_PRINT_FLOW_V2",
                Map.of("paper", Map.of("widthMm", 210, "heightMm", 148), "blocks", List.of())
        );

        when(gateway.capabilities()).thenReturn(new PrintTemplateAiModelGateway.ModelCapabilities(true, true, "deepseek-4.1", "ok"));
        when(authoring.context(10L, null)).thenReturn(noteCtx);

        org.mockito.ArgumentCaptor<String> visionUserCaptor = org.mockito.ArgumentCaptor.forClass(String.class);
        when(gateway.completeVisionJson(anyString(), visionUserCaptor.capture(), anyString(), anyString(), anyString()))
                .thenReturn(jsonCodec.write(Map.of(
                        "templateName", "复刻门诊病历",
                        "layoutSchema", "RHN_PRINT_FLOW_V2",
                        "layout", Map.of("blocks", List.of(Map.of("id", "sec_pe", "type", "section", "path", "content.physicalExam"))),
                        "unresolvedMappings", List.of(
                                Map.of("detectedLabel", "脉搏", "suggestedPath", "", "reason", "当前业务契约未提供该字段"),
                                Map.of("detectedLabel", "血压", "suggestedPath", "", "reason", "当前业务契约未提供该字段"),
                                Map.of("detectedLabel", "身高", "suggestedPath", "", "reason", "当前业务契约未提供该字段"),
                                Map.of("detectedLabel", "体重", "suggestedPath", "", "reason", "当前业务契约未提供该字段"),
                                Map.of("detectedLabel", "BMI", "suggestedPath", "", "reason", "当前业务契约未提供该字段"),
                                Map.of("detectedLabel", "专科检查", "suggestedPath", "", "reason", "当前业务契约未提供该字段"),
                                Map.of("detectedLabel", "处置治疗", "suggestedPath", "", "reason", "未命中处置明细"),
                                Map.of("detectedLabel", "医保特殊病种章", "suggestedPath", "", "reason", "当前业务契约未提供该字段")
                        )
                )));

        org.mockito.ArgumentCaptor<String> repairUserCaptor = org.mockito.ArgumentCaptor.forClass(String.class);
        when(gateway.completeJson(anyString(), repairUserCaptor.capture(), anyString()))
                .thenReturn(jsonCodec.write(Map.of(
                        "templateName", "复刻门诊病历",
                        "layoutSchema", "RHN_PRINT_FLOW_V2",
                        "layout", Map.of("blocks", List.of(Map.of("id", "sec_spec", "type", "section", "path", "content.specialistExam")))
                )));

        when(authoring.preflightArtifact(any())).thenAnswer(inv -> {
            PrintPreflightArtifactCommand cmd = inv.getArgument(0);
            assertEquals(1, cmd.blockingNotes().size());
            assertTrue(cmd.blockingNotes().getFirst().contains("医保特殊病种章"));
            return candidate(21L, PrintAuthoringCandidateStatus.VALIDATED, List.of(
                    new PrintValidationIssueView(PrintValidationSeverity.WARNING, "PRINT_AI_IMAGE_UNRESOLVED_MAPPING", "", "$", cmd.blockingNotes().getFirst())));
        });

        var result = service.generateFromImage(new PrintTemplateAiService.PrintAiImageCommand(
                10L, 20L, null, "image/png", "AQID", "印章不用复刻，其他尽量按截图", null));

        assertFalse(visionUserCaptor.getValue().contains("\"nullable\":"));
        String repairPayload = repairUserCaptor.getValue();
        assertTrue(repairPayload.contains("content.specialistExam"));
        assertTrue(repairPayload.contains("content.vitalSigns.pulseRate"));
        assertTrue(repairPayload.contains("{{content.vitalSigns.systolic}}/{{content.vitalSigns.diastolic}} mmHg"));
        assertTrue(repairPayload.contains("content.vitalSigns.heightCm"));
        assertTrue(repairPayload.contains("content.vitalSigns.weightKg"));
        assertTrue(repairPayload.contains("content.vitalSigns.bmi"));
        assertTrue(repairPayload.contains("orders.treatmentSummary"));

        assertTrue(result.selfRepaired());
        assertEquals(1, result.unresolvedMappings().size());
        assertEquals("医保特殊病种章", result.unresolvedMappings().getFirst().detectedLabel());
        verify(gateway, times(1)).completeJson(anyString(), anyString(), anyString());
    }

    private PrintAuthoringContextView sampleContext(Long draftId, Long rev, String hash) {
        return new PrintAuthoringContextView(
                10L, "门诊处方",
                new PrintDataContract("OUTPATIENT_PRESCRIPTION", "OP.PRESCRIPTION.WESTERN.PRINT",
                        "RHN.PRINT.OUTPATIENT_PRESCRIPTION.V1", 1, "Prescription", "FLOW", "CHASH",
                        List.of(), List.of(), "RHN_PRINT_FLOW_V2",
                        Map.of("paper", Map.of("widthMm", 210, "heightMm", 148),
                                "blocks", List.of(Map.of("id", "el_1", "type", "text", "text", "门诊处方", "fontSize", 10)))),
                new PrintCapabilityCatalog("2026.12.V2", List.of("RHN_PRINT_FLOW_V2"), List.of("text"), List.of(), List.of(), List.of(), List.of(), Map.of()),
                List.of(new PrintAuthoringMediaView(20L, "A5_LANDSCAPE", "A5 横向", "SHEET",
                        BigDecimal.valueOf(210), BigDecimal.valueOf(148), "LANDSCAPE",
                        BigDecimal.TEN, BigDecimal.TEN, BigDecimal.TEN, BigDecimal.TEN, 300)),
                draftId, rev, hash, "RHN_PRINT_FLOW_V2",
                Map.of("paper", Map.of("widthMm", 210, "heightMm", 148),
                        "blocks", List.of(Map.of("id", "el_1", "type", "text", "text", "门诊处方", "fontSize", 10)))
        );
    }

    private PrintAuthoringCandidateView candidate(Long id, PrintAuthoringCandidateStatus status, List<PrintValidationIssueView> issues) {
        return new PrintAuthoringCandidateView(
                id, 0, 10L, 20L, null, null, "OP.PRESCRIPTION.WESTERN.PRINT", "OUTPATIENT_PRESCRIPTION",
                PrintAuthoringSourceKind.BUILTIN_AI_TEXT, "qwen", "RHN_PRINT_ARTIFACT_V1", "ARTF-1", "CHASH", "CFGHASH",
                null, null, "PAIR-1", "RHN-PRINT-GEN-V1", "AI模板", null, "RHN_PRINT_FLOW_V2", "{}",
                new PrintValidationReportView(status == PrintAuthoringCandidateStatus.VALIDATED, 1, "{}", "CFGHASH", issues),
                status, Instant.now(), Instant.now()
        );
    }

    private static JsonCodec createJsonCodec() {
        var mapper = JsonMapper.builder().build();
        return new JsonCodec() {
            @Override public String write(Object value) { return mapper.writeValueAsString(value); }
            @Override public JsonNode readTree(String value) { return mapper.readTree(value); }
            @Override public <T> T read(String value, Class<T> type) { return mapper.readValue(value, type); }
            @Override @SuppressWarnings("unchecked")
            public Map<String, Object> readObject(String value) { return mapper.readValue(value, LinkedHashMap.class); }
        };
    }
}
