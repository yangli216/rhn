package com.rhn.ai.infrastructure;

import com.rhn.ai.application.DecisionModelGateway;
import com.rhn.ai.application.DecisionModelSettings;
import com.rhn.ai.application.DecisionProvider;
import com.rhn.ai.application.ClinicalAiMetrics;
import com.rhn.ai.application.ClinicalTriageDecisionService;
import com.rhn.ai.application.DecisionScene;
import com.rhn.ai.application.ModelCallRecorder;
import com.rhn.ai.application.RecordQualityDecisionService;
import com.rhn.ai.application.TreatmentCatalogDecisionService;
import com.rhn.shared.json.JsonCodec;
import org.springframework.stereotype.Component;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import static com.rhn.shared.api.BusinessErrors.badRequest;

@Component
public class SystemOneDecisionModelGateway implements DecisionModelGateway {
    private final JsonCodec json;
    private final ClinicalAiMetrics metrics;
    private final ModelCallRecorder recorder;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    public SystemOneDecisionModelGateway(JsonCodec json, ClinicalAiMetrics metrics) {
        this(json, metrics, ModelCallRecorder.noop());
    }

    @org.springframework.beans.factory.annotation.Autowired
    public SystemOneDecisionModelGateway(JsonCodec json, ClinicalAiMetrics metrics, ModelCallRecorder recorder) {
        this.json = json;
        this.metrics = metrics;
        this.recorder = recorder;
    }

    public Result decide(Request input, DecisionModelSettings settings) {
        if (!settings.ready()) throw badRequest("DECISION_NOT_READY", "决策模型地址、模型或独立 API Key 未配置完整。");
        if (settings.provider() == DecisionProvider.LINGDT && input.questions().size() > 32)
            throw badRequest("DECISION_QUESTION_LIMIT", "LingDT 单次最多支持 32 个决策问题，已保留原有流程。");
        var questions = new LinkedHashMap<String, Object>();
        for (var question : input.questions()) {
            if (question.criteria().size() < 2 || question.criteria().size() > 255
                    || questions.containsKey(question.id())) throw badRequest("DECISION_INPUT_INVALID", "决策问题或候选数量不合法。");
            questions.put(question.id(), Map.of("type", "choice", "instructions", question.instructions(), "criteria", question.criteria()));
        }
        if (questions.isEmpty()) throw badRequest("DECISION_INPUT_INVALID", "决策问题不能为空。");
        String traceId = com.rhn.shared.id.GlobalIds.external(com.rhn.shared.id.GlobalIds.next());
        String body = json.write(Map.of("model", settings.model(), "state", input.state(), "questions", questions));
        // Conservative byte bound, not a tokenizer: leave headroom inside LingDT's 16K context.
        if (settings.provider() == DecisionProvider.LINGDT && body.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 16_000)
            throw badRequest("DECISION_INPUT_TOO_LARGE", "LingDT 决策输入超过试用长度上限，已保留原有流程。");
        var request = HttpRequest.newBuilder(settings.endpoint()).timeout(settings.timeout())
                .header("Content-Type", "application/json").header("Authorization", "Bearer " + settings.apiKey())
                .header("X-RHN-Decision-Version", input.version())
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
        long start = System.nanoTime();
        String outcome = "FAILED";
        var callRecorder = Request.CONFIGURATION_PROBE_VERSION.equals(input.version()) ? ModelCallRecorder.noop() : recorder;
        var attempt = callRecorder.begin(feature(input.version()), settings.provider().metricName(), settings.model());
        String factOutcome = "FAILED";
        try {
            var response = client.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                recordUsage(attempt, ModelProviderCall.readErrorBody(json, response.body()));
                throw badRequest("DECISION_PROVIDER_FAILED", "决策服务调用失败（HTTP " + response.statusCode() + "）。");
            }
            var root = json.readStrictTree(response.body());
            recordUsage(attempt, root);
            if (settings.provider() == DecisionProvider.LINGDT && root.has("errorCode")
                    && !"0".equals(root.path("errorCode").asString()))
                throw badRequest("DECISION_PROVIDER_REJECTED", "决策供应商未完成本次判断。");
            if (!root.path("answers").isObject() || root.path("answers").size() != input.questions().size()) throw invalidOutput();
            var answers = new LinkedHashMap<String, ChoiceAnswer>();
            for (var question : input.questions()) {
                var answer = root.path("answers").path(question.id());
                String choice = answer.path("choice").asString("");
                double confidence = answer.path("confidence").asDouble(-1);
                var distribution = answer.path("probabilities");
                if (!"choice".equals(answer.path("type").asString()) || !question.criteria().containsKey(choice)
                        || !answer.path("confidence").isNumber() || !probability(confidence)
                        || !distribution.isObject() || distribution.size() != question.criteria().size())
                    throw invalidOutput();
                var probabilities = new LinkedHashMap<String, Double>();
                for (String key : question.criteria().keySet()) {
                    var node = distribution.path(key);
                    double value = node.asDouble(-1);
                    if (!node.isNumber() || !probability(value)) throw invalidOutput();
                    probabilities.put(key, value);
                }
                double sum = probabilities.values().stream().mapToDouble(Double::doubleValue).sum();
                double max = probabilities.values().stream().mapToDouble(Double::doubleValue).max().orElse(0);
                if (Math.abs(sum - 1) > 0.01 || probabilities.get(choice) + 0.000001 < max) throw invalidOutput();
                answers.put(question.id(), new ChoiceAnswer(choice, probabilities, confidence));
            }
            String model = root.path("model").asString("");
            if (model.isBlank() || model.length() > 200) throw invalidOutput();
            outcome = "COMPLETED";
            metrics.recordProviderTokens(settings.provider().metricName(), model, "input", root.path("usage").path("input_tokens").asLong(-1));
            factOutcome = "SUCCESS";
            return new Result(traceId, model, answers, (System.nanoTime() - start) / 1_000_000);
        } catch (InterruptedException e) {
            factOutcome = "CANCELLED";
            Thread.currentThread().interrupt();
            throw badRequest("DECISION_INTERRUPTED", "决策模型请求已中断。");
        } catch (java.io.IOException e) {
            if (e instanceof HttpTimeoutException) factOutcome = "TIMEOUT";
            throw badRequest("DECISION_CONNECTION", "决策模型连接失败或超时。");
        } finally {
            attempt.finish(factOutcome);
            metrics.recordProviderRequest(settings.provider().metricName(), settings.model(), input.version(), "CHOICE", outcome, System.nanoTime() - start);
        }
    }

    private static void recordUsage(ModelCallRecorder.Attempt attempt, tools.jackson.databind.JsonNode response) {
        if (response == null) return;
        var usage = response.path("usage");
        attempt.usage(ModelProviderCall.count(usage.path("input_tokens")), ModelProviderCall.count(usage.path("output_tokens")),
                ModelProviderCall.count(usage.path("total_tokens")));
    }

    private static String feature(String version) {
        if (ClinicalTriageDecisionService.VERSION.equals(version)) return DecisionScene.OUTPATIENT_TRIAGE.name();
        if (RecordQualityDecisionService.VERSION.equals(version)) return DecisionScene.RECORD_QUALITY.name();
        for (DecisionScene scene : DecisionScene.values()) {
            if ((TreatmentCatalogDecisionService.VERSION + ":" + scene.name()).equals(version)) return scene.name();
        }
        return "SYSTEM_ONE_DECISION";
    }

    private static boolean probability(double value) { return Double.isFinite(value) && value >= 0 && value <= 1; }
    private static RuntimeException invalidOutput() { return badRequest("DECISION_OUTPUT_INVALID", "决策模型返回格式或候选不合法。"); }
}
