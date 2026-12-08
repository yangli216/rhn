package com.rhn.ai.application;

import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static com.rhn.shared.api.BusinessErrors.badRequest;

@Component
class HttpPrintTemplateAiModelGateway implements PrintTemplateAiModelGateway {
    private final ClinicalAiRuntimePolicy policy;
    private final ExecutionContextProvider contexts;
    private final JsonCodec json;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    HttpPrintTemplateAiModelGateway(ClinicalAiRuntimePolicy policy, ExecutionContextProvider contexts, JsonCodec json) {
        this.policy = policy;
        this.contexts = contexts;
        this.json = json;
    }

    @Override
    public ModelCapabilities capabilities() {
        ExecutionContext ctx = contexts.requireCurrent();
        ClinicalAssistantSettings settings = policy.current(ctx);
        boolean available = settings.mode() == ClinicalAssistantSettings.Mode.MODEL && settings.availableFor(ctx);
        if (!available) {
            return new ModelCapabilities(false, false, null,
                    "AI 模型服务尚未启用，可在 AI 助理配置中开启，或继续使用外部智能体资料导出与人工设计");
        }
        return new ModelCapabilities(true, true, settings.model(), "支持文字与参考图生成打印模板");
    }

    @Override
    public String completeJson(String systemPrompt, String userContent, String promptVersion) {
        ExecutionContext ctx = contexts.requireCurrent();
        ClinicalAssistantSettings settings = requireAvailable(ctx);
        List<Map<String, Object>> messages = List.of(
                Map.of("role", "system", "content", systemPrompt),
                Map.of("role", "user", "content", userContent)
        );
        return invoke(settings, messages, promptVersion, false);
    }

    @Override
    public String completeVisionJson(String systemPrompt, String userText, String imageMimeType,
                                     String imageBase64, String promptVersion) {
        ExecutionContext ctx = contexts.requireCurrent();
        ClinicalAssistantSettings settings = requireAvailable(ctx);
        List<Map<String, Object>> userParts = List.of(
                Map.of("type", "text", "text", userText),
                Map.of("type", "image_url", "image_url", Map.of("url", "data:" + imageMimeType + ";base64," + imageBase64))
        );
        List<Map<String, Object>> messages = List.of(
                Map.of("role", "system", "content", systemPrompt),
                Map.of("role", "user", "content", userParts)
        );
        return invoke(settings, messages, promptVersion, true);
    }

    private String invoke(ClinicalAssistantSettings settings, List<Map<String, Object>> messages,
                          String promptVersion, boolean multimodal) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", settings.model());
        body.put("temperature", 0.1);
        body.put("max_tokens", Math.min(8192, Math.max(4096, settings.maxOutputTokens())));
        body.put("response_format", Map.of("type", "json_object"));
        body.put("messages", messages);
        ClinicalAiRequestOptions.applyThinkingMode(body, settings.thinkingMode());

        HttpRequest.Builder request = HttpRequest.newBuilder(settings.endpoint())
                .timeout(settings.requestTimeout())
                .header("Content-Type", "application/json")
                .header("X-RHN-Prompt-Version", promptVersion)
                .POST(HttpRequest.BodyPublishers.ofString(json.write(body)));
        if (settings.apiKey() != null) {
            request.header("Authorization", "Bearer " + settings.apiKey());
        }
        try {
            HttpResponse<String> response = client.send(request.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                String detail = extractProviderError(response.body());
                if (isMultimodalUnsupported(multimodal, response.statusCode(), detail)) {
                    throw badRequest("PRINT_AI_MULTIMODAL_UNSUPPORTED",
                            "当前配置的模型不支持图片理解，请在 AI 助理配置中切换支持多模态识图的模型，或改用文字描述生成");
                }
                throw badRequest("PRINT_AI_PROVIDER_ERROR",
                        "打印模板 AI 服务调用失败（HTTP " + response.statusCode()
                                + (detail.isBlank() ? "" : "：" + detail) + "），请检查模型配置后重试");
            }
            var choice = json.readTree(response.body()).path("choices").path(0);
            if ("length".equals(choice.path("finish_reason").asString())) {
                throw badRequest("PRINT_AI_OUTPUT_TRUNCATED", "AI 输出因长度上限被截断，请精简需求后重试");
            }
            String content = choice.path("message").path("content").asString("").trim();
            if (content.isBlank()) {
                throw badRequest("PRINT_AI_OUTPUT_INVALID", "AI 未返回有效的模板 JSON 内容，请重试");
            }
            return content.replaceFirst("^```(?:json)?\\s*", "").replaceFirst("\\s*```$", "").trim();
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw badRequest("PRINT_AI_INTERRUPTED", "打印模板 AI 生成已中断，请重试");
        } catch (IOException exception) {
            throw badRequest("PRINT_AI_CONNECTION_ERROR", "AI 服务连接失败或超时，请稍后重试");
        }
    }

    private ClinicalAssistantSettings requireAvailable(ExecutionContext ctx) {
        ClinicalAssistantSettings settings = policy.current(ctx);
        if (settings.mode() != ClinicalAssistantSettings.Mode.MODEL || !settings.availableFor(ctx)) {
            throw badRequest("PRINT_AI_UNAVAILABLE", "打印模板 AI 尚未启用，请在 AI 助理配置中启用模型服务");
        }
        return settings;
    }

    private String extractProviderError(String body) {
        if (body == null || body.isBlank()) return "";
        String msg = "";
        try {
            var root = json.readTree(body);
            msg = root.path("error").path("message").asString("").trim();
            if (msg.isBlank()) {
                msg = root.path("message").asString("").trim();
            }
        } catch (RuntimeException ignored) {
            msg = "";
        }
        if (msg.isBlank()) return "";
        String singleLine = msg.replaceAll("\\s+", " ").trim();
        return singleLine.length() > 120 ? singleLine.substring(0, 120) + "…" : singleLine;
    }

    private static boolean isMultimodalUnsupported(boolean multimodal, int statusCode, String providerError) {
        if (!multimodal || providerError == null || providerError.isBlank()) return false;
        if (statusCode != 400 && statusCode != 422) return false;
        String lower = providerError.toLowerCase(Locale.ROOT);
        boolean mentionsVision = lower.contains("image") || lower.contains("vision") || lower.contains("multimodal")
                || lower.contains("多模态") || lower.contains("图片") || lower.contains("图像");
        boolean mentionsUnsupported = lower.contains("not support") || lower.contains("unsupported")
                || lower.contains("does not support") || lower.contains("not_support")
                || lower.contains("unknown variant") || lower.contains("不支持");
        return mentionsVision && mentionsUnsupported;
    }
}
