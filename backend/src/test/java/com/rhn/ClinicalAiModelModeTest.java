package com.rhn;

import com.rhn.ai.api.ClinicalAssistantContracts.AnatomyFinding;
import com.rhn.ai.api.ClinicalAssistantContracts.DiagnosisCandidate;
import com.rhn.ai.api.ClinicalAssistantContracts.RecordDraft;
import com.rhn.ai.api.ClinicalAssistantContracts.RecommendedPlan;
import com.rhn.ai.api.ClinicalAssistantContracts.SafetyAlert;
import com.rhn.ai.api.ClinicalAssistantContracts.SuggestionContent;
import com.rhn.ai.api.ClinicalAssistantContracts.TreatmentRecommendation;
import com.rhn.ai.application.ClinicalAiModelGateway;
import com.rhn.ai.application.ClinicalAiModelException;
import com.rhn.ai.application.ClinicalTreatmentRecommendationService;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Tag("outpatient-main-flow")
@TestPropertySource(properties = {
        "rhn.ai.mode=MODEL",
        "rhn.ai.provider=test-model-provider",
        "rhn.ai.model=test-clinical-model",
        "rhn.ai.endpoint=http://127.0.0.1:9/v1/chat/completions"
})
class ClinicalAiModelModeTest extends RhnIntegrationTestSupport {
    @MockitoBean ClinicalAiModelGateway modelGateway;
    @MockitoSpyBean ClinicalTreatmentRecommendationService treatmentService;

    @Test
    void checksApplicabilityEvenWhenAnExistingWholePlanMatchesExactly() throws Exception {
        String encounterId = createStartedEncounter();
        String name = "整体方案" + java.util.UUID.randomUUID().toString().substring(0, 8);
        mockMvc.perform(post("/api/outpatient/plan-templates").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"scopeType":"DEPARTMENT","name":"%s","diagnoses":[{"code":"I10","display":"原发性高血压","type":"PRIMARY"}],"medications":[],"services":[]}
                                """.formatted(name)))
                .andExpect(status().isCreated());
        org.mockito.Mockito.clearInvocations(modelGateway);
        when(modelGateway.analyze(any(), any())).thenAnswer(invocation -> {
            ClinicalAiModelGateway.ModelRequest request = invocation.getArgument(0);
            org.junit.jupiter.api.Assertions.assertEquals("PLAN_MATCH", request.generationStage());
            var candidate = request.availablePlans().stream().filter(plan -> name.equals(plan.name())).findFirst().orElseThrow();
            return new SuggestionContent(null, null, List.of(), List.of(), List.of(), List.of(),
                    List.of(new RecommendedPlan(candidate.id(), "不能采用的模型名称", null, "与本次病情及方案适用条件相符")), null);
        });
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/plan-recommendations", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"PLAN-FIRST","question":"%s","draft":{"diagnoses":[]}}
                                """.formatted(name)))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].name").value(name));
        org.mockito.Mockito.verify(modelGateway).analyze(any(), any());
        // Same lexical match may be rejected by the applicability comparison; do not fall back to the exact match.
        org.mockito.Mockito.doReturn(new SuggestionContent(null, null, List.of(),
                List.of(), List.of(), List.of(), List.of(), null)).when(modelGateway).analyze(any(), any());
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/plan-recommendations", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"PLAN-REJECTED","question":"%s","draft":{"diagnoses":[]}}
                                """.formatted(name)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mockMvc.perform(get("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void planPreviewMatchesDeterministicallyWithoutAnyModelCall() throws Exception {
        String encounterId = createStartedEncounter();
        String name = "预览模板" + UUID.randomUUID().toString().substring(0, 8);
        mockMvc.perform(post("/api/outpatient/plan-templates").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"scopeType":"DEPARTMENT","name":"%s","diagnoses":[{"code":"I10","display":"原发性高血压","type":"PRIMARY"}],"medications":[],"services":[]}
                                """.formatted(name))).andExpect(status().isCreated());
        org.mockito.Mockito.clearInvocations(modelGateway);
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/plan-recommendations", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"PLAN-PREVIEW","intent":"PLAN_PREVIEW","question":"%s","draft":{"diagnoses":[]}}
                                """.formatted(name)))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].name").value(name));
        org.mockito.Mockito.verifyNoInteractions(modelGateway);
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"PLAN-PREVIEW","intent":"PLAN_PREVIEW","draft":{"diagnoses":[]}}
                                """)).andExpect(status().isBadRequest());
    }

    @Test
    void expandsRecallWithoutPromotingExpansionTermsToPatientFacts() throws Exception {
        String encounterId = createStartedEncounter();
        String name = "已核对模板" + UUID.randomUUID().toString().substring(0, 8);
        mockMvc.perform(post("/api/outpatient/plan-templates").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"scopeType":"PERSONAL","name":"%s","diagnoses":[{"code":"I10","display":"原发性高血压","type":"PRIMARY"}],"medications":[],"services":[]}
                                """.formatted(name))).andExpect(status().isCreated());
        when(modelGateway.expandPlanQuery(any(), any())).thenReturn(new ClinicalAiModelGateway.PlanSearchTerms(List.of("原发性高血压")));
        when(modelGateway.analyze(any(), any())).thenAnswer(invocation -> {
            ClinicalAiModelGateway.ModelRequest request = invocation.getArgument(0);
            org.junit.jupiter.api.Assertions.assertTrue(request.availablePlans().stream().anyMatch(plan -> name.equals(plan.name())));
            org.junit.jupiter.api.Assertions.assertEquals("头晕复诊", request.voiceTranscript());
            org.junit.jupiter.api.Assertions.assertTrue(request.draft().diagnoses().isEmpty());
            return new SuggestionContent(null, null, List.of(), List.of(), List.of(), List.of(), List.of(), null);
        });
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/plan-recommendations", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"QUERY-EXPANSION","voiceTranscript":"头晕复诊","draft":{"diagnoses":[]}}
                                """)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        verify(modelGateway).expandPlanQuery(argThat(text -> text.contains("头晕复诊") && !text.contains("高血压")), any());
        verify(modelGateway).analyze(any(), any());
    }

    @Test
    void usageAndListOrderingDoNotInvalidateAnOtherwiseUnchangedSuggestion() throws Exception {
        String encounterId = createStartedEncounter();
        String firstId = null;
        for (int i = 0; i < 2; i++) {
            var value = json(mockMvc.perform(post("/api/outpatient/plan-templates").with(rhnWorkContext())
                    .contentType(MediaType.APPLICATION_JSON).content("""
                        {"scopeType":"PERSONAL","name":"使用排序%s","diagnoses":[{"code":"I10","display":"原发性高血压","type":"PRIMARY"}],"medications":[],"services":[]}
                        """.formatted(UUID.randomUUID()))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
            if (i == 0) firstId = value.get("id").asString();
        }
        when(modelGateway.analyze(any(), any())).thenReturn(new SuggestionContent("合成建议", new RecordDraft("复诊", null, null, null, null),
                List.of(), List.of(), List.of(), List.of(), List.of(), null));
        var suggestion = json(mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"clientContextFingerprint\":\"USAGE-ORDER\",\"draft\":{\"diagnoses\":[]}}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        mockMvc.perform(post("/api/outpatient/plan-templates/{id}/use", firstId).with(rhnWorkContext())).andExpect(status().isOk());
        mockMvc.perform(post("/api/ai/clinical-assistant/suggestions/{id}/events", suggestion.get("id").asString())
                .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                        {"commandCode":"USE-WITHOUT-CLINICAL-CHANGE","eventType":"ADOPTED","sectionCode":"RECORD","contextHash":"%s"}
                        """.formatted(suggestion.get("contextHash").asString()))).andExpect(status().isNoContent());
    }

    @Test
    void streamsPreviewThenCommittedSuggestionAndRollsBackOnProviderFailure() throws Exception {
        String encounterId = createStartedEncounter();
        when(modelGateway.analyzeStreaming(any(), any(), any())).thenAnswer(invocation -> {
            java.util.function.Consumer<String> delta = invocation.getArgument(2);
            delta.accept("{\"summary\":\"合成预览");
            return new SuggestionContent("合成摘要", new RecordDraft("测试主诉", null, null, null, null),
                    List.of(), List.of(), List.of(), List.of(), List.of(), "待核对");
        });
        String input = "{\"clientContextFingerprint\":\"STREAM-CONTEXT\",\"draft\":{\"diagnoses\":[]}}";
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions/stream", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(input))
                .andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content().string(
                        org.hamcrest.Matchers.containsString("event: delta")))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content().string(
                        org.hamcrest.Matchers.containsString("event: complete")));
        org.mockito.Mockito.doAnswer(invocation -> {
            java.util.function.Consumer<String> delta = invocation.getArgument(2);
            delta.accept("{\"summary\":\"未完成");
            throw new ClinicalAiModelException(ClinicalAiModelException.Reason.TIMEOUT, null, "provider secret", null);
        }).when(modelGateway).analyzeStreaming(any(), any(), any());
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions/stream", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(input))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content().string(
                        org.hamcrest.Matchers.containsString("event: error")))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content().string(
                        org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("event: complete"))))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content().string(
                        org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("provider secret"))));
        mockMvc.perform(get("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1));
    }

    @Test
    void publishesValidatedDiagnosesBeforeTreatmentWorkAndPublishesOrdersBeforeCompletion() throws Exception {
        String encounterId = createStartedEncounter();
        var matched = new TreatmentRecommendation("LABORATORY", 101L, null, "LAB001", "血常规", null, "按病情评估");
        when(modelGateway.analyzeStreaming(any(), any(), any())).thenReturn(new SuggestionContent("合成摘要",
                new RecordDraft("测试主诉", null, null, null, null),
                List.of(new DiagnosisCandidate("I10", "模型改名", "PRIMARY", 0.8, "需核对"),
                        new DiagnosisCandidate("INVALID", "不存在的诊断", "SECONDARY", 0.5, "应过滤")),
                List.of(), List.of(), List.of(), List.of(), "待核对", List.of(matched)));
        org.mockito.Mockito.doAnswer(invocation -> {
            var attributes = (org.springframework.web.context.request.ServletRequestAttributes)
                    org.springframework.web.context.request.RequestContextHolder.currentRequestAttributes();
            jakarta.servlet.ServletResponse currentResponse = attributes.getResponse();
            while (currentResponse instanceof jakarta.servlet.ServletResponseWrapper wrapper) currentResponse = wrapper.getResponse();
            var response = (org.springframework.mock.web.MockHttpServletResponse) currentResponse;
            String preview = response.getContentAsString();
            org.junit.jupiter.api.Assertions.assertTrue(preview.contains("\"phase\":\"DIAGNOSES\""));
            org.junit.jupiter.api.Assertions.assertTrue(preview.contains("原发性高血压"));
            org.junit.jupiter.api.Assertions.assertFalse(preview.contains("模型改名"));
            org.junit.jupiter.api.Assertions.assertFalse(preview.contains("不存在的诊断"));
            org.junit.jupiter.api.Assertions.assertFalse(preview.contains("event: complete"));
            org.junit.jupiter.api.Assertions.assertFalse(preview.contains("\"id\""));
            return new ClinicalTreatmentRecommendationService.Result(List.of(matched), List.of());
        }).when(treatmentService).recommend(any(), any(), any());
        String stream = mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions/stream", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"clientContextFingerprint\":\"STAGE-CONTEXT\",\"draft\":{\"diagnoses\":[]}}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        int diagnosisAt = stream.indexOf("\"phase\":\"DIAGNOSES\"");
        int treatmentAt = stream.indexOf("\"phase\":\"TREATMENTS\"");
        int completeAt = stream.indexOf("event: complete");
        org.junit.jupiter.api.Assertions.assertTrue(diagnosisAt >= 0 && treatmentAt > diagnosisAt && completeAt > treatmentAt);
        org.junit.jupiter.api.Assertions.assertTrue(stream.substring(treatmentAt, completeAt).contains("血常规"));
        mockMvc.perform(get("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1));
    }

    @Test
    void recordExpansionReturnsOnlyRecordSectionsAndKeepsAiRecommendationMarks() throws Exception {
        String encounterId = createStartedEncounter();
        String exam = "体温38.2℃。咽部无充血，双肺呼吸音清，未闻及干湿啰音。";
        var recommended = new com.rhn.outpatient.api.RecordAnnotation("physicalExam", "咽部无充血，双肺呼吸音清，未闻及干湿啰音",
                null, "AI", "IMPORTANT", "exam.respiratory.negative", null, null, null, null);
        when(modelGateway.analyzeStreaming(any(), any(), any())).thenAnswer(invocation -> {
            ClinicalAiModelGateway.ModelRequest request = invocation.getArgument(0);
            org.junit.jupiter.api.Assertions.assertEquals("RECORD_EXPANSION", request.generationStage());
            org.junit.jupiter.api.Assertions.assertEquals("RHN-RECORD-EXPANSION-V2", request.promptVersion());
            org.junit.jupiter.api.Assertions.assertTrue(request.availablePlans().isEmpty());
            return new SuggestionContent("已扩写",
                    new RecordDraft("发热、咳嗽3天", "患者3天前无明显诱因出现发热、咳嗽。", "否认慢性病史。", exam, "不应保留的计划",
                            null, null, null, null, null, null, null, null, "否认药物及食物过敏史", "不应保留的用药史",
                            null, "多饮水，注意休息。", "3天后复诊，症状加重及时就诊。", List.of(recommended)),
                    List.of(new DiagnosisCandidate("J06.900", "急性上呼吸道感染", "PRIMARY", 0.8, "不应保留")),
                    List.of(), List.of("是否有咳痰及痰色"), List.of(),
                    List.of(new RecommendedPlan(1L, "不应保留", null, null)), "待核对",
                    List.of(new TreatmentRecommendation("LABORATORY", null, null, null, "血常规", null, "不应保留")));
        });
        String stream = mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions/stream", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"EXPAND-CONTEXT","intent":"RECORD_EXPANSION",
                                 "draft":{"chiefComplaint":"发热咳嗽3天","temperature":38.2,"diagnoses":[]}}
                                """))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        org.junit.jupiter.api.Assertions.assertFalse(stream.contains("event: stage"));
        JsonNode complete = json(stream.substring(stream.indexOf("data:", stream.indexOf("event: complete")) + 5).trim());
        org.junit.jupiter.api.Assertions.assertEquals("RHN-RECORD-EXPANSION-V2", complete.get("promptVersion").asString());
        org.junit.jupiter.api.Assertions.assertEquals("发热、咳嗽3天", complete.at("/recordDraft/chiefComplaint").asString());
        org.junit.jupiter.api.Assertions.assertEquals(exam, complete.at("/recordDraft/physicalExam").asString());
        org.junit.jupiter.api.Assertions.assertEquals("否认药物及食物过敏史", complete.at("/recordDraft/allergyHistory").asString());
        org.junit.jupiter.api.Assertions.assertEquals(38.2, complete.at("/recordDraft/temperature").asDouble());
        org.junit.jupiter.api.Assertions.assertEquals("多饮水，注意休息。", complete.at("/recordDraft/healthEducation").asString());
        org.junit.jupiter.api.Assertions.assertEquals("3天后复诊，症状加重及时就诊。", complete.at("/recordDraft/followUp").asString());
        for (String field : List.of("treatmentPlan", "medicationHistory")) {
            org.junit.jupiter.api.Assertions.assertTrue(complete.at("/recordDraft/" + field).isNull()
                    || complete.at("/recordDraft/" + field).isMissingNode(), field);
        }
        org.junit.jupiter.api.Assertions.assertEquals(0, complete.get("diagnosisCandidates").size());
        org.junit.jupiter.api.Assertions.assertEquals(0, complete.get("recommendedPlans").size());
        org.junit.jupiter.api.Assertions.assertEquals(0, complete.get("treatmentRecommendations").size());
        org.junit.jupiter.api.Assertions.assertEquals("是否有咳痰及痰色", complete.at("/missingInformation/0").asString());
        boolean marked = false;
        for (JsonNode mark : complete.at("/recordDraft/annotations")) {
            marked |= "IMPORTANT".equals(mark.get("kind").asString()) && "AI".equals(mark.get("source").asString())
                    && "AI推荐·待核实".equals(mark.get("label").asString());
        }
        org.junit.jupiter.api.Assertions.assertTrue(marked);
        verify(treatmentService, times(0)).recommend(any(), any(), any());
    }

    @Test
    void recordExpansionRequiresChiefComplaintAndRejectsFollowUp() throws Exception {
        String encounterId = createStartedEncounter();
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"EXPAND-EMPTY","intent":"RECORD_EXPANSION","draft":{"diagnoses":[]}}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("AI_RECORD_EXPANSION_CHIEF_COMPLAINT_REQUIRED"));
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"EXPAND-FOLLOW","intent":"RECORD_EXPANSION","parentSuggestionId":"1",
                                 "question":"追问","draft":{"chiefComplaint":"头痛2天","diagnoses":[]}}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("AI_RECORD_EXPANSION_FOLLOW_UP_UNSUPPORTED"));
        verify(modelGateway, times(0)).analyze(any(), any());
        verify(modelGateway, times(0)).analyzeStreaming(any(), any(), any());
    }

    @Test
    void diagnosisRecommendationReturnsOnlyDiagnosticFieldsWithoutCatalogMatching() throws Exception {
        String encounterId = createStartedEncounter();
        when(modelGateway.analyzeStreaming(any(), any(), any())).thenAnswer(invocation -> {
            ClinicalAiModelGateway.ModelRequest request = invocation.getArgument(0);
            org.junit.jupiter.api.Assertions.assertEquals("DIAGNOSIS_ONLY", request.generationStage());
            org.junit.jupiter.api.Assertions.assertEquals("RHN-DIAGNOSIS-RECOMMENDATION-V1", request.promptVersion());
            org.junit.jupiter.api.Assertions.assertTrue(request.availablePlans().isEmpty());
            return new SuggestionContent("诊断方向",
                    new RecordDraft("不应保留的主诉", null, null, null, null),
                    List.of(new DiagnosisCandidate("I10", "模型改名", "PRIMARY", 0.8, "需核对")),
                    List.of(), List.of("是否有胸痛"), List.of(),
                    List.of(new RecommendedPlan(1L, "不应保留", null, null)), "待核对",
                    List.of(new TreatmentRecommendation("LABORATORY", null, null, null, "血常规", null, "不应保留")));
        });
        String stream = mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions/stream", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"DX-CONTEXT","intent":"DIAGNOSIS_RECOMMENDATION",
                                 "draft":{"chiefComplaint":"头晕2天","diagnoses":[]}}
                                """))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        org.junit.jupiter.api.Assertions.assertFalse(stream.contains("event: stage"));
        JsonNode complete = json(stream.substring(stream.indexOf("data:", stream.indexOf("event: complete")) + 5).trim());
        org.junit.jupiter.api.Assertions.assertEquals("RHN-DIAGNOSIS-RECOMMENDATION-V1", complete.get("promptVersion").asString());
        // Clients read recordDraft as a required object, so scoped intents return an empty draft, never null.
        org.junit.jupiter.api.Assertions.assertTrue(complete.get("recordDraft").isObject());
        for (String field : new String[]{"chiefComplaint", "presentIllness", "medicalHistory", "physicalExam", "healthEducation", "followUp"}) {
            org.junit.jupiter.api.Assertions.assertTrue(complete.at("/recordDraft/" + field).isMissingNode()
                    || complete.at("/recordDraft/" + field).isNull(), field);
        }
        org.junit.jupiter.api.Assertions.assertEquals("原发性高血压", complete.at("/diagnosisCandidates/0/display").asString());
        org.junit.jupiter.api.Assertions.assertEquals(0, complete.get("recommendedPlans").size());
        org.junit.jupiter.api.Assertions.assertEquals(0, complete.get("treatmentRecommendations").size());
        org.junit.jupiter.api.Assertions.assertEquals(0, complete.get("treatmentMatches").size());
        org.junit.jupiter.api.Assertions.assertEquals("是否有胸痛", complete.at("/missingInformation/0").asString());
        verify(treatmentService, times(0)).recommend(any(), any(), any());
    }

    @Test
    void diagnosisRecommendationPromotesPrimaryDifferentialWhenCandidatesEmpty() throws Exception {
        String encounterId = createStartedEncounter();
        when(modelGateway.analyzeStreaming(any(), any(), any())).thenReturn(new SuggestionContent("依据不足",
                new RecordDraft(null, null, null, null, null), List.of(),
                List.of(new DiagnosisCandidate("R50.9", "模型改名", "SECONDARY", 0.2, "备选"),
                        new DiagnosisCandidate("I10", "模型改名", "PRIMARY", 0.4, "最可能")),
                List.of(), List.of(), List.of(), "待核对", List.of()));
        String stream = mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions/stream", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"DX-EMPTY","intent":"DIAGNOSIS_RECOMMENDATION",
                                 "draft":{"chiefComplaint":"头晕2天","diagnoses":[]}}
                                """))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        JsonNode complete = json(stream.substring(stream.indexOf("data:", stream.indexOf("event: complete")) + 5).trim());
        org.junit.jupiter.api.Assertions.assertEquals(1, complete.get("diagnosisCandidates").size());
        org.junit.jupiter.api.Assertions.assertEquals("PRIMARY", complete.at("/diagnosisCandidates/0/type").asString());
        org.junit.jupiter.api.Assertions.assertEquals("最可能", complete.at("/diagnosisCandidates/0/rationale").asString());
        org.junit.jupiter.api.Assertions.assertEquals(1, complete.get("differentialDiagnoses").size());
        org.junit.jupiter.api.Assertions.assertEquals("备选", complete.at("/differentialDiagnoses/0/rationale").asString());
    }

    @Test
    void treatmentRecommendationNeedsConfirmedDiagnosisAndReturnsOnlyOrders() throws Exception {
        String encounterId = createStartedEncounter();
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"TX-EMPTY","intent":"TREATMENT_RECOMMENDATION",
                                 "draft":{"chiefComplaint":"头晕2天","diagnoses":[]}}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("AI_TREATMENT_RECOMMENDATION_DIAGNOSIS_REQUIRED"));
        verify(modelGateway, times(0)).analyze(any(), any());
        verify(modelGateway, times(0)).analyzeStreaming(any(), any(), any());

        var matched = new TreatmentRecommendation("LABORATORY", 101L, null, "LAB001", "血常规", null, "按病情评估");
        when(modelGateway.analyzeStreaming(any(), any(), any())).thenAnswer(invocation -> {
            ClinicalAiModelGateway.ModelRequest request = invocation.getArgument(0);
            org.junit.jupiter.api.Assertions.assertEquals("TREATMENT_ONLY", request.generationStage());
            org.junit.jupiter.api.Assertions.assertEquals("RHN-TREATMENT-RECOMMENDATION-V3", request.promptVersion());
            org.junit.jupiter.api.Assertions.assertEquals(1, request.draft().diagnoses().size());
            return new SuggestionContent("医嘱思路",
                    new RecordDraft("不应保留的主诉", null, null, null, null),
                    List.of(new DiagnosisCandidate("I10", "不应保留", "PRIMARY", 0.8, "不应保留")),
                    List.of(new DiagnosisCandidate("I10", "不应保留", "PRIMARY", 0.8, "不应保留")),
                    List.of(), List.of(), List.of(new RecommendedPlan(1L, "不应保留", null, null)), "待核对",
                    List.of(matched));
        });
        org.mockito.Mockito.doReturn(new ClinicalTreatmentRecommendationService.Result(List.of(matched), List.of()))
                .when(treatmentService).recommend(any(), any(), any());
        String stream = mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions/stream", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"TX-CONTEXT","intent":"TREATMENT_RECOMMENDATION",
                                 "draft":{"chiefComplaint":"头晕2天",
                                  "diagnoses":[{"code":"I10","display":"原发性高血压","type":"PRIMARY"}]}}
                                """))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        int treatmentAt = stream.indexOf("\"phase\":\"TREATMENTS\"");
        int completeAt = stream.indexOf("event: complete");
        org.junit.jupiter.api.Assertions.assertTrue(treatmentAt >= 0 && completeAt > treatmentAt);
        org.junit.jupiter.api.Assertions.assertFalse(stream.contains("\"phase\":\"DIAGNOSES\""));
        JsonNode complete = json(stream.substring(stream.indexOf("data:", completeAt) + 5).trim());
        org.junit.jupiter.api.Assertions.assertEquals("RHN-TREATMENT-RECOMMENDATION-V3", complete.get("promptVersion").asString());
        // Clients read recordDraft as a required object, so scoped intents return an empty draft, never null.
        org.junit.jupiter.api.Assertions.assertTrue(complete.get("recordDraft").isObject());
        for (String field : new String[]{"chiefComplaint", "presentIllness", "medicalHistory", "physicalExam", "healthEducation", "followUp"}) {
            org.junit.jupiter.api.Assertions.assertTrue(complete.at("/recordDraft/" + field).isMissingNode()
                    || complete.at("/recordDraft/" + field).isNull(), field);
        }
        org.junit.jupiter.api.Assertions.assertEquals(0, complete.get("diagnosisCandidates").size());
        org.junit.jupiter.api.Assertions.assertEquals(0, complete.get("differentialDiagnoses").size());
        org.junit.jupiter.api.Assertions.assertEquals(0, complete.get("recommendedPlans").size());
        org.junit.jupiter.api.Assertions.assertEquals("血常规", complete.at("/treatmentRecommendations/0/name").asString());
        verify(treatmentService, times(1)).recommend(any(), any(), any());
    }

    @Test
    void scopedIntentsGetDistinctContextHashesFromFullAnalysis() throws Exception {
        String encounterId = createStartedEncounter();
        when(modelGateway.analyze(any(), any())).thenReturn(new SuggestionContent("摘要", null,
                List.of(), List.of(), List.of(), List.of(), List.of(), "待核对"));
        String draft = "\"draft\":{\"chiefComplaint\":\"头晕2天\","
                + "\"diagnoses\":[{\"code\":\"I10\",\"display\":\"原发性高血压\",\"type\":\"PRIMARY\"}]}";
        java.util.Set<String> hashes = new java.util.HashSet<>();
        for (String intent : new String[]{"", ",\"intent\":\"DIAGNOSIS_RECOMMENDATION\"",
                ",\"intent\":\"TREATMENT_RECOMMENDATION\""}) {
            hashes.add(json(mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{id}/suggestions", encounterId)
                            .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                            .content("{\"clientContextFingerprint\":\"HASH-CONTEXT\"" + intent + "," + draft + "}"))
                    .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString())
                    .get("contextHash").asString());
        }
        org.junit.jupiter.api.Assertions.assertEquals(3, hashes.size());
    }

    @Test
    void treatmentFailureAfterDiagnosisPreviewDoesNotCommitPartialSuggestion() throws Exception {
        String encounterId = createStartedEncounter();
        var intent = new TreatmentRecommendation("LABORATORY", null, null, null, "血常规", null, "按病情评估");
        when(modelGateway.analyzeStreaming(any(), any(), any())).thenReturn(new SuggestionContent("合成摘要",
                new RecordDraft("测试主诉", null, null, null, null), List.of(), List.of(), List.of(), List.of(), List.of(),
                "待核对", List.of(intent)));
        org.mockito.Mockito.doThrow(new IllegalStateException("private-provider-details"))
                .when(treatmentService).recommend(any(), any(), any());
        String stream = mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions/stream", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"clientContextFingerprint\":\"FAILED-STAGE\",\"draft\":{\"diagnoses\":[]}}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        org.junit.jupiter.api.Assertions.assertTrue(stream.contains("\"phase\":\"DIAGNOSES\""));
        org.junit.jupiter.api.Assertions.assertTrue(stream.contains("event: error"));
        org.junit.jupiter.api.Assertions.assertFalse(stream.contains("event: complete"));
        org.junit.jupiter.api.Assertions.assertFalse(stream.contains("private-provider-details"));
        mockMvc.perform(get("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void streamFailureBeforeFirstEventReturnsJsonForEventStreamAccept() throws Exception {
        String encounterId = createStartedEncounter();
        when(modelGateway.analyzeStreaming(any(), any(), any())).thenThrow(new ClinicalAiModelException(
                ClinicalAiModelException.Reason.AUTHENTICATION, 403, "private detail", null));
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions/stream", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).accept(MediaType.TEXT_EVENT_STREAM)
                        .content("{\"clientContextFingerprint\":\"SSE-PRECOMMIT\",\"draft\":{\"diagnoses\":[]}}"))
                .andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.code").value("AI_MODEL_UNAVAILABLE"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("private detail"))));
    }

    @Test
    void streamReportsModelQuotaWithStableCode() throws Exception {
        String encounterId = createStartedEncounter();
        when(modelGateway.analyzeStreaming(any(), any(), any())).thenThrow(new ClinicalAiModelException(
                ClinicalAiModelException.Reason.QUOTA_EXHAUSTED, 403, "private detail", null));
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions/stream", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).accept(MediaType.TEXT_EVENT_STREAM)
                        .content("{\"clientContextFingerprint\":\"SSE-QUOTA\",\"draft\":{\"diagnoses\":[]}}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("AI_MODEL_QUOTA_EXHAUSTED"));
    }

    @Test
    void providerFailureReturnsActionableMessageAndDoesNotSaveSuggestion() throws Exception {
        when(modelGateway.analyze(any(), any())).thenThrow(new ClinicalAiModelException(
                ClinicalAiModelException.Reason.PROVIDER_REJECTED, 400, "secret provider response", null));
        String encounterId = createStartedEncounter();
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"FAILURE-CONTEXT","voiceTranscript":"合成测试文本",
                                 "draft":{"diagnoses":[]}}
                                """))
                .andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.code").value("AI_MODEL_UNAVAILABLE"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("HTTP 400")))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("secret"))))
                .andExpect(jsonPath("$.correlationId").isNotEmpty());
        mockMvc.perform(get("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                        .with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        verify(modelGateway).analyze(argThat(request -> "合成测试文本".equals(request.voiceTranscript())), any());
    }

    @Test
    void extractsCurrentTemperatureAndWeightFromQuestionIntoVitalDraft() throws Exception {
        when(modelGateway.analyze(any(), any())).thenReturn(new SuggestionContent("已整理",
                new RecordDraft("发热", "发热3天，最高体温39℃。", null, null, null,
                        new BigDecimal("39"), null, null, null, null, null, null, new BigDecimal("11")),
                List.of(), List.of(), List.of(), List.of(), List.of(), "待确认"));
        String encounterId = createStartedEncounter();
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"VITAL-QUESTION",
                                 "question":"孩子发热3天，最高体温39度，今天测量体温38度，孩子的体重10公斤",
                                 "draft":{"diagnoses":[]}}
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.recordDraft.temperature").value(38))
                .andExpect(jsonPath("$.recordDraft.weightKg").value(10));
    }

    @Test
    void removesModelBirthDateConflictWhenResidentDateIsValidOnServerDate() throws Exception {
        when(modelGateway.analyze(any(), any())).thenReturn(new SuggestionContent("日期核对",
                new RecordDraft(null, null, null, null, null), List.of(), List.of(), List.of(),
                List.of(new SafetyAlert("WARNING", "出生日期核对", "当前日期早于出生日期，请核实")),
                List.of(), "待确认"));
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", createStartedEncounter())
                .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"clientContextFingerprint\":\"BIRTH-DATE\",\"draft\":{\"diagnoses\":[]}}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.safetyAlerts.length()").value(0));
    }

    @Test
    void mapsExactDiagnosisNameWhenModelCodeIsMissingOrInvalid() throws Exception {
        when(modelGateway.analyze(any(), any())).thenReturn(new SuggestionContent("名称映射",
                new RecordDraft("高血压复诊", null, null, null, null),
                List.of(new DiagnosisCandidate("INVALID", "原发性高血压", "PRIMARY", .8, "已有病史")),
                List.of(), List.of(), List.of(), List.of(), "待确认"));
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", createStartedEncounter())
                .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"clientContextFingerprint\":\"NAME-MATCH\",\"draft\":{\"diagnoses\":[]}}"))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.diagnosisCandidates[0].code").value("I10"))
                .andExpect(jsonPath("$.diagnosisCandidates[0].display").value("原发性高血压"));
    }

    @Test
    void modelOutputIsFilteredThroughHospitalClinicalBoundaries() throws Exception {
        when(modelGateway.analyze(any(), any())).thenReturn(new SuggestionContent("模型摘要",
                new RecordDraft(null, "待医生核对的现病史", null, null, null),
                List.of(
                        new DiagnosisCandidate("I10", "模型自写名称", "PRIMARY", 0.91, "依据当前资料"),
                        new DiagnosisCandidate("NOT-A-CODE", "模型越界诊断", "PRIMARY", 0.99, "不应保留")),
                List.of(), List.of("补问症状持续时间"),
                List.of(new SafetyAlert("UNKNOWN", "模型风险", "需要医生复核")),
                List.of(new RecommendedPlan(999999L, "模型虚构方案", "", "不应保留")), "模型声明"));

        mockMvc.perform(get("/api/ai/clinical-assistant/capabilities").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("MODEL"))
                .andExpect(jsonPath("$.available").value(true))
                .andExpect(jsonPath("$.features[1]").value("CLINICAL_RECORD_DRAFT"))
                .andExpect(jsonPath("$.features", org.hamcrest.Matchers.hasItem("CONVERSATION_FOLLOW_UP")));

        String encounterId = createStartedEncounter();
        JsonNode first = json(mockMvc.perform(post(
                        "/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "clientContextFingerprint":"MODEL-CONTEXT",
                                  "question":"生成结构化临床建议",
                                  "receptionScene":"CHRONIC_REFILL",
                                  "receptionSceneContext":{"selectedConditions":["高血压"],"selectedReportIds":[]},
                                  "draft":{
                                    "chiefComplaint":"反复头晕","presentIllness":"","medicalHistory":"高血压病史",
                                    "physicalExam":"","treatmentPlan":"","systolic":186,"diastolic":122,
                                    "temperature":36.8,"pulseRate":88,"respiratoryRate":18,"oxygenSaturation":98,
                                    "diagnoses":[]
                                  }
                                }
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.provider").value("test-model-provider"))
                .andExpect(jsonPath("$.model").value("test-clinical-model"))
                .andExpect(jsonPath("$.recordDraft.presentIllness").value("待医生核对的现病史"))
                .andExpect(jsonPath("$.diagnosisCandidates.length()").value(1))
                .andExpect(jsonPath("$.diagnosisCandidates[0].code").value("I10"))
                .andExpect(jsonPath("$.diagnosisCandidates[0].display").value("原发性高血压"))
                .andExpect(jsonPath("$.diagnosisCandidates[0].rationale").value("依据当前资料"))
                .andExpect(jsonPath("$.safetyAlerts[0].level").value("CRITICAL"))
                .andExpect(jsonPath("$.safetyAlerts[1].level").value("WARNING"))
                .andExpect(jsonPath("$.recommendedPlans.length()").value(0))
                .andExpect(jsonPath("$.promptVersion").value("RHN-CLINICAL-ASSISTANT-V17"))
                .andExpect(jsonPath("$.disclaimer").value(org.hamcrest.Matchers.containsString("院内术语")))
                .andReturn().getResponse().getContentAsString());

        verify(modelGateway).analyze(argThat(request -> request.receptionScene()
                == com.rhn.ai.api.ClinicalAssistantContracts.ReceptionScene.CHRONIC_REFILL
                && request.receptionSceneContext().selectedConditions().equals(List.of("高血压"))), any());

        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                {"clientContextFingerprint":"BAD-REPORT", "draft":{"diagnoses":[]},
                 "receptionScene":"REPORT_FOLLOW_UP", "receptionSceneContext":{"selectedReportIds":[999999]}}
                """)).andExpect(status().isConflict());

        JsonNode followUp = json(mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "clientContextFingerprint":"MODEL-CONTEXT",
                                  "parentSuggestionId":"%s",
                                  "question":"上一轮还需要补问什么？",
                                  "draft":{
                                    "chiefComplaint":"反复头晕","presentIllness":"","medicalHistory":"高血压病史",
                                    "physicalExam":"","treatmentPlan":"","systolic":186,"diastolic":122,
                                    "temperature":36.8,"pulseRate":88,"respiratoryRate":18,"oxygenSaturation":98,
                                    "diagnoses":[]
                                  }
                                }
                """.formatted(first.get("id").asString())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(org.hamcrest.Matchers.not(first.get("id").asLong())))
                .andExpect(jsonPath("$.parentSuggestionId").value(first.get("id").asLong()))
                .andReturn().getResponse().getContentAsString());

        mockMvc.perform(get("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                        .with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(followUp.get("id").asLong()))
                .andExpect(jsonPath("$[0].parentSuggestionId").value(first.get("id").asLong()))
                .andExpect(jsonPath("$[1].id").value(first.get("id").asLong()))
                .andExpect(jsonPath("$[1].parentSuggestionId").doesNotExist());

        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{encounterId}/suggestions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "clientContextFingerprint":"MODEL-CONTEXT",
                                  "parentSuggestionId":"%s",
                                  "question":"继续上一轮分析",
                                  "draft":{"chiefComplaint":"已经变化的主诉","diagnoses":[]}
                                }
                                """.formatted(first.get("id").asString())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("AI_PARENT_SUGGESTION_DRAFT_CHANGED"));

        verify(modelGateway, times(2)).analyze(any(), any());
        verify(modelGateway).analyze(argThat(request -> request.priorSuggestion() != null
                && "模型摘要".equals(request.priorSuggestion().summary())), any());
    }

    @Test
    void catalogMatchingIsReadOnlyScopedToTheEncounterAndValidatesInput() throws Exception {
        String encounterId = createStartedEncounter();
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{id}/treatment-matches", encounterId)
                .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"intents\":[{\"type\":\"LABORATORY\",\"name\":\"不存在的核对项目\"}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].status").value("NO_ORDERABLE_SERVICE"))
                .andExpect(jsonPath("$[0].intent.name").value("不存在的核对项目"))
                .andExpect(jsonPath("$[0].decisionReview.status").value("NO_CANDIDATES"));
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{id}/treatment-matches", encounterId)
                .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("{\"intents\":[]}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{id}/treatment-matches", encounterId)
                .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("{\"intents\":[null]}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{id}/treatment-matches", encounterId)
                .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"intents\":[{\"type\":\"LABORATORY\",\"name\":\"血常规\",\"catalogItemId\":-1}]}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/999999/treatment-matches")
                .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"intents\":[{\"type\":\"LABORATORY\",\"name\":\"不存在的核对项目\"}]}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/ai/clinical-assistant/encounters/{id}/suggestions", encounterId).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        org.mockito.Mockito.verifyNoInteractions(modelGateway);
    }

    @Test
    void unresolvedTreatmentIntentSurvivesSuggestionPersistenceAndHistory() throws Exception {
        String encounterId = createStartedEncounter();
        var intent = new TreatmentRecommendation("LABORATORY", null, null, null, "不存在的检验项目", null, null);
        when(modelGateway.analyze(any(), any())).thenReturn(new SuggestionContent("测试摘要", null,
                List.of(), List.of(), List.of(), List.of(), List.of(), "待确认", List.of(intent)));
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{id}/suggestions", encounterId)
                .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"clientContextFingerprint\":\"UNRESOLVED\",\"draft\":{\"diagnoses\":[]}}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.treatmentRecommendations.length()").value(0))
                .andExpect(jsonPath("$.treatmentMatches[0].intent.name").value("不存在的检验项目"))
                .andExpect(jsonPath("$.treatmentMatches[0].status").value("NO_ORDERABLE_SERVICE"));
        mockMvc.perform(get("/api/ai/clinical-assistant/encounters/{id}/suggestions", encounterId).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].treatmentMatches[0].intent.name").value("不存在的检验项目"));
        verify(modelGateway, times(1)).analyze(any(), any());
    }

    @Test
    void validatesAndPersistsStructuredAnatomyFindingsWhileDroppingInvalidEntries() throws Exception {
        String encounterId = createStartedEncounter();
        List<AnatomyFinding> rawFindings = List.of(
                new AnatomyFinding("BODY", "lungs", "POSITIVE", "PRIMARY", "咳嗽伴黄痰", "持续 3 天"),
                new AnatomyFinding("BODY", "LUNGS", "NEGATIVE", "INFO", "重复低优先级应被忽略", null),
                new AnatomyFinding("BODY", "heart", "NEGATIVE", "PRIMARY", "否认胸痛心悸", "明确否认"),
                new AnatomyFinding("DENTAL", "#16", "POSITIVE", "SECONDARY", "右上磨牙冷热敏感", "咬合不适"),
                new AnatomyFinding("BODY", "unknown_organ", "POSITIVE", "PRIMARY", "非法部位应丢弃", null),
                new AnatomyFinding("DENTAL", "99", "POSITIVE", "PRIMARY", "非法牙位应丢弃", null),
                new AnatomyFinding("BODY", "throat", "MAYBE", "PRIMARY", "非法极性应丢弃", null),
                new AnatomyFinding("BODY", "stomach", "POSITIVE", "PRIMARY", "   ", "空标题应丢弃")
        );
        when(modelGateway.analyze(any(), any())).thenReturn(new SuggestionContent("测试摘要", null,
                List.of(), List.of(), List.of(), List.of(), List.of(), "待确认",
                List.of(), List.of(), rawFindings));
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{id}/suggestions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"clientContextFingerprint\":\"ANATOMY-1\",\"draft\":{\"diagnoses\":[]}}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.anatomyFindings.length()").value(3))
                .andExpect(jsonPath("$.anatomyFindings[0].targetType").value("BODY"))
                .andExpect(jsonPath("$.anatomyFindings[0].targetId").value("lungs"))
                .andExpect(jsonPath("$.anatomyFindings[0].polarity").value("POSITIVE"))
                .andExpect(jsonPath("$.anatomyFindings[0].severity").value("PRIMARY"))
                .andExpect(jsonPath("$.anatomyFindings[0].label").value("咳嗽伴黄痰"))
                .andExpect(jsonPath("$.anatomyFindings[1].targetId").value("heart"))
                .andExpect(jsonPath("$.anatomyFindings[1].polarity").value("NEGATIVE"))
                .andExpect(jsonPath("$.anatomyFindings[1].severity").value("INFO"))
                .andExpect(jsonPath("$.anatomyFindings[2].targetType").value("DENTAL"))
                .andExpect(jsonPath("$.anatomyFindings[2].targetId").value("16"))
                .andExpect(jsonPath("$.anatomyFindings[2].severity").value("SECONDARY"));
        mockMvc.perform(get("/api/ai/clinical-assistant/encounters/{id}/suggestions", encounterId).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].anatomyFindings.length()").value(3))
                .andExpect(jsonPath("$[0].anatomyFindings[2].targetId").value("16"));
    }

    @Test
    void keepsIndividualSitesAndOnlyQuotesSupportedMeasurementsAcrossHistory() throws Exception {
        String encounterId = createStartedEncounter();
        var right = new AnatomyFinding("BODY", "lungs", "POSITIVE", "PRIMARY", "肺结节", "右肺上叶结节6mm",
                "RIGHT", "上叶", "report", "nodule", "6mm");
        var rawFindings = List.of(right, right,
                new AnatomyFinding("BODY", "lungs", "POSITIVE", "SECONDARY", "肺结节", "左肺下叶结节8×5 mm",
                        "left", "下叶", "report", "nodule", "8×5 mm"),
                new AnatomyFinding("BODY", "lungs", "POSITIVE", "SECONDARY", "肺结节", "右肺上叶结节16mm",
                        "right", "上叶", "report", "nodule", "6mm"),
                new AnatomyFinding("BODY", "thyroid", "POSITIVE", "PRIMARY", "甲状腺异常", "待核实",
                        "bilateral", "<script>", "diagnosis", "malformed", "12mm"),
                new AnatomyFinding("DENTAL", "16", "POSITIVE", "PRIMARY", "牙痛", "右上牙痛",
                        "right", "右上", "symptom", "pain", "6mm"),
                new AnatomyFinding("BODY", "kidneys", "POSITIVE", "SECONDARY", "左肾结石", null),
                new AnatomyFinding("BODY", "kidneys", "POSITIVE", "SECONDARY", "右肾结石", null));
        when(modelGateway.analyze(any(), any())).thenReturn(new SuggestionContent("测试摘要", null,
                List.of(), List.of(), List.of(), List.of(), List.of(), "待确认", List.of(), List.of(), rawFindings));
        mockMvc.perform(post("/api/ai/clinical-assistant/encounters/{id}/suggestions", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"clientContextFingerprint":"ANATOMY-2", "draft":{"diagnoses":[],
                                  "auxiliaryExaminations":"右肺上叶结节6mm，左肺下叶结节8×5 mm，右肺上叶结节16mm。"}}
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.anatomyFindings.length()").value(7))
                .andExpect(jsonPath("$.anatomyFindings[0].laterality").value("right"))
                .andExpect(jsonPath("$.anatomyFindings[0].subSite").value("上叶"))
                .andExpect(jsonPath("$.anatomyFindings[0].kind").value("nodule"))
                .andExpect(jsonPath("$.anatomyFindings[0].evidence").value("report"))
                .andExpect(jsonPath("$.anatomyFindings[0].sizeText").value("6mm"))
                .andExpect(jsonPath("$.anatomyFindings[1].laterality").value("left"))
                .andExpect(jsonPath("$.anatomyFindings[1].subSite").value("下叶"))
                .andExpect(jsonPath("$.anatomyFindings[1].sizeText").value("8×5 mm"))
                .andExpect(jsonPath("$.anatomyFindings[2].sizeText").doesNotExist())
                .andExpect(jsonPath("$.anatomyFindings[3].laterality").doesNotExist())
                .andExpect(jsonPath("$.anatomyFindings[3].subSite").doesNotExist())
                .andExpect(jsonPath("$.anatomyFindings[3].kind").doesNotExist())
                .andExpect(jsonPath("$.anatomyFindings[3].sizeText").doesNotExist())
                .andExpect(jsonPath("$.anatomyFindings[3].evidence").value("suspected"))
                .andExpect(jsonPath("$.anatomyFindings[4].laterality").doesNotExist())
                .andExpect(jsonPath("$.anatomyFindings[4].evidence").doesNotExist())
                .andExpect(jsonPath("$.anatomyFindings[5].label").value("左肾结石"))
                .andExpect(jsonPath("$.anatomyFindings[6].label").value("右肾结石"));
        mockMvc.perform(get("/api/ai/clinical-assistant/encounters/{id}/suggestions", encounterId).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].anatomyFindings.length()").value(7))
                .andExpect(jsonPath("$[0].anatomyFindings[1].sizeText").value("8×5 mm"));
        verify(modelGateway, times(1)).analyze(any(), any());
    }

    private String createStartedEncounter() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10).toUpperCase();
        JsonNode resident = json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "fullName":"模型模式测试居民",
                                  "identifiers":[{"system":"9","value":"MODEL%s","useType":"SECONDARY"}],
                                  "gender":"2","birthDate":"1988-08-08"
                                }
                                """.formatted(suffix)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        JsonNode encounter = json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"MODEL-REG-%s"
                                }
                                """.formatted(resident.get("id").asString(), ORGANIZATION, DEPARTMENT, suffix)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        String encounterId = encounter.get("id").asString();
        mockMvc.perform(verifiedEncounterStart(encounterId)).andExpect(status().isOk());
        return encounterId;
    }
}
