package com.rhn.ai.infrastructure;

import com.rhn.ai.api.ClinicalAssistantContracts.Draft;
import com.rhn.ai.api.ClinicalAssistantContracts.RecordDraft;
import com.rhn.ai.api.ClinicalAssistantContracts.SuggestionContent;
import com.rhn.ai.application.ClinicalAiModelException;
import com.rhn.ai.application.ClinicalAiModelGateway.ModelRequest;
import com.rhn.ai.application.ClinicalAiModelGateway.PlanInput;
import com.rhn.ai.application.ClinicalAiModelGateway.PlanIntent;
import com.rhn.ai.application.ClinicalAiModelGateway.PlanIntentItem;
import com.rhn.ai.application.ClinicalAiMetrics;
import com.rhn.ai.application.ModelCallRecorder;
import com.rhn.ai.application.ClinicalTriageAiGateway;
import com.rhn.ai.application.ClinicalAssistantSettings;
import com.rhn.diagnostics.api.DiagnosticReportResponse;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.outpatient.api.OutpatientPlanTemplateDirectory;
import com.rhn.outpatient.api.OutpatientClinicalHistoryDirectory;
import com.rhn.shared.json.JsonCodec;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;

class OpenAiCompatibleClinicalAiModelGatewayTest {
    private HttpServer server;

    private OpenAiCompatibleClinicalAiModelGateway observedGateway(ClinicalAssistantSettings config,
            ClinicalAiMetrics metrics, ModelCallRecorder recorder) {
        return new OpenAiCompatibleClinicalAiModelGateway(config, jsonCodec, java.net.http.HttpClient.newHttpClient(),
                metrics, null, recorder);
    }

    private final JsonCodec jsonCodec = new TestJsonCodec();
    private ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent> timingLogs;
    private void captureTimingLogs() {
        timingLogs = new ch.qos.logback.core.read.ListAppender<>();
        timingLogs.start();
        ((ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(OpenAiCompatibleClinicalAiModelGateway.class)).addAppender(timingLogs);
    }

    @AfterEach
    void stopServer() {
        if (server != null) server.stop(0);
        if (timingLogs != null) {
            ((ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(OpenAiCompatibleClinicalAiModelGateway.class)).detachAppender(timingLogs);
            timingLogs.stop();
        }
    }

    @Test
    void queryExpansionUsesShortStructuredTransportAndKeepsTermsSeparateFromFacts() throws Exception {
        AtomicReference<String> requestBody = new AtomicReference<>();
        startServer(exchange -> {
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] bytes = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of(
                    "content", "{\"terms\":[\"咽痛\",\"咽痛\",\"  \"]}"))))).getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        var answer = new OpenAiCompatibleClinicalAiModelGateway(settings(null), jsonCodec)
                .expandPlanQuery("喉咙疼，没有发热", settings(null));
        assertEquals(List.of("咽痛"), answer.terms());
        var sent = jsonCodec.readTree(requestBody.get());
        assertEquals("test-model", sent.get("model").asString());
        assertFalse(sent.get("enable_thinking").asBoolean());
        assertTrue(sent.get("messages").get(1).get("content").asString().contains("没有发热"));
    }

    @Test
    void wholePlanMatchingUsesASeparatePromptWithoutDraftGeneration() throws Exception {
        AtomicReference<String> requestBody = new AtomicReference<>();
        startServer(exchange -> {
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] bytes = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of(
                    "content", "{\"recommendedPlans\":[]}"))))).getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        ModelRequest base = request();
        var writingDraft = new Draft("咳嗽3天", "", "", "双肺未闻及啰音", "", null, null,
                null, null, null, null, null, null, List.of(), null, null, null, null, null,
                List.of(new com.rhn.outpatient.api.RecordAnnotation("physicalExam", "双肺未闻及啰音", 0,
                        "TEMPLATE", "PRESET", null, null, null, null, false)));
        ModelRequest match = new ModelRequest("CLINICAL_PLAN_MATCH_V1", base.question(), base.voiceTranscript(),
                writingDraft, base.resident(), base.allergies(), base.availablePlans(), List.of(), List.of(), null,
                null, null, "PLAN_MATCH", List.of(), base.temporalContext());
        var answer = new OpenAiCompatibleClinicalAiModelGateway(settings("secret-key"), jsonCodec).analyze(match, settings("secret-key"));
        assertTrue(answer.recommendedPlans().isEmpty());
        assertTrue(jsonCodec.readTree(requestBody.get()).get("messages").get(0).get("content").asString()
                .contains("不生成病历、诊断、药品或医嘱"));
        var context = jsonCodec.readTree(jsonCodec.readTree(requestBody.get()).get("messages").get(1).get("content").asString());
        assertEquals("", context.get("draft").get("physicalExam").asString());
        assertEquals("双肺未闻及啰音", context.get("writingDraft").get("physicalExam").asString());
        assertEquals("TEMPLATE", context.get("writingAnnotations").get(0).get("source").asString());
    }

    @Test
    void recordExpansionUsesItsOwnPromptAndMarksRecommendedWritingAsAi() throws Exception {
        AtomicReference<String> requestBody = new AtomicReference<>();
        startServer(exchange -> {
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] bytes = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of(
                    "content", "{\"recordDraft\":{\"chiefComplaint\":\"咳嗽3天\"}}"))))).getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        ModelRequest base = request();
        ModelRequest expansion = new ModelRequest("RHN-RECORD-EXPANSION-V2", null, null, base.draft(), base.resident(),
                base.allergies(), List.of(), List.of(), List.of(), null, null, null, "RECORD_EXPANSION", List.of(),
                base.temporalContext());
        var answer = new OpenAiCompatibleClinicalAiModelGateway(settings("secret-key"), jsonCodec).analyze(expansion, settings("secret-key"));
        assertEquals("咳嗽3天", answer.recordDraft().chiefComplaint());
        JsonNode sent = jsonCodec.readTree(requestBody.get());
        String prompt = sent.get("messages").get(0).get("content").asString();
        assertTrue(prompt.contains("generationStage=RECORD_EXPANSION"));
        assertTrue(prompt.contains("由系统统一补为“AI推荐·待核实”"));
        assertTrue(prompt.contains("6. healthEducation"));
        assertTrue(prompt.contains("7. followUp"));
        assertTrue(prompt.contains("kind=\"IMPORTANT\""));
        assertTrue(prompt.contains("每个字段最多 3 条，全部合计不超过 8 条"));
        assertFalse(prompt.contains("不要漏标"));
        assertFalse(prompt.contains("kind=\"VARIABLE\""));
        assertFalse(prompt.contains("disclaimer。"));
        assertTrue(prompt.contains("严禁编造阳性症状、阳性体征"));
        assertTrue(prompt.contains("已登记过敏不得写“否认过敏史”"));
        assertEquals("RECORD_EXPANSION", jsonCodec.readTree(sent.get("messages").get(1).get("content").asString())
                .get("generationStage").asString());
    }

    @Test
    void diagnosisAndTreatmentRecommendationsRouteToTheirOwnPrompts() throws Exception {
        AtomicReference<String> requestBody = new AtomicReference<>();
        startServer(exchange -> {
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] bytes = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of(
                    "content", "{\"summary\":\"ok\"}"))))).getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        ModelRequest base = request();
        var gateway = new OpenAiCompatibleClinicalAiModelGateway(settings("secret-key"), jsonCodec);
        gateway.analyze(new ModelRequest("RHN-DIAGNOSIS-RECOMMENDATION-V1", null, null, base.draft(), base.resident(),
                base.allergies(), List.of(), List.of(), List.of(), null, null, null, "DIAGNOSIS_ONLY", List.of(),
                base.temporalContext()), settings("secret-key"));
        JsonNode diagnosis = jsonCodec.readTree(requestBody.get());
        String diagnosisPrompt = diagnosis.get("messages").get(0).get("content").asString();
        assertTrue(diagnosisPrompt.contains("generationStage=DIAGNOSIS_ONLY"));
        assertTrue(diagnosisPrompt.contains("diagnosisCandidates 最多 3 项，differentialDiagnoses 最多 5 项；编码必须使用 ICD-10"));
        assertTrue(diagnosisPrompt.contains("没有明确测量值、报告结论或医生已确认的异常事实，不得生成对应的检查异常诊断"));
        assertTrue(diagnosisPrompt.contains("每条 diagnosisCandidates 必须有独立的本次患者事实依据"));
        assertTrue(diagnosisPrompt.contains("不输出 recordDraft"));
        assertTrue(diagnosisPrompt.contains("不输出 treatmentRecommendations 与 recommendedPlans"));
        assertFalse(diagnosisPrompt.contains("generationStage=RECORD_DIAGNOSIS"));
        assertFalse(diagnosisPrompt.contains("generationStage=RECORD_EXPANSION"));
        assertEquals("DIAGNOSIS_ONLY", jsonCodec.readTree(diagnosis.get("messages").get(1).get("content").asString())
                .get("generationStage").asString());

        gateway.analyze(new ModelRequest("RHN-TREATMENT-RECOMMENDATION-V3", null, null, base.draft(), base.resident(),
                base.allergies(), List.of(), List.of(), List.of(), null, null, null, "TREATMENT_ONLY", List.of(),
                base.temporalContext()), settings("secret-key"));
        String treatmentPrompt = jsonCodec.readTree(requestBody.get()).get("messages").get(0).get("content").asString();
        assertTrue(treatmentPrompt.contains("generationStage=TREATMENT_ONLY"));
        assertTrue(treatmentPrompt.contains("draft.diagnoses 中医生已确认的诊断"));
        assertTrue(treatmentPrompt.contains("type 仅 MEDICATION、LABORATORY、EXAMINATION，最多12项"));
        assertTrue(treatmentPrompt.contains("每项 rationale 用一句简短中文（建议60字以内）"));
        assertTrue(treatmentPrompt.contains("不输出 diagnosisCandidates 与 differentialDiagnoses"));
        assertTrue(treatmentPrompt.contains("不输出 recordDraft"));
        assertFalse(treatmentPrompt.contains("RECORD_DIAGNOSIS 阶段每项输出"));
        assertFalse(treatmentPrompt.contains("diagnosisCandidates 最多 3 项"));
    }

    @Test
    void planCompilationCallsConfiguredModelAndParsesOnlyItsStructuredAnswer() throws Exception {
        AtomicReference<String> requestBody = new AtomicReference<>();
        startServer(exchange -> {
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            PlanIntent answer = new PlanIntent("随访方案", "待核对",
                    "复诊与转诊：一周后复诊。", List.of(
                    new PlanIntentItem("FOLLOW_UP", "一周后复诊", "一周后复诊", "EXPLICIT", null)), null,
                    Map.of("chiefComplaint", "[主要不适]，[持续时间]"));
            String response = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of(
                    "content", jsonCodec.write(answer))))));
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });

        PlanIntent result = new OpenAiCompatibleClinicalAiModelGateway(settings("secret-key"), jsonCodec)
                .compilePlan(new PlanInput("RHN-PLAN-COMPILER-V1", "INPUT", "一周后复诊"), settings("secret-key"));

        assertEquals("[主要不适]，[持续时间]", result.noteTemplateContent().get("chiefComplaint"));
        assertEquals("一周后复诊", result.items().getFirst().sourceQuote());
        assertTrue(result.narrative().contains("复诊与转诊"));
        JsonNode request = jsonCodec.readTree(requestBody.get());
        assertEquals("test-model", request.get("model").asString());
        assertTrue(request.get("messages").get(0).get("content").asString().contains("门诊临床诊疗方案编译器"));
        assertTrue(request.get("messages").get(0).get("content").asString().contains("不要输出 narrative"));
        assertTrue(request.get("messages").get(0).get("content").asString().contains("name、description、noteTemplateContent、items、referenceTemplateId 顺序"));
        assertTrue(request.get("messages").get(0).get("content").asString().contains("血压读数升高，未诊断为高血压 [R03.0]"));
        assertTrue(request.get("messages").get(0).get("content").asString().contains("不得将螺内酯作为普通初始治疗"));
        assertTrue(request.get("messages").get(0).get("content").asString().contains("不要重复已列出的诊断名称"));
        String planPrompt = request.get("messages").get(0).get("content").asString();
        assertTrue(planPrompt.contains("无法可靠确定时写“规格：待确认”"));
        assertTrue(planPrompt.contains("规格：<单件含量>；常规用法："), "药品 details 必须带规格标签，否则前端无法解析规格");
        assertTrue(planPrompt.contains("不重复药名、规格、剂量、途径、频次、疗程、触发条件（适用条件）"));
        assertTrue(planPrompt.contains("属于药品说明书，不要重复"));
        assertFalse(planPrompt.contains("每次 0.3g 口服 PRN 疗程 3天；适用条件"), "提示词不得再携带可被模型原样照抄的药品示例");
        assertTrue(request.get("messages").get(1).get("content").asString().contains("一周后复诊"));
    }

    @Test
    void planRevisionCarriesTheCurrentDraftAndAllowsStandardizedDiagnosisNames() throws Exception {
        AtomicReference<String> requestBody = new AtomicReference<>();
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        startServer(exchange -> {
            calls.incrementAndGet();
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            PlanIntent answer = new PlanIntent("成人上感方案", "已修订", "诊断与评估：急性上呼吸道感染。",
                    List.of(new PlanIntentItem("DIAGNOSIS", "急性上呼吸道感染，未特指",
                            "成人风寒感冒推荐方案", "EXPLICIT", "核对门诊表现")), null);
            String response = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of(
                    "content", jsonCodec.write(answer))))));
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });

        PlanIntent result = new OpenAiCompatibleClinicalAiModelGateway(settings(null), jsonCodec)
                .compilePlan(new PlanInput("RHN-PLAN-COMPILER-V2", "INPUT", "成人风寒感冒推荐方案", List.of(),
                        "上一版包含血常规", "删除血常规并使用标准诊断名称"), settings(null));

        assertEquals(1, calls.get(), "标准诊断名称不必逐字出现在原始口述中");
        assertEquals("急性上呼吸道感染，未特指", result.items().getFirst().name());
        JsonNode sent = jsonCodec.readTree(requestBody.get());
        String context = sent.get("messages").get(1).get("content").asString();
        assertTrue(context.contains("上一版包含血常规"));
        assertTrue(context.contains("删除血常规并使用标准诊断名称"));
        assertTrue(sent.get("messages").get(0).get("content").asString().contains("规范、可用于 ICD-10"));
    }

    @Test
    void planCompilationRechecksAShortInputWhenTheFirstModelAnswerIsEmpty() throws Exception {
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        startServer(exchange -> {
            int call = calls.incrementAndGet();
            PlanIntent answer = call == 1
                    ? new PlanIntent("成人感冒常用方案", "", List.of())
                    : new PlanIntent("成人感冒常用方案", "待核对", List.of(
                    new PlanIntentItem("CONDITION", "成人感冒", "成人感冒", "EXPLICIT", null)));
            String response = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of(
                    "content", jsonCodec.write(answer))))));
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });

        PlanIntent result = new OpenAiCompatibleClinicalAiModelGateway(settings(null), jsonCodec)
                .compilePlan(new PlanInput("RHN-PLAN-COMPILER-V1", "INPUT", "成人感冒常用方案"), settings(null));

        assertEquals(2, calls.get());
        assertEquals("成人感冒", result.items().getFirst().name());
    }

    @Test
    void planCompilationRechecksInvalidEvidenceAndDowngradesUnsupportedItems() throws Exception {
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        AtomicReference<String> secondRequest = new AtomicReference<>();
        startServer(exchange -> {
            int call = calls.incrementAndGet();
            if (call == 2) {
                secondRequest.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            } else {
                exchange.getRequestBody().readAllBytes();
            }
            PlanIntent answer = call == 1
                    ? new PlanIntent("感冒方案", "待核对", "治疗方案：可考虑对乙酰氨基酚。", List.of(
                    new PlanIntentItem("MEDICATION", "对乙酰氨基酚片", "可考虑对乙酰氨基酚", "EXPLICIT", null)), null)
                    : new PlanIntent("感冒方案", "待核对", "治疗方案：可考虑对乙酰氨基酚。", List.of(
                    new PlanIntentItem("MEDICATION", "对乙酰氨基酚片", null, "SUGGESTED", null)), null);
            String response = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of(
                    "content", jsonCodec.write(answer))))));
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });

        var recorder = mock(ModelCallRecorder.class);
        var first = mock(ModelCallRecorder.Attempt.class);
        var second = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin("PLAN", "test-provider", "test-model")).thenReturn(first, second);
        PlanIntent result = observedGateway(settings(null), null, recorder)
                .compilePlan(new PlanInput("RHN-PLAN-COMPILER-V2", "INPUT", "成人感冒常用方案"), settings(null));

        assertEquals(2, calls.get());
        verify(recorder, times(2)).begin("PLAN", "test-provider", "test-model");
        verify(first).finish("SUCCESS");
        verify(second).finish("SUCCESS");
        assertEquals("SUGGESTED", result.items().getFirst().origin());
        assertTrue(jsonCodec.readTree(secondRequest.get()).get("messages").get(2).get("content").asString()
                .contains("无法逐字核对的原文依据"));
    }

    @Test
    void sendsMinimumPatientContextAndParsesStructuredResponse() throws Exception {
        AtomicReference<String> requestBody = new AtomicReference<>();
        AtomicReference<String> authorization = new AtomicReference<>();
        SuggestionContent modelContent = new SuggestionContent("结构化分析完成",
                new RecordDraft(null, "现病史草稿", null, null, null),
                List.of(new com.rhn.ai.api.ClinicalAssistantContracts.DiagnosisCandidate("R50.9", "发热", "PRIMARY", .8,
                        "口述发热3天，病因尚需核对")), List.of(),
                List.of("补问持续时间"), List.of(), List.of(), "模型原始声明",
                List.of(new com.rhn.ai.api.ClinicalAssistantContracts.TreatmentRecommendation("LABORATORY", null, null, null,
                        "血常规", null, "结合本次已知异常评估感染线索")));
        startServer(exchange -> {
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            String response = jsonCodec.write(Map.of(
                    "choices", List.of(Map.of("message", Map.of(
                            "content", "```json\n" + jsonCodec.write(modelContent) + "\n```"))),
                    "usage", Map.of("prompt_tokens", 120, "completion_tokens", 45, "total_tokens", 165)));
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });

        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        var gateway = new OpenAiCompatibleClinicalAiModelGateway(settings("secret-key"), jsonCodec,
                java.net.http.HttpClient.newHttpClient(), new ClinicalAiMetrics(registry));
        SuggestionContent result = gateway.analyze(request());

        assertEquals("结构化分析完成", result.summary());
        assertEquals("现病史草稿", result.recordDraft().presentIllness());
        assertEquals("口述发热3天，病因尚需核对", result.diagnosisCandidates().getFirst().rationale());
        assertEquals("结合本次已知异常评估感染线索", result.treatmentRecommendations().getFirst().rationale());
        assertEquals("Bearer secret-key", authorization.get());
        assertTrue(requestBody.get().contains("RHN-CLINICAL-ASSISTANT-V9"));
        assertTrue(requestBody.get().contains("语音转写内容"));
        var sent = jsonCodec.readTree(requestBody.get());
        var context = jsonCodec.readTree(sent.get("messages").get(1).get("content").asString());
        assertEquals("补全病历", context.get("question").asString());
        assertEquals("语音转写内容", context.get("voiceTranscript").asString());
        assertEquals("高血压病史", context.get("draft").get("medicalHistory").asString());
        assertEquals(160, context.get("draft").get("systolic").asInt());
        assertEquals("REPORT_FOLLOW_UP", context.get("receptionScene").asString());
        assertEquals("OUTPATIENT", context.get("careContext").get("setting").asString());
        assertEquals("IN_PROGRESS", context.get("careContext").get("visitPhase").asString());
        assertEquals("AFTER_CURRENT_ASSESSMENT", context.get("careContext").get("followUpScope").asString());
        var historicalCatalog = context.get("clinicalHistory").get(0).get("medications").get(0).get("catalogSnapshot");
        assertEquals("0.5g", historicalCatalog.get("preparationSpec").asString());
        assertEquals(60, historicalCatalog.get("baseQuantity").asInt());
        assertEquals(1, historicalCatalog.get("packageFactor").asInt());
        var historicalUsage = context.get("clinicalHistory").get(0).get("medications").get(0).get("usageSnapshot");
        assertEquals(400L, historicalUsage.get("routeId").asLong());
        assertEquals("ADMINISTRATION", historicalUsage.get("routeExecutionType").asString());
        assertEquals("{\"code\":\"BID\",\"frequencyCount\":2}", historicalUsage.get("frequencyRuleSnapshot").asString());
        assertEquals(10, context.get("receptionSceneContext").get("selectedReportIds").get(0).asInt());
        assertEquals(10, context.get("diagnosticReports").get(0).get("reportId").asInt());
        assertEquals("1988-08-08", context.get("patient").get("birthDate").asString());
        assertEquals(java.time.LocalDate.now(java.time.ZoneId.of("Asia/Shanghai")).toString(),
                context.get("patient").get("ageCalculationDate").asString());
        assertEquals("VALID_ON_CURRENT_DATE", context.get("patient").get("birthDateStatus").asString());
        assertEquals(38, context.get("patient").get("ageYears").asInt());
        assertEquals("38岁", context.get("patient").get("ageText").asString());
        assertEquals(java.time.LocalDate.now(java.time.ZoneId.of("Asia/Shanghai")).toString(),
                context.get("temporalContext").get("currentDate").asString());
        assertTrue(sent.get("messages").get(0).get("content").asString().contains("不得将默认既往体健或否认过敏、慢病作为已确认事实"));
        assertTrue(sent.get("messages").get(0).get("content").asString().contains("已有预设不改为缺失提示"));
        String writingPrompt = sent.get("messages").get(0).get("content").asString();
        assertTrue(writingPrompt.contains("缺失信息只写入 missingInformation"));
        assertTrue(writingPrompt.contains("整段均无依据时返回 null"));
        assertTrue(writingPrompt.contains("患者3天前出现发热，最高体温38℃。"));
        assertTrue(writingPrompt.contains("复诊触发条件"));
        assertTrue(writingPrompt.contains("患者正在本次门诊就诊"));
        assertTrue(writingPrompt.contains("已知当前危险征象写入 safetyAlerts"));
        assertTrue(writingPrompt.contains("不能把与疑似病种相关的项目全部作为常规套餐"));
        assertTrue(writingPrompt.contains("生命体征观察不默认转为收费医嘱"));
        assertFalse(writingPrompt.contains("diagnosisCandidates.rationale 留空"));
        assertTrue(writingPrompt.contains("每条 diagnosisCandidates 必须有独立的本次患者事实依据"));
        assertTrue(writingPrompt.contains("不能追加“未特指的血糖过多 [R73.9]”"));
        assertTrue(writingPrompt.contains("疑似低血糖等未证实原因只进入 differentialDiagnoses 或 safetyAlerts"));
        assertTrue(writingPrompt.contains("不作为已明确2型糖尿病常规复诊的默认套餐"));
        assertTrue(writingPrompt.contains("普通血糖化验写“葡萄糖测定”"));
        assertTrue(writingPrompt.contains("心电图必须区分普通、动态或运动试验"));
        assertTrue(writingPrompt.contains("每项只输出与目录条目一致的 type、catalogItemId"));
        assertTrue(writingPrompt.contains("不输出 rationale、usage 或重复目录名称、编码、规格"));
        assertTrue(writingPrompt.contains("diagnosisCandidates[{code,display,type,confidence,rationale}]"));
        assertTrue(writingPrompt.contains("CATALOG_TREATMENT 使用 [{type,catalogItemId}]"));
        assertTrue(writingPrompt.contains("RECORD_DIAGNOSIS 使用 [{type,name,specification,rationale,purpose?,usage?,examination?}]"));
        assertTrue(writingPrompt.contains("已有结果能覆盖本次目的时优先复用"));
        assertFalse(writingPrompt.contains("同时必须在 treatmentRecommendations"));
        assertTrue(writingPrompt.contains("没有依据时返回空数组"));
        assertTrue(writingPrompt.contains("最多12项是数量上限，不是推荐目标"));
        assertTrue(writingPrompt.contains("每项必须有独立检查目的"));
        assertTrue(writingPrompt.contains("不引用目录匹配置信度证明临床适宜性"));
        assertTrue(writingPrompt.contains("先综合医生本次录入的 question、voiceTranscript、draft 中已确认的事实与 patient"));
        assertTrue(writingPrompt.contains("未提供时间不能编造"));
        assertTrue(writingPrompt.contains("历史诊断、历史处方及历史检查不自动成为本次确诊"));
        assertTrue(writingPrompt.contains("已知禁忌或明确冲突的方向不推荐"));
        assertTrue(writingPrompt.contains("当前输入明确正在使用的药品不重复列为新增用药"));
        assertFalse(writingPrompt.contains("有有效临床输入时生成五个段落"));
        assertFalse(writingPrompt.contains("没有事实且没有既有预设时写"));
        assertTrue(requestBody.get().contains("2"));
        assertTrue(requestBody.get().contains("血常规"));
        assertTrue(requestBody.get().contains("白细胞计数"));
        assertTrue(requestBody.get().contains("12.5"));
        assertTrue(requestBody.get().contains("阿莫西林"));
        assertTrue(requestBody.get().contains("胸部CT"));
        assertTrue(requestBody.get().contains("二甲双胍"));
        assertFalse(requestBody.get().contains("测试患者"), "姓名不应发送给模型");
        assertFalse(requestBody.get().contains("13800000000"), "电话不应发送给模型");
        assertFalse(requestBody.get().contains("报告医生"), "报告作者不应发送给模型");
        assertFalse(requestBody.get().contains("external-report-1"), "外部报告标识不应发送给模型");
        assertFalse(requestBody.get().contains("digest-secret"), "报告摘要不应发送给模型");
        assertEquals(165, registry.get("rhn.ai.clinical.tokens").tag("kind", "total").summary().totalAmount());
    }

    @Test
    void rejectsNonSuccessfulProviderResponseWithoutLeakingBody() throws Exception {
        startServer(exchange -> {
            byte[] bytes = "provider-secret-error".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(503, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });

        ClinicalAiModelException error = assertThrows(ClinicalAiModelException.class,
                () -> new OpenAiCompatibleClinicalAiModelGateway(settings(null), jsonCodec).analyze(request()));
        assertEquals("模型服务返回非成功状态：503", error.getMessage());
        assertFalse(error.getMessage().contains("provider-secret-error"));
        assertEquals(ClinicalAiModelException.Reason.PROVIDER_REJECTED, error.reason());
        assertEquals(503, error.providerStatus());
    }

    @Test
    void identifiesProviderQuotaFailureInNonStreamingAndStreamingCalls() throws Exception {
        stubResponse(403, """
                {"error":{"code":"insufficient_quota","message":"private detail"},
                 "usage":{"prompt_tokens":7,"completion_tokens":0,"total_tokens":"unknown"}}
                """);
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin(any(), any(), any())).thenReturn(attempt);
        var gateway = observedGateway(settings(null), null, recorder);
        var ordinary = assertThrows(ClinicalAiModelException.class, () -> gateway.analyze(request()));
        assertEquals(ClinicalAiModelException.Reason.QUOTA_EXHAUSTED, ordinary.reason());
        var streaming = assertThrows(ClinicalAiModelException.class, () -> gateway.analyzeStreaming(request(), null, ignored -> {}));
        assertEquals(ClinicalAiModelException.Reason.QUOTA_EXHAUSTED, streaming.reason());
        assertFalse(streaming.getMessage().contains("private detail"));
        var plan = assertThrows(ClinicalAiModelException.class, () -> gateway.compilePlan(
                new PlanInput("RHN-PLAN-COMPILER-V1", "INPUT", "测试"), settings(null)));
        assertEquals(ClinicalAiModelException.Reason.QUOTA_EXHAUSTED, plan.reason());
        verify(attempt, times(3)).usage(7L, 0L, null);
        verify(attempt, times(3)).finish("FAILED");
    }

    @ParameterizedTest
    @CsvSource({"400,PROVIDER_REJECTED", "401,AUTHENTICATION", "403,AUTHENTICATION", "429,RATE_LIMIT"})
    void classifiesProviderErrorsWithoutLeakingResponse(int status, ClinicalAiModelException.Reason reason) throws Exception {
        stubResponse(status, "provider-secret-error");
        ClinicalAiModelException error = assertThrows(ClinicalAiModelException.class,
                () -> new OpenAiCompatibleClinicalAiModelGateway(settings(null), jsonCodec).analyze(request()));
        assertEquals(reason, error.reason());
        assertEquals(status, error.providerStatus());
        assertFalse(error.userMessage().contains("provider-secret-error"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"{", "null", "{\"diagnosisCandidates\":\"wrong-type\"}"})
    void rejectsInvalidStructuredContent(String content) throws Exception {
        stubResponse(200, jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of("content", content))))));
        ClinicalAiModelException error = assertThrows(ClinicalAiModelException.class,
                () -> new OpenAiCompatibleClinicalAiModelGateway(settings(null), jsonCodec).analyze(request()));
        assertEquals(ClinicalAiModelException.Reason.INVALID_RESPONSE, error.reason());
    }

    @Test
    void rejectsTruncatedOutputEvenWhenPartialContentIsValidJson() throws Exception {
        stubResponse(200, """
                {"choices":[{"finish_reason":"length","message":{"content":"{}"}}]}
                """);
        ClinicalAiModelException error = assertThrows(ClinicalAiModelException.class,
                () -> new OpenAiCompatibleClinicalAiModelGateway(settings(null), jsonCodec).analyze(request()));
        assertEquals(ClinicalAiModelException.Reason.OUTPUT_LIMIT, error.reason());
    }

    @Test
    void distinguishesTimeoutFromInvalidJson() throws Exception {
        stubResponse(200, "{}");
        var client = mock(java.net.http.HttpClient.class);
        when(client.send(any(java.net.http.HttpRequest.class), any(java.net.http.HttpResponse.BodyHandler.class)))
                .thenThrow(new java.net.http.HttpTimeoutException("sensitive provider detail"));
        ClinicalAiModelException error = assertThrows(ClinicalAiModelException.class,
                () -> new OpenAiCompatibleClinicalAiModelGateway(settings(null), jsonCodec, client).analyze(request()));
        assertEquals(ClinicalAiModelException.Reason.TIMEOUT, error.reason());
        assertFalse(error.userMessage().contains("sensitive provider detail"));
    }

    private void stubResponse(int status, String body) throws IOException {
        startServer(exchange -> {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(status, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
    }

    @Test
    void streamsDraftBeforeProviderCompletesAndStillParsesFinalContent() throws Exception {
        captureTimingLogs();
        var firstDelta = new java.util.concurrent.CountDownLatch(1);
        var body = new AtomicReference<String>();
        String json = "{\"summary\":\"合成测试摘要\",\"recordDraft\":{\"chiefComplaint\":\"测试主诉\"}}";
        startServer(exchange -> {
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            var output = exchange.getResponseBody();
            output.write(deltaFrame(json.substring(0, 16)).getBytes(StandardCharsets.UTF_8));
            output.flush();
            try {
                if (!firstDelta.await(2, java.util.concurrent.TimeUnit.SECONDS)) throw new IOException("Delta was buffered");
            } catch (InterruptedException exception) { Thread.currentThread().interrupt(); }
            output.write((deltaFrame(json.substring(16))
                    + usageFrame(Map.of("prompt_tokens", 120, "completion_tokens", 15))
                    + "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n"
                    + usageFrame(Map.of("completion_tokens", 45, "total_tokens", 165))
                    + usageFrame(Map.of("completion_tokens", 45, "total_tokens", 165))
                    + "data: [DONE]\n\n")
                    .getBytes(StandardCharsets.UTF_8));
            exchange.close();
        });
        var chunks = new StringBuilder();
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin("SUGGESTION", "test-provider", "test-model")).thenReturn(attempt);
        var result = observedGateway(settings(null), new ClinicalAiMetrics(registry), recorder)
                .analyzeStreaming(request(), settings(null), delta -> { chunks.append(delta); firstDelta.countDown(); });
        assertEquals("合成测试摘要", result.summary());
        assertEquals(json, chunks.toString());
        verify(attempt).usage(120L, 45L, 165L);
        verify(attempt).firstVisible();
        verify(attempt).finish("SUCCESS");
        assertTrue(jsonCodec.readTree(body.get()).path("stream").asBoolean());
        assertTrue(jsonCodec.readTree(body.get()).path("stream_options").path("include_usage").asBoolean());
        assertEquals(1, registry.get("rhn.ai.clinical.provider.first.visible").timer().count());
        assertEquals(1, registry.get("rhn.ai.clinical.provider.request").tag("outcome", "SUCCESS").timer().count());
        assertTokenSample(registry, "prompt", 120);
        assertTokenSample(registry, "completion", 45);
        assertTokenSample(registry, "total", 165);
        String timing = timingLogs.list.stream().map(ch.qos.logback.classic.spi.ILoggingEvent::getFormattedMessage)
                .filter(value -> value.startsWith("clinical_ai_model_timing")).findFirst().orElseThrow();
        assertTrue(timing.contains("promptTokens=120 cachedTokens=-1 completionTokens=45 totalTokens=165 reasoningTokens=-1"));
        assertTrue(timing.contains("usageReported=true"));
        assertTrue(timing.contains("completionTokensPerSecond="));
        assertFalse(timing.contains("firstContentMs=-1"));
        assertFalse(timing.contains("合成测试摘要"));
    }

    @Test
    void streamsPlanDraftBeforeProviderCompletesAndParsesReviewItems() throws Exception {
        captureTimingLogs();
        var firstDelta = new java.util.concurrent.CountDownLatch(1);
        var body = new AtomicReference<String>();
        String json = jsonCodec.write(new PlanIntent("成人上感方案", "待核对", "诊断与评估：上感待核对。",
                List.of(new PlanIntentItem("CONDITION", "成人上感", "并非用户原文", "EXPLICIT", "核对病程")), null));
        startServer(exchange -> {
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            var output = exchange.getResponseBody();
            output.write(deltaFrame(json.substring(0, 18)).getBytes(StandardCharsets.UTF_8));
            output.flush();
            try {
                if (!firstDelta.await(2, java.util.concurrent.TimeUnit.SECONDS)) throw new IOException("Delta was buffered");
            } catch (InterruptedException exception) { Thread.currentThread().interrupt(); }
            output.write((deltaFrame(json.substring(18))
                    + "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
                    .getBytes(StandardCharsets.UTF_8));
            exchange.close();
        });
        var chunks = new StringBuilder();
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        var result = new OpenAiCompatibleClinicalAiModelGateway(settings(null), jsonCodec,
                java.net.http.HttpClient.newHttpClient(), new ClinicalAiMetrics(registry))
                .compilePlanStreaming(new PlanInput("RHN-PLAN-COMPILER-V2", "INPUT", "成人上感"),
                        settings(null), delta -> { chunks.append(delta); firstDelta.countDown(); });
        assertEquals("成人上感方案", result.name());
        assertEquals("成人上感", result.items().getFirst().name());
        assertEquals("SUGGESTED", result.items().getFirst().origin());
        assertNull(result.items().getFirst().sourceQuote());
        assertEquals(json, chunks.toString());
        assertTrue(jsonCodec.readTree(body.get()).path("stream").asBoolean());
        String timing = timingLogs.list.stream().map(ch.qos.logback.classic.spi.ILoggingEvent::getFormattedMessage)
                .filter(value -> value.startsWith("clinical_ai_model_timing")).findFirst().orElseThrow();
        assertTrue(timing.contains("usageReported=false"));
        assertTrue(timing.contains("promptTokens=-1 cachedTokens=-1 completionTokens=-1 totalTokens=-1 reasoningTokens=-1"));
        assertTrue(timing.contains("completionTokensPerSecond=-1.0"));
        assertTrue(registry.find("rhn.ai.clinical.tokens").meters().isEmpty());
    }

    @Test
    void doesNotAcceptAnInterruptedStreamAsACompleteSuggestion() throws Exception {
        stubResponse(200, deltaFrame("{\"summary\":\"半成品\"}")
                + usageFrame(Map.of("prompt_tokens", 3, "completion_tokens", 0))
                + usageFrame(Map.of("prompt_tokens", 7, "total_tokens", -1))
                + usageFrame(Map.of("prompt_tokens", -1, "total_tokens", "unknown")));
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin("SUGGESTION", "test-provider", "test-model")).thenReturn(attempt);
        var error = assertThrows(ClinicalAiModelException.class, () ->
                observedGateway(settings(null), new ClinicalAiMetrics(registry), recorder)
                        .analyzeStreaming(request(), settings(null), delta -> { }));
        assertEquals(ClinicalAiModelException.Reason.INVALID_RESPONSE, error.reason());
        verify(attempt).usage(7L, 0L, null);
        verify(attempt).finish("FAILED");
        assertTokenSample(registry, "prompt", 7);
        assertTokenSample(registry, "completion", 0);
        assertNull(registry.find("rhn.ai.clinical.tokens").tag("kind", "total").summary());
    }

    @Test
    void retainsReportedUsageFromTerminalErrorFrame() throws Exception {
        String finalFrame = jsonCodec.write(Map.of("error", Map.of("code", "stream_failed"),
                "usage", Map.of("prompt_tokens", 7, "completion_tokens", 0)));
        stubResponse(200, usageFrame(Map.of("prompt_tokens", 3)) + "data: " + finalFrame + "\n\n");
        var registry = new SimpleMeterRegistry();
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin("SUGGESTION", "test-provider", "test-model")).thenReturn(attempt);

        var error = assertThrows(ClinicalAiModelException.class, () ->
                observedGateway(settings(null), new ClinicalAiMetrics(registry), recorder)
                        .analyzeStreaming(request(), settings(null), delta -> { }));

        assertEquals(ClinicalAiModelException.Reason.INVALID_RESPONSE, error.reason());
        verify(attempt).usage(7L, 0L, null);
        verify(attempt).finish("FAILED");
        assertTokenSample(registry, "prompt", 7);
        assertTokenSample(registry, "completion", 0);
        assertNull(registry.find("rhn.ai.clinical.tokens").tag("kind", "total").summary());
    }

    @Test
    void countsClientDisconnectDuringStreamingAsCancellation() throws Exception {
        stubResponse(200, deltaFrame("partial"));
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin("SUGGESTION", "test-provider", "test-model")).thenReturn(attempt);
        assertThrows(ClinicalAiModelException.class, () -> observedGateway(settings(null), null, recorder)
                .analyzeStreaming(request(), null, delta -> { throw new java.io.UncheckedIOException(new IOException()); }));
        verify(attempt).finish("CANCELLED");
    }

    @ParameterizedTest
    @CsvSource({"200,INVALID_RESPONSE", "429,RATE_LIMIT"})
    void capturesTriageUsageOnFailure(int status, ClinicalAiModelException.Reason reason) throws Exception {
        stubResponse(status, jsonCodec.write(Map.of("choices", List.of(), "usage", Map.of("prompt_tokens", 10,
                "completion_tokens", 0))));
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin("OUTPATIENT_TRIAGE", "test-provider", "test-model")).thenReturn(attempt);
        var gateway = new OpenAiCompatibleClinicalTriageAiGateway(settings(null), jsonCodec, recorder);
        var input = new ClinicalTriageAiGateway.Request("test", "", 30, null, null, null, null, null, null,
                null, null, null, null, "LEVEL_4_NON_URGENT", List.of(), List.of());
        var error = assertThrows(ClinicalAiModelException.class, () -> gateway.assess(input, settings(null)));
        assertEquals(reason, error.reason());
        verify(attempt).usage(10L, 0L, null);
        verify(attempt).finish("FAILED");
    }

    @Test
    void thinkingModeIsExplicitAndSupportsProvidersWithoutTheExtension() {
        var body = new LinkedHashMap<String, Object>();
        com.rhn.ai.application.ClinicalAiRequestOptions.applyThinkingMode(body, null);
        assertEquals(false, body.get("enable_thinking"));
        com.rhn.ai.application.ClinicalAiRequestOptions.applyThinkingMode(body, "ON");
        assertEquals(true, body.get("enable_thinking"));
        body.clear();
        com.rhn.ai.application.ClinicalAiRequestOptions.applyThinkingMode(body, "OMIT");
        assertFalse(body.containsKey("enable_thinking"));
    }

    private String deltaFrame(String delta) {
        return "data: " + jsonCodec.write(Map.of("choices", List.of(Map.of("delta", Map.of("content", delta))))) + "\n\n";
    }

    private String usageFrame(Map<String, ?> usage) {
        return "data: " + jsonCodec.write(Map.of("choices", List.of(), "usage", usage)) + "\n\n";
    }

    private void assertTokenSample(SimpleMeterRegistry registry, String kind, long expected) {
        var summary = registry.get("rhn.ai.clinical.tokens").tag("kind", kind).summary();
        assertEquals(1, summary.count(), kind);
        assertEquals((double) expected, summary.totalAmount(), kind);
    }

    @Test
    void enforcesFirstVisibleDeadlineWhenProviderStallsAfterSendingHeaders() throws Exception {
        var release = new java.util.concurrent.CountDownLatch(1);
        startServer(exchange -> {
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            exchange.getResponseBody().write(": waiting\n\n".getBytes(StandardCharsets.UTF_8));
            exchange.getResponseBody().flush();
            try { release.await(3, java.util.concurrent.TimeUnit.SECONDS); }
            catch (InterruptedException exception) { Thread.currentThread().interrupt(); }
            finally { exchange.close(); }
        });
        var active = new ClinicalAssistantSettings("MODEL", "test", "test-model", Duration.ofMinutes(30),
                settings(null).endpoint().toString(), null, Duration.ofMillis(100), Duration.ofMillis(150),
                Duration.ofMillis(600), 1200, "", "gpt-transcribe", 1024, "", "", 5,
                "", "", 100);
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin("SUGGESTION", "test", "test-model")).thenReturn(attempt);
        try {
            var error = org.junit.jupiter.api.Assertions.assertTimeoutPreemptively(Duration.ofSeconds(2), () ->
                    assertThrows(ClinicalAiModelException.class, () ->
                            observedGateway(active, null, recorder)
                                    .analyzeStreaming(request(), active, delta -> { })));
            assertEquals(ClinicalAiModelException.Reason.FIRST_VISIBLE_TIMEOUT, error.reason());
            verify(attempt).finish("TIMEOUT");
        } finally { release.countDown(); }
    }

    @ParameterizedTest
    @CsvSource({"0,RECORD_DIAGNOSIS", "20,RECORD_DIAGNOSIS", "21,RECORD_DIAGNOSIS", "50,RECORD_DIAGNOSIS", "51,RECORD_DIAGNOSIS",
            "0,PLAN_MATCH", "20,PLAN_MATCH", "21,PLAN_MATCH", "50,PLAN_MATCH", "51,PLAN_MATCH"})
    void modelHistoryBudgetReportsRealCoverageWithoutChangingDomainFacts(int count, String stage) throws Exception {
        AtomicReference<String> requestBody = new AtomicReference<>();
        var content = new SuggestionContent("历史资料待核对", new RecordDraft(null, null, null, null, null),
                List.of(), List.of(), List.of(), List.of(), List.of(), "");
        startServer(exchange -> {
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] response = jsonCodec.write(Map.of("choices", List.of(Map.of("message",
                    Map.of("content", jsonCodec.write(content)))))).getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        var base = request();
        var example = base.clinicalHistory().getFirst().medications().getFirst();
        var diagnoses = java.util.stream.LongStream.rangeClosed(1, count).mapToObj(id ->
                new OutpatientClinicalHistoryDirectory.DiagnosisFact(id, "D" + id, "历史诊断" + id, "SECONDARY")).toList();
        var medications = java.util.stream.LongStream.rangeClosed(1, count).mapToObj(id ->
                new OutpatientClinicalHistoryDirectory.MedicationFact(id, example.revision(), example.status(),
                        "M" + id, "历史用药" + id, example.doseValue(), example.doseUnit(), example.routeCode(),
                        example.frequencyCode(), example.durationValue(), example.durationUnit(), example.quantity(),
                        example.quantityUnit(), example.authoredAt(), example.catalog(), example.usage())).toList();
        var services = java.util.stream.LongStream.rangeClosed(1, count).mapToObj(id ->
                new OutpatientClinicalHistoryDirectory.ServiceFact(id, 0, "ACTIVE", "EXAMINATION", "S" + id,
                        "历史检查" + id, BigDecimal.ONE, "次", "原因", "临床说明", Instant.now())).toList();
        var history = new OutpatientClinicalHistoryDirectory.EncounterHistorySnapshot(70L, 1, Instant.now(),
                diagnoses, medications, services);
        var input = new ModelRequest(base.promptVersion(), base.question(), base.voiceTranscript(), base.draft(),
                base.resident(), base.allergies(), base.availablePlans(), base.diagnosticReports(), List.of(history),
                null, base.receptionScene(), base.receptionSceneContext(), stage, List.of(), base.temporalContext());

        new OpenAiCompatibleClinicalAiModelGateway(settings(null), jsonCodec).analyze(input);

        var messages = jsonCodec.readTree(requestBody.get()).get("messages");
        var sent = jsonCodec.readTree(messages.get(1).get("content").asString()).get("clinicalHistory").get(0);
        for (var entry : Map.of("diagnoses", 20, "medications", 50, "services", 50).entrySet()) {
            int included = Math.min(count, entry.getValue());
            assertEquals(included, sent.get(entry.getKey()).size());
            var coverage = sent.get("coverage").get(entry.getKey());
            assertEquals(count, coverage.get("total").asInt());
            assertEquals(included, coverage.get("included").asInt());
            assertEquals(count - included, coverage.get("omitted").asInt());
        }
        if (count > 0) {
            assertEquals("D" + Math.min(count, 20), sent.get("diagnoses").get(Math.min(count, 20) - 1).get("code").asString());
            assertEquals("M" + Math.min(count, 50), sent.get("medications").get(Math.min(count, 50) - 1).get("code").asString());
            assertEquals("S" + Math.min(count, 50), sent.get("services").get(Math.min(count, 50) - 1).get("code").asString());
        }
        assertTrue(messages.get(0).get("content").asString().contains("不得据此断言无其他诊断、用药或服务"));
        assertEquals(count, history.diagnoses().size());
        assertEquals(count, history.medications().size());
        assertEquals(count, history.services().size());
    }

    @Test void unavailableHistoryCannotBecomeAnEmptyModelContext() {
        var base = request();
        assertThrows(NullPointerException.class, () -> new ModelRequest(base.promptVersion(), base.question(),
                base.voiceTranscript(), base.draft(), base.resident(), base.allergies(), base.availablePlans(),
                base.diagnosticReports(), null, null));
    }

    private ClinicalAssistantSettings settings(String apiKey) {
        return new ClinicalAssistantSettings("MODEL", "test-provider", "test-model", Duration.ofMinutes(30),
                "http://127.0.0.1:" + server.getAddress().getPort() + "/v1/chat/completions", apiKey,
                Duration.ofSeconds(5), 1200, "", "gpt-transcribe", 20 * 1024 * 1024,
                "", "", 5);
    }

    @Test
    void medicationUsageDraftIsAllowedWithGuardrailsInSharedBlocksButNotForCatalogStageOrDiagnosisOnly() throws Exception {
        AtomicReference<String> requestBody = new AtomicReference<>();
        startServer(exchange -> {
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] bytes = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of(
                    "content", "{\"summary\":\"ok\"}"))))).getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        ModelRequest base = request();
        var gateway = new OpenAiCompatibleClinicalAiModelGateway(settings("secret-key"), jsonCodec);
        gateway.analyze(base, settings("secret-key"));
        String full = jsonCodec.readTree(requestBody.get()).get("messages").get(0).get("content").asString();
        gateway.analyze(new ModelRequest("RHN-TREATMENT-RECOMMENDATION-V3", null, null, base.draft(), base.resident(),
                base.allergies(), List.of(), List.of(), List.of(), null, null, null, "TREATMENT_ONLY", List.of(),
                base.temporalContext()), settings("secret-key"));
        String treatment = jsonCodec.readTree(requestBody.get()).get("messages").get(0).get("content").asString();
        gateway.analyze(new ModelRequest("RHN-DIAGNOSIS-RECOMMENDATION-V1", null, null, base.draft(), base.resident(),
                base.allergies(), List.of(), List.of(), List.of(), null, null, null, "DIAGNOSIS_ONLY", List.of(),
                base.temporalContext()), settings("secret-key"));
        String diagnosis = jsonCodec.readTree(requestBody.get()).get("messages").get(0).get("content").asString();
        for (String prompt : List.of(full, treatment)) {
            assertTrue(prompt.contains("待医生核对的预填草稿"));
            assertTrue(prompt.contains("{doseValue（数值）,doseUnit,route（给药途径中文名或常用写法）,frequency（频次中文名或 QD/BID/TID 等常用写法）,durationDays（整数）}"));
            assertTrue(prompt.contains("每个 MEDICATION 项都应尽量输出完整 usage，五个字段 doseValue/doseUnit/route/frequency/durationDays 都给全"));
            assertTrue(prompt.contains("某个字段确实没把握才省略该字段，其余字段照常给出"));
            assertTrue(prompt.contains("儿童（patient 年龄小于18岁）、孕妇/哺乳期、肝肾功能不全或需按体重/体表面积计算的药物，一律不给 usage"));
            assertTrue(prompt.contains("草药、输液、需皮试或抗菌药的用法不给 usage"));
            assertTrue(prompt.contains("durationDays 按本次适应证的常用首诊疗程给出"));
            assertTrue(prompt.contains("不输出总量、包装数量、已开立状态"));
            assertTrue(prompt.contains("检验、检查项不输出 usage"));
            assertTrue(prompt.contains("usage?"));
            assertFalse(prompt.contains("不生成剂量、疗程或已开立状态"));
            assertFalse(prompt.contains("不得自由生成药品剂量、用法或医嘱。"));
        }
        assertTrue(full.contains("只完成目录选择，不输出 rationale、usage 或重复目录名称"));
        assertFalse(diagnosis.contains("usage"));
    }

    @Test
    void purposeRuleIsInSharedBlocksForLabAndExaminationButNotForCatalogStageOrMedication() throws Exception {
        AtomicReference<String> requestBody = new AtomicReference<>();
        startServer(exchange -> {
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] bytes = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of(
                    "content", "{\"summary\":\"ok\"}"))))).getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        ModelRequest base = request();
        var gateway = new OpenAiCompatibleClinicalAiModelGateway(settings("secret-key"), jsonCodec);
        gateway.analyze(base, settings("secret-key"));
        String full = jsonCodec.readTree(requestBody.get()).get("messages").get(0).get("content").asString();
        gateway.analyze(new ModelRequest("RHN-TREATMENT-RECOMMENDATION-V3", null, null, base.draft(), base.resident(),
                base.allergies(), List.of(), List.of(), List.of(), null, null, null, "TREATMENT_ONLY", List.of(),
                base.temporalContext()), settings("secret-key"));
        String treatment = jsonCodec.readTree(requestBody.get()).get("messages").get(0).get("content").asString();
        gateway.analyze(new ModelRequest("RHN-DIAGNOSIS-RECOMMENDATION-V1", null, null, base.draft(), base.resident(),
                base.allergies(), List.of(), List.of(), List.of(), null, null, null, "DIAGNOSIS_ONLY", List.of(),
                base.temporalContext()), settings("secret-key"));
        String diagnosis = jsonCodec.readTree(requestBody.get()).get("messages").get(0).get("content").asString();
        for (String prompt : List.of(full, treatment)) {
            assertTrue(prompt.contains("LABORATORY 与 EXAMINATION 项必须输出 purpose"));
            assertTrue(prompt.contains("不超过30字"));
            assertTrue(prompt.contains("排除过敏性鼻炎的致敏原"));
            assertTrue(prompt.contains("不得重复项目名称，不得复述 rationale，不得写检查结果或编造患者事实"));
            assertTrue(prompt.contains("MEDICATION 项不输出 purpose"));
            assertTrue(prompt.contains("rationale,purpose?,usage?"));
        }
        assertTrue(full.contains("不输出 rationale、usage 或重复目录名称、编码、规格，也不输出 purpose"));
        assertTrue(full.contains("CATALOG_TREATMENT 使用 [{type,catalogItemId}]"));
        assertFalse(diagnosis.contains("purpose"));
    }

    @Test
    void modelPurposeIsCleanedForLabAndExaminationOnlyAndNeverFailsTheRecommendation() throws Exception {
        String content = "{\"summary\":\"ok\",\"treatmentRecommendations\":["
                + "{\"type\":\"MEDICATION\",\"name\":\"药\",\"purpose\":\"不应保留\"},"
                + "{\"type\":\"LABORATORY\",\"name\":\"血常规\",\"purpose\":\"  排除感染  \"},"
                + "{\"type\":\"EXAMINATION\",\"name\":\"胸片\",\"purpose\":\"" + "长".repeat(70) + "\"},"
                + "{\"type\":\"LABORATORY\",\"name\":\"CRP\",\"purpose\":[1,2]},"
                + "{\"type\":\"LABORATORY\",\"name\":\"尿常规\",\"purpose\":\"  \"}]}";
        startServer(exchange -> {
            byte[] bytes = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of(
                    "content", content))))).getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        var items = new OpenAiCompatibleClinicalAiModelGateway(settings("secret-key"), jsonCodec)
                .analyze(request(), settings("secret-key")).treatmentRecommendations();
        assertEquals(5, items.size());
        assertNull(items.get(0).purpose());
        assertEquals("排除感染", items.get(1).purpose());
        assertEquals(60, items.get(2).purpose().length());
        assertNull(items.get(3).purpose());
        assertNull(items.get(4).purpose());
    }

    @Test
    void modelUsageIsRewrittenForMedicationOnlyAndMalformedUsageNeverFailsTheRecommendation() throws Exception {
        String content = """
                {"summary":"ok","treatmentRecommendations":[
                 {"type":"MEDICATION","name":"对乙酰氨基酚片","rationale":"退热",
                  "usage":{"doseValue":"0.5","doseUnit":"g","route":"口服","frequency":"每日3次","durationDays":"3"}},
                 {"type":"MEDICATION","name":"布洛芬","usage":{"doseValue":"abc","doseUnit":5,"route":{"a":1},"frequency":"","durationDays":2.5}},
                 {"type":"MEDICATION","name":"氯雷他定","usage":"每日一次"},
                 {"type":"MEDICATION","name":"孟鲁司特","usage":{"doseValue":-1,"doseUnit":"mg","durationDays":7}},
                 {"type":"LABORATORY","name":"血常规","usage":{"doseValue":1,"doseUnit":"g","route":"口服"}},
                 {"type":"MEDICATION","name":"伪造","usageSuggestion":{"routeCode":"PO","doseValue":9}}]}
                """;
        startServer(exchange -> {
            byte[] bytes = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of(
                    "content", content))))).getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        var items = new OpenAiCompatibleClinicalAiModelGateway(settings("secret-key"), jsonCodec)
                .analyze(request(), settings("secret-key")).treatmentRecommendations();
        var first = items.get(0).usageSuggestion();
        assertEquals(new BigDecimal("0.5"), first.doseValue());
        assertEquals("g", first.doseUnit());
        assertEquals("口服", first.routeCode());           // raw wording; resolved or dropped by TreatmentUsageMapper
        assertEquals("每日3次", first.frequencyCode());
        assertEquals(3, first.durationDays());
        assertNull(items.get(1).usageSuggestion());        // every field unusable
        assertNull(items.get(2).usageSuggestion());        // wrong shape
        var partial = items.get(3).usageSuggestion();      // negative dose dropped, unit and duration survive
        assertNull(partial.doseValue());
        assertEquals(7, partial.durationDays());
        assertNull(items.get(4).usageSuggestion());        // only MEDICATION can carry usage
        assertNull(items.get(5).usageSuggestion());        // the model cannot write the server-owned field
        assertEquals(6, items.size());
    }

    private ModelRequest request() {
        var plan = new OutpatientPlanTemplateDirectory.PlanTemplateSnapshot(60L, 0, "呼吸道方案", "待核对", 3,
                List.of(), List.of(new OutpatientPlanTemplateDirectory.MedicationSnapshot(
                601L, 61L, 62L, null, "WESTERN", "AMOX", "阿莫西林", "0.25g", null,
                new BigDecimal("0.5"), "g", "PO", "BID", new BigDecimal("5"), "DAY",
                new BigDecimal("10"), "片", "饭后服用", true, false, "SALE", true, "感染待排")),
                List.of(new OutpatientPlanTemplateDirectory.ServiceSnapshot(
                        63L, "CT-CHEST", "胸部CT", "EXAMINATION", BigDecimal.ONE, "次",
                        "SALE", true, "肺部病变待排", "胸部影像学检查")));
        var history = new OutpatientClinicalHistoryDirectory.EncounterHistorySnapshot(
                70L, 1, Instant.parse("2026-08-08T08:00:00Z"), List.of(),
                List.of(new OutpatientClinicalHistoryDirectory.MedicationFact(
                        71L, 1, "ACTIVE", "METFORMIN", "二甲双胍", new BigDecimal("0.5"),
                        "g", "PO", "BID", new BigDecimal("30"), "DAY", new BigDecimal("60"),
                        "片", Instant.parse("2026-08-08T08:10:00Z"),
                        new OutpatientClinicalHistoryDirectory.MedicationCatalogFact(100L, 200L, null, "0.5g", "片",
                                new BigDecimal("60"), "片", BigDecimal.ONE, "片", null, false, false, "SALE", null),
                        new OutpatientClinicalHistoryDirectory.MedicationUsageFact(400L, "ADMINISTRATION", "RESOLVED", 500L,
                                "{\"code\":\"BID\",\"frequencyCount\":2}"))), List.of());
        return new ModelRequest("RHN-CLINICAL-ASSISTANT-V9", "补全病历", "语音转写内容",
                new Draft("头晕", "", "高血压病史", "", "", 160, 100, null, 80, 18, 98, List.of()),
                new ResidentDirectory.ResidentSnapshot(1L, "HRN001", "测试患者", "2",
                        LocalDate.of(1988, 8, 8), "13800000000", false),
                List.of(), List.of(plan), List.of(report()), List.of(history), null,
                com.rhn.ai.api.ClinicalAssistantContracts.ReceptionScene.REPORT_FOLLOW_UP,
                new com.rhn.ai.api.ClinicalAssistantContracts.ReceptionSceneContext(List.of("高血压"), List.of(10L)));
    }

    private DiagnosticReportResponse report() {
        return new DiagnosticReportResponse(10L, 1L, 20L, 30L, "LIS", "external-report-1", 1,
                null, "LABORATORY", "FINAL", "CBC", "血常规", Instant.parse("2026-09-08T08:00:00Z"),
                Instant.parse("2026-09-08T08:01:00Z"), "白细胞计数升高", "doctor-code", "报告医生",
                "SHA-256", "digest-secret", 40L, List.of(new DiagnosticReportResponse.ObservationView(
                50L, 1, "urn:loinc", "2.78", "6690-2", "白细胞计数", "FINAL", "NUMBER",
                Instant.parse("2026-09-08T07:58:00Z"), null, new BigDecimal("12.5"), null, null,
                null, "10^9/L", new BigDecimal("3.5"), new BigDecimal("9.5"), "H", "lab", "检验人员")));
    }

    @Test
    void parsesAnatomyFindingsAndToleratesNumericTargetIdsOrMalformedElements() throws Exception {
        AtomicReference<String> requestBody = new AtomicReference<>();
        startServer(exchange -> {
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            String content = """
                    {
                      "summary": "解析测试",
                      "anatomyFindings": [
                        {"targetType": "BODY", "targetId": "lungs", "polarity": "POSITIVE", "severity": "PRIMARY", "label": "右肺结节", "detail": "右肺下叶见结节6mm",
                         "laterality": "right", "subSite": "下叶", "evidence": "report", "kind": "nodule", "sizeText": "6mm"},
                        {"targetType": "DENTAL", "targetId": 16, "polarity": "POSITIVE", "severity": "SECONDARY", "label": "右上磨牙痛", "kind": [], "sizeText": 12},
                        "not-an-object"
                      ]
                    }
                    """;
            byte[] bytes = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of("content", content)))))
                    .getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });

        var gateway = new OpenAiCompatibleClinicalAiModelGateway(settings("secret-key"), jsonCodec);
        SuggestionContent parsed = gateway.analyze(request(), settings("secret-key"));

        String systemPrompt = jsonCodec.readTree(requestBody.get()).get("messages").get(0).get("content").asString();
        assertTrue(systemPrompt.contains("anatomyFindings[{targetType,targetId,polarity,severity,label,detail,laterality?,subSite?,evidence?,kind?,sizeText?}]"));
        assertEquals(2, parsed.anatomyFindings().size());
        assertEquals("lungs", parsed.anatomyFindings().get(0).targetId());
        assertEquals("POSITIVE", parsed.anatomyFindings().get(0).polarity());
        assertEquals("right", parsed.anatomyFindings().getFirst().laterality());
        assertEquals("下叶", parsed.anatomyFindings().getFirst().subSite());
        assertEquals("report", parsed.anatomyFindings().getFirst().evidence());
        assertEquals("nodule", parsed.anatomyFindings().getFirst().kind());
        assertEquals("6mm", parsed.anatomyFindings().getFirst().sizeText());
        assertNull(parsed.anatomyFindings().get(1).kind());
        assertNull(parsed.anatomyFindings().get(1).sizeText());
        assertEquals("16", parsed.anatomyFindings().get(1).targetId());
        assertEquals("DENTAL", parsed.anatomyFindings().get(1).targetType());
    }

    @ParameterizedTest
    @ValueSource(strings = { "valid", "omitted", "malformed" })
    void summarizeDialogueSendsIncrementalPayloadAndParsesStructuredItems(String hint) throws Exception {
        AtomicReference<String> requestBody = new AtomicReference<>();
        startServer(exchange -> {
            requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            var payload = new LinkedHashMap<String, Object>();
            if (hint.equals("valid")) payload.put("changeType", "REANALYZE");
            if (hint.equals("malformed")) payload.put("changeType", Map.of("text", "NO_CHANGE"));
            payload.put("items", List.of(
                    Map.of("speaker", "DOCTOR", "summary", "询问疼痛部位及是否伴麻木", "sourceTurnIds", List.of("t1")),
                    Map.of("speaker", "PATIENT", "summary", "右侧臀部疼痛放射至右下肢伴轻度麻木3～4天", "sourceTurnIds", List.of("t1"))
            ));
            String content = jsonCodec.write(payload);
            String response = jsonCodec.write(Map.of("choices", List.of(Map.of("message", Map.of("content", content)))));
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });

        var req = new com.rhn.ai.api.ClinicalAssistantContracts.DialogueSummaryRequest(
                List.of(),
                List.of(new com.rhn.ai.api.ClinicalAssistantContracts.DialogueSummaryInputTurn(
                        "t1", "UNKNOWN", "右边啊，右这屁股这里，一直到腿上脚上都胀，麻不麻？麻有一点，就这三四天", "00:24")));
        var result = new OpenAiCompatibleClinicalAiModelGateway(settings(null), jsonCodec)
                .summarizeDialogue(req, settings(null));

        assertEquals(hint.equals("valid") ? "REANALYZE" : null, result.changeType());
        assertEquals(2, result.items().size());
        assertEquals("DOCTOR", result.items().get(0).speaker());
        assertEquals("PATIENT", result.items().get(1).speaker());
        assertEquals(List.of("t1"), result.items().get(1).sourceTurnIds());
        JsonNode sent = jsonCodec.readTree(requestBody.get());
        String prompt = sent.get("messages").get(0).get("content").asString();
        assertTrue(prompt.contains("严守事实"));
        assertTrue(prompt.contains("changeType"));
        assertTrue(prompt.contains("SAFETY_REVIEW"));
        assertTrue(sent.get("messages").get(1).get("content").asString().contains("t1"));
    }

    private void startServer(com.sun.net.httpserver.HttpHandler handler) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", handler);
        server.start();
    }

    private static final class TestJsonCodec implements JsonCodec {
        private final ObjectMapper mapper = new ObjectMapper();

        @Override
        public String write(Object value) {
            return mapper.writeValueAsString(value);
        }

        @Override
        public JsonNode readTree(String value) {
            return mapper.readTree(value);
        }

        @Override
        public <T> T read(String value, Class<T> type) {
            return mapper.readValue(value, type);
        }

        @Override
        @SuppressWarnings("unchecked")
        public Map<String, Object> readObject(String value) {
            return mapper.readValue(value, LinkedHashMap.class);
        }
    }
}
