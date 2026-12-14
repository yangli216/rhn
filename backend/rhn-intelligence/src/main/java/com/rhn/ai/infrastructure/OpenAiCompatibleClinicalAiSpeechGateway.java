package com.rhn.ai.infrastructure;

import com.rhn.ai.application.ClinicalAiModelException;
import com.rhn.ai.application.ClinicalAiRequestOptions;
import com.rhn.ai.application.ClinicalAiSpeechGateway;
import com.rhn.ai.application.ClinicalAssistantSettings;
import com.rhn.ai.application.ModelCallRecorder;
import com.rhn.ai.application.SpeechCallMetadata;
import com.rhn.shared.id.GlobalIds;
import com.rhn.shared.json.JsonCodec;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.function.LongSupplier;

@Component
final class OpenAiCompatibleClinicalAiSpeechGateway implements ClinicalAiSpeechGateway {
    private final ClinicalAssistantSettings settings;
    private final JsonCodec jsonCodec;
    private final HttpClient httpClient;
    private final LongSupplier nanoTime;

    private final ModelCallRecorder recorder;

    @Autowired
    OpenAiCompatibleClinicalAiSpeechGateway(ClinicalAssistantSettings settings, JsonCodec jsonCodec, ModelCallRecorder recorder) {
        this(settings, jsonCodec, HttpClient.newBuilder().connectTimeout(settings.requestTimeout()).build(), System::nanoTime, recorder);
    }

    OpenAiCompatibleClinicalAiSpeechGateway(ClinicalAssistantSettings settings, JsonCodec jsonCodec) {
        this(settings, jsonCodec, ModelCallRecorder.noop());
    }

    OpenAiCompatibleClinicalAiSpeechGateway(ClinicalAssistantSettings settings, JsonCodec jsonCodec,
                                             HttpClient httpClient) {
        this(settings, jsonCodec, httpClient, System::nanoTime);
    }

    OpenAiCompatibleClinicalAiSpeechGateway(ClinicalAssistantSettings settings, JsonCodec jsonCodec,
                                             HttpClient httpClient, LongSupplier nanoTime) {
        this(settings, jsonCodec, httpClient, nanoTime, ModelCallRecorder.noop());
    }

    OpenAiCompatibleClinicalAiSpeechGateway(ClinicalAssistantSettings settings, JsonCodec jsonCodec,
                                             HttpClient httpClient, LongSupplier nanoTime, ModelCallRecorder recorder) {
        this.recorder = recorder;
        this.settings = settings;
        this.jsonCodec = jsonCodec;
        this.httpClient = httpClient;
        this.nanoTime = nanoTime;
    }

    @Override
    public String transcribe(SpeechRequest request, ClinicalAssistantSettings runtimeSettings) {
        ClinicalAssistantSettings active = runtimeSettings == null ? settings : runtimeSettings;
        if (!active.speechAvailable()) throw new ClinicalAiModelException("语音转写服务配置不完整");

        if (ClinicalAiRequestOptions.usesQwenAudioSpeech(active.speechEndpoint(), active.speechModel())
                || ClinicalAiRequestOptions.isQwenAudioStreamingModel(active.speechModel())) {
            return transcribeQwenAudio(request, active);
        }
        if (active.speechEndpoint().getPath().endsWith("/chat/completions")
                && active.speechModel().toLowerCase(java.util.Locale.ROOT).startsWith("qwen3-asr-flash")) {
            return transcribeQwen(request, active);
        }
        if (ClinicalAiRequestOptions.usesDashScopeSpeech(active.speechEndpoint(), active.speechModel())) {
            return transcribeDashScope(request, active);
        }
        return transcribeOpenAi(request, active);
    }

    private String transcribeQwen(SpeechRequest request, ClinicalAssistantSettings active) {
        String mime = request.contentType().split(";", 2)[0].trim();
        String data = "data:" + mime + ";base64," + java.util.Base64.getEncoder().encodeToString(request.audio());
        String body = jsonCodec.write(Map.of(
                "model", active.speechModel(),
                "messages", List.of(Map.of("role", "user", "content", List.of(
                        Map.of("type", "input_audio", "input_audio", Map.of("data", data))))),
                "stream", false, "asr_options", Map.of("enable_itn", true)));
        URI targetEndpoint = active.speechEndpoint();
        if ("ws".equalsIgnoreCase(targetEndpoint.getScheme()) || "wss".equalsIgnoreCase(targetEndpoint.getScheme())) {
            String httpScheme = "ws".equalsIgnoreCase(targetEndpoint.getScheme()) ? "http" : "https";
            String portPart = targetEndpoint.getPort() == -1 ? "" : ":" + targetEndpoint.getPort();
            targetEndpoint = URI.create(httpScheme + "://" + targetEndpoint.getHost() + portPart
                    + "/api/v1/services/aigc/multimodal-generation/generation");
        }
        HttpRequest.Builder builder = HttpRequest.newBuilder(targetEndpoint)
                .timeout(active.requestTimeout()).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
        if (active.apiKey() != null) builder.header("Authorization", "Bearer " + active.apiKey());
        return readQwen(builder.build(), active, false);
    }

    private String transcribeQwenAudio(SpeechRequest request, ClinicalAssistantSettings active) {
        String mime = request.contentType().split(";", 2)[0].trim();
        String format = switch (mime) {
            case "audio/wav", "audio/x-wav" -> "wav";
            case "audio/mpeg" -> "mp3";
            case "audio/mp4" -> "mp4";
            case "audio/m4a", "audio/x-m4a" -> "m4a";
            default -> "webm";
        };
        String data = "data:" + mime + ";base64," + java.util.Base64.getEncoder().encodeToString(request.audio());
        String batchModel = ClinicalAiRequestOptions.resolveBatchQwenAudioModel(active.speechModel());
        String body = jsonCodec.write(Map.of("model", batchModel,
                "input", Map.of("messages", List.of(Map.of("role", "user", "content", List.of(
                        Map.of("type", "input_audio", "input_audio", Map.of("data", data)))))),
                "parameters", Map.of("format", format)));
        URI targetEndpoint = active.speechEndpoint();
        if ("ws".equalsIgnoreCase(targetEndpoint.getScheme()) || "wss".equalsIgnoreCase(targetEndpoint.getScheme())) {
            String httpScheme = "ws".equalsIgnoreCase(targetEndpoint.getScheme()) ? "http" : "https";
            String portPart = targetEndpoint.getPort() == -1 ? "" : ":" + targetEndpoint.getPort();
            targetEndpoint = URI.create(httpScheme + "://" + targetEndpoint.getHost() + portPart
                    + "/api/v1/services/aigc/multimodal-generation/generation");
        }
        HttpRequest.Builder builder = HttpRequest.newBuilder(targetEndpoint)
                .timeout(active.requestTimeout()).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
        if (active.apiKey() != null) builder.header("Authorization", "Bearer " + active.apiKey());
        return readQwen(builder.build(), active, true);
    }

    private String readQwen(HttpRequest request, ClinicalAssistantSettings active, boolean nativeFormat) {
        try {
            return sendTranscription(request, active, active.speechModel(), (response, attempt) -> {
                requireQwenSuccess(response, attempt);
                JsonNode root = jsonCodec.readTree(response.body());
                SpeechCallMetadata.recordUsage(attempt, root.path("usage"));
                String text = nativeFormat ? root.path("output").path("text").asString("")
                        : root.path("choices").path(0).path("message").path("content").asString("");
                if (nativeFormat && text.isBlank()) text = root.path("text").asString("");
                if (text.isBlank()) throw new ClinicalAiModelException(ClinicalAiModelException.Reason.INVALID_RESPONSE, null, "语音转写服务未返回文本", null);
                return text.trim();
            });
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ClinicalAiModelException(ClinicalAiModelException.Reason.INTERRUPTED, null, "语音转写请求被中断", exception);
        } catch (IOException exception) {
            throw new ClinicalAiModelException(ClinicalAiModelException.Reason.CONNECTION, null, "语音转写服务调用失败", exception);
        }
    }

    private JsonNode readErrorUsage(HttpResponse<String> response, ModelCallRecorder.Attempt attempt) {
        JsonNode root = ModelProviderCall.readErrorBody(jsonCodec, response.body());
        if (root != null) SpeechCallMetadata.recordUsage(attempt, root.path("usage"));
        return root;
    }

    private void requireQwenSuccess(HttpResponse<String> response, ModelCallRecorder.Attempt attempt) {
        if (response.statusCode() >= 200 && response.statusCode() < 300) return;
        readErrorUsage(response, attempt);
        String code = providerErrorCode(response);
        if ("insufficient_quota".equalsIgnoreCase(code)) {
            throw new ClinicalAiModelException(ClinicalAiModelException.Reason.QUOTA_EXHAUSTED,
                    response.statusCode(), "语音服务额度已用尽", null);
        }
        throw new ClinicalAiModelException(ClinicalAiModelException.Reason.PROVIDER_REJECTED, response.statusCode(),
                code, "语音转写服务返回非成功状态：" + response.statusCode(), null);
    }

    /** Upstream error identifier only (never the message); null when absent or not a short identifier. */
    private String providerErrorCode(HttpResponse<String> response) {
        try {
            JsonNode root = jsonCodec.readTree(response.body());
            return ClinicalAiModelException.safeProviderCode(
                    root.path("error").path("code").asString(root.path("code").asString("")));
        } catch (RuntimeException ignored) {
            return null; // Do not expose provider response.
        }
    }

    private String transcribeDashScope(SpeechRequest request, ClinicalAssistantSettings active) {
        long started = nanoTime.getAsLong();
        java.net.URI endpoint = active.speechEndpoint();
        String model = active.speechModel();
        if ("qwen3-asr-flash".equalsIgnoreCase(model)) {
            model = "qwen3-asr-flash-filetrans";
        }
        String mime = request.contentType();
        if (mime != null && mime.contains(";")) {
            mime = mime.substring(0, mime.indexOf(';')).trim();
        }
        if (mime == null || mime.isBlank()) mime = "audio/wav";
        String dataUrl = "data:" + mime + ";base64," + java.util.Base64.getEncoder().encodeToString(request.audio());

        // 1. 提交异步转写任务
        String jsonPayload = String.format(java.util.Locale.ROOT,
                "{\"model\":\"%s\",\"input\":{\"file_url\":\"%s\"},\"parameters\":{\"enable_words\":false}}",
                model, dataUrl);

        HttpRequest.Builder submitBuilder = HttpRequest.newBuilder(endpoint)
                .timeout(remainingTimeout(active, started))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .header("X-DashScope-Async", "enable")
                .POST(HttpRequest.BodyPublishers.ofString(jsonPayload, StandardCharsets.UTF_8));
        if (active.apiKey() != null && !active.apiKey().isBlank()) {
            submitBuilder.header("Authorization", "Bearer " + active.apiKey().trim());
        }

        try {
            return sendTranscription(submitBuilder.build(), active, model, (response, attempt) -> {
                String taskId = readDashScopeTaskId(response, attempt);
                return awaitDashScopeTranscription(endpoint, taskId, active, started, attempt);
            });
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ClinicalAiModelException(ClinicalAiModelException.Reason.INTERRUPTED, null, "DashScope 语音转写请求被中断", exception);
        } catch (IOException | RuntimeException exception) {
            if (exception instanceof ClinicalAiModelException modelException) throw modelException;
            throw new ClinicalAiModelException("DashScope 语音转写服务调用或结果解析失败", exception);
        }
    }

    private String readDashScopeTaskId(HttpResponse<String> submitResponse, ModelCallRecorder.Attempt attempt) {
        if (submitResponse.statusCode() < 200 || submitResponse.statusCode() >= 300) {
            readErrorUsage(submitResponse, attempt);
            throw new ClinicalAiModelException(ClinicalAiModelException.Reason.PROVIDER_REJECTED, submitResponse.statusCode(), "DashScope 语音服务提交失败 (HTTP " + submitResponse.statusCode() + ")", null);
        }
        JsonNode submitNode = jsonCodec.readTree(submitResponse.body());
        if (submitNode != null) SpeechCallMetadata.recordUsage(attempt, submitNode.path("usage"));
        JsonNode outputNode = submitNode == null ? null : submitNode.get("output");
        String taskId = outputNode == null || outputNode.get("task_id") == null ? null : outputNode.get("task_id").asString();
        if (taskId == null || taskId.isBlank()) {
            throw new ClinicalAiModelException("DashScope 语音服务未返回 task_id");
        }
        return taskId;
    }

    private String awaitDashScopeTranscription(java.net.URI endpoint, String taskId,
                                               ClinicalAssistantSettings active, long started, ModelCallRecorder.Attempt attempt) throws IOException, InterruptedException {
        // 2. 轮询任务状态
        String taskBase = endpoint.getScheme() + "://" + endpoint.getAuthority();
        if (endpoint.getPath() != null && endpoint.getPath().contains("/api/v1")) {
            taskBase += "/api/v1/tasks/";
        } else {
            taskBase += "/tasks/";
        }
        java.net.URI taskUri = java.net.URI.create(taskBase + taskId);
        while (true) {
            Duration remaining = remainingTimeout(active, started);
            Thread.sleep(remaining.compareTo(Duration.ofMillis(500)) < 0 ? remaining : Duration.ofMillis(500));
            HttpRequest.Builder taskBuilder = HttpRequest.newBuilder(taskUri)
                    .timeout(remainingTimeout(active, started))
                    .header("Accept", "application/json");
            if (active.apiKey() != null && !active.apiKey().isBlank()) {
                taskBuilder.header("Authorization", "Bearer " + active.apiKey().trim());
            }
            HttpResponse<String> taskResponse = httpClient.send(taskBuilder.build(), HttpResponse.BodyHandlers.ofString());
            remainingTimeout(active, started);
            if (taskResponse.statusCode() >= 200 && taskResponse.statusCode() < 300) {
                JsonNode taskNode = jsonCodec.readTree(taskResponse.body());
                if (taskNode != null) SpeechCallMetadata.recordUsage(attempt, taskNode.path("usage"));
                JsonNode taskOutput = taskNode == null ? null : taskNode.get("output");
                String status = taskOutput == null || taskOutput.get("task_status") == null ? "" : taskOutput.get("task_status").asString();
                if ("SUCCEEDED".equalsIgnoreCase(status)) {
                    return readDashScopeTranscription(taskOutput, active, started, attempt);
                } else if ("FAILED".equalsIgnoreCase(status)) {
                    throw new ClinicalAiModelException("DashScope 语音识别任务失败");
                }
            } else {
                readErrorUsage(taskResponse, attempt);
            }
        }
    }

    private Duration remainingTimeout(ClinicalAssistantSettings active, long started) {
        long remaining = active.requestTimeout().toNanos() - (nanoTime.getAsLong() - started);
        if (remaining <= 0) {
            throw new ClinicalAiModelException(ClinicalAiModelException.Reason.TIMEOUT, null, "DashScope 语音转写超时 (" + active.requestTimeout().toSeconds() + " 秒)", null);
        }
        return Duration.ofNanos(remaining);
    }

    private String readDashScopeTranscription(JsonNode taskOutput, ClinicalAssistantSettings active,
                                              long started, ModelCallRecorder.Attempt attempt) throws IOException, InterruptedException {
        // 提取 transcription_url 并下载结果
        String transUrl = null;
        if (taskOutput.get("results") != null && taskOutput.get("results").isArray() && taskOutput.get("results").size() > 0) {
            transUrl = taskOutput.get("results").get(0).path("transcription_url").asString(null);
        } else if (taskOutput.get("result") != null) {
            transUrl = taskOutput.get("result").path("transcription_url").asString(null);
        }
        if (transUrl != null && !transUrl.isBlank()) {
            HttpRequest fetchReq = HttpRequest.newBuilder(java.net.URI.create(transUrl))
                    .timeout(remainingTimeout(active, started))
                    .GET()
                    .build();
            HttpResponse<String> fileResp = httpClient.send(fetchReq, HttpResponse.BodyHandlers.ofString());
            remainingTimeout(active, started);
            JsonNode fileNode = jsonCodec.readTree(fileResp.body());
            if (fileNode != null) SpeechCallMetadata.recordUsage(attempt, fileNode.path("usage"));
            if (fileNode != null && fileNode.get("transcripts") != null && fileNode.get("transcripts").isArray() && fileNode.get("transcripts").size() > 0) {
                String text = fileNode.get("transcripts").get(0).path("text").asString("");
                if (!text.isBlank()) return text.trim();
            }
        }
        throw new ClinicalAiModelException(ClinicalAiModelException.Reason.INVALID_RESPONSE, null, "DashScope 语音转写成功但未获取到有效文本内容", null);
    }

    private String transcribeOpenAi(SpeechRequest request, ClinicalAssistantSettings active) {
        String boundary = "rhn-" + Long.toUnsignedString(GlobalIds.next(), 36);
        byte[] prefix = ("--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"model\"\r\n\r\n" + active.speechModel() + "\r\n"
                + "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"language\"\r\n\r\n" + request.languageHint() + "\r\n"
                + "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"prompt\"\r\n\r\n"
                + "基层门诊临床口述，忠实转写，不补充未说出的症状、阴性发现、诊断或治疗。\r\n"
                + "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"file\"; filename=\"" + request.fileName() + "\"\r\n"
                + "Content-Type: " + request.contentType() + "\r\n\r\n").getBytes(StandardCharsets.UTF_8);
        byte[] suffix = ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);
        URI targetEndpoint = active.speechEndpoint();
        if ("ws".equalsIgnoreCase(targetEndpoint.getScheme()) || "wss".equalsIgnoreCase(targetEndpoint.getScheme())) {
            String httpScheme = "ws".equalsIgnoreCase(targetEndpoint.getScheme()) ? "http" : "https";
            String portPart = targetEndpoint.getPort() == -1 ? "" : ":" + targetEndpoint.getPort();
            targetEndpoint = URI.create(httpScheme + "://" + targetEndpoint.getHost() + portPart
                    + "/api/v1/services/aigc/multimodal-generation/generation");
        }
        HttpRequest.Builder builder = HttpRequest.newBuilder(targetEndpoint)
                .timeout(active.requestTimeout())
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArrays(List.of(prefix, request.audio(), suffix)));
        if (active.apiKey() != null) builder.header("Authorization", "Bearer " + active.apiKey());
        try {
            return sendTranscription(builder.build(), active, active.speechModel(), (response, attempt) -> {
                if (response.statusCode() < 200 || response.statusCode() >= 300) {
                    readErrorUsage(response, attempt);
                    throw new ClinicalAiModelException(ClinicalAiModelException.Reason.PROVIDER_REJECTED, response.statusCode(), providerErrorCode(response), "语音转写服务返回非成功状态：" + response.statusCode(), null);
                }
                JsonNode root = jsonCodec.readTree(response.body());
                if (root != null) SpeechCallMetadata.recordUsage(attempt, root.path("usage"));
                String text = root == null || root.get("text") == null ? null : root.get("text").asString();
                if (text == null || text.isBlank()) throw new ClinicalAiModelException(ClinicalAiModelException.Reason.INVALID_RESPONSE, null, "语音转写服务未返回文本", null);
                return text.trim();
            });
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ClinicalAiModelException(ClinicalAiModelException.Reason.INTERRUPTED, null, "语音转写请求被中断", exception);
        } catch (IOException | RuntimeException exception) {
            if (exception instanceof ClinicalAiModelException modelException) throw modelException;
            throw new ClinicalAiModelException("语音转写服务调用或结果解析失败", exception);
        }
    }

    @FunctionalInterface
    private interface TranscriptionReader {
        String read(HttpResponse<String> response, ModelCallRecorder.Attempt attempt) throws IOException, InterruptedException;
    }

    private String sendTranscription(HttpRequest request, ClinicalAssistantSettings active, String model,
                                     TranscriptionReader reader) throws IOException, InterruptedException {
        ModelCallRecorder.Attempt attempt = recorder.begin("SPEECH_TRANSCRIPTION", active.provider(), model);
        try {
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            String text = reader.read(response, attempt);
            attempt.firstVisible();
            attempt.finish("SUCCESS");
            return text;
        } catch (IOException | InterruptedException | RuntimeException failure) {
            attempt.finish(SpeechCallMetadata.failureOutcome(failure));
            throw failure;
        }
    }

    String transcribe(SpeechRequest request) {
        return transcribe(request, settings);
    }
}
