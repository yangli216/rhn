package com.rhn.ai.application;

import com.rhn.ai.api.ClinicalAiAdministrationContracts.ConfigurationTestRequest;
import com.rhn.ai.api.ClinicalAiAdministrationContracts.ConfigurationTestResult;
import com.rhn.ai.api.ClinicalAiAdministrationContracts.ConfigurationView;
import com.rhn.ai.api.ClinicalAiAdministrationContracts.RuntimeStatus;
import com.rhn.ai.api.ClinicalAiAdministrationContracts.Scope;
import com.rhn.ai.api.ClinicalAiAdministrationContracts.SettingUpdate;
import com.rhn.ai.api.ClinicalAiAdministrationContracts.SettingView;
import com.rhn.ai.api.ClinicalAiAdministrationContracts.UpdateRequest;
import com.rhn.platform.configuration.api.ConfigurationAdministration;
import com.rhn.platform.configuration.api.ConfigurationAdministration.ManagedValue;
import com.rhn.platform.configuration.api.ConfigurationAdministration.ManagedValueCommand;
import com.rhn.platform.configuration.api.ConfigurationAdministration.ValueMode;
import com.rhn.platform.configuration.api.ConfigurationValue;
import com.rhn.platform.cryptography.api.SecretEncryptionService;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.id.GlobalIds;
import com.rhn.shared.json.JsonCodec;
import com.rhn.shared.text.Strings;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import static com.rhn.platform.configuration.api.ClinicalAiConfigurationPermissions.PLATFORM_ROLE;
import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.forbidden;

@Service
public class ClinicalAiAdministrationService {
    private static final List<Descriptor> DESCRIPTORS = java.util.stream.Stream.concat(List.of(
            descriptor("mode", "运行策略", "AI运行模式", "控制关闭、本地规则辅助或模型辅助", "STRING"),
            descriptor("model", "模型服务", "临床模型标识", "OpenAI-compatible 请求使用的模型名称", "STRING"),
            descriptor("thinking-mode", "模型服务", "思考模式", "关闭或开启模型思考；不支持该参数的服务请选择不发送", "STRING"),
            descriptor("endpoint", "模型服务", "模型服务地址", "Chat Completions 完整 HTTP/HTTPS 地址", "STRING"),
            secret("api-key", "模型服务", "模型服务 API Key", "仅在服务端加密存储，保存后不回传明文"),
            descriptor("request-timeout-seconds", "模型服务", "请求超时", "模型、语音和知识请求的最长等待秒数", "NUMBER"),
            descriptor("max-output-tokens", "模型服务", "最大输出 Token", "单次模型建议的最大输出量", "NUMBER"),
            descriptor("suggestion-ttl-minutes", "临床治理", "建议有效期", "建议生成后允许采纳的分钟数", "NUMBER"),
            descriptor("rollout-percentage", "临床治理", "医生灰度比例", "按执业人员稳定分桶启用的百分比", "NUMBER"),
            descriptor("decision-mode", "决策公共配置", "决策总开关", "所有决策场景共用：关闭时不调用；旁路只观察；辅助匹配使用高置信度结果，失败保留原流程", "STRING"),
            descriptor("decision-provider", "决策公共配置", "当前决策模型", "选择所有已启用场景使用的决策模型；两套连接和密钥分别保存", "STRING"),
            descriptor("decision-model", "决策公共配置", "Jev 模型标识", "固定版本以便复核与对比，不使用自动升级别名", "STRING"),
            descriptor("decision-endpoint", "决策公共配置", "Jev 服务地址", "TypeSafe systemone 完整 HTTP/HTTPS 地址", "STRING"),
            secret("decision-api-key", "决策公共配置", "Jev API Key", "独立加密存储，不继承大模型服务密钥，不回传明文"),
            descriptor("decision-lingdt-model", "决策公共配置", "LingDT 模型标识", "蚂蚁 DTMaaS 已发布的决策模型标识", "STRING"),
            descriptor("decision-lingdt-endpoint", "决策公共配置", "LingDT 服务地址", "蚂蚁 DTMaaS systemone 完整 HTTP/HTTPS 地址", "STRING"),
            secret("decision-lingdt-api-key", "决策公共配置", "LingDT API Key", "独立加密存储，不继承 Jev 或临床大模型密钥"),
            descriptor("decision-timeout-seconds", "决策公共配置", "决策请求超时", "单次目录决策最多等待秒数，超时回退原流程", "NUMBER"),
            descriptor("decision-min-confidence-percent", "决策公共配置", "匹配置信度门槛", "试用门槛，仅表示分布集中程度，不代表医学正确率", "NUMBER"),
            descriptor("voice-enabled", "语音能力", "启用语音转写", "是否允许调用服务端语音转写", "BOOLEAN"),
            descriptor("voice-max-audio-mb", "语音能力", "单次录音上限", "上传音频的最大 MB 数", "NUMBER"),
            descriptor("speech-endpoint", "语音能力", "语音服务地址", "语音识别服务地址（支持 HTTP/HTTPS 一次性识别或 WS/WSS 实时流式识别）；使用模型服务 API Key", "STRING"),
            descriptor("speech-model", "语音能力", "语音模型标识", "语音识别模型名称（如 qwen-audio-3.0-asr-flash-streaming / qwen-audio-3.0-asr-flash / qwen3-asr-flash）", "STRING"),
            descriptor("knowledge-enabled", "知识能力", "启用临床知识库检索", "是否允许调用临床知识库服务", "BOOLEAN"),
            descriptor("knowledge-max-results", "知识能力", "知识结果上限", "单次返回的可追溯知识结果数量", "NUMBER"),
            descriptor("knowledge-endpoint", "知识能力", "临床知识库服务地址", "配置 /search 检索接口；文档与证据链使用同路径下的 /doc、/evidence-chain 接口", "STRING"),
            secret("knowledge-api-key", "知识能力", "临床知识库 API Key", "本地 medical-llm-wiki 无需配置；外部服务未单独配置时继承模型服务 API Key")).stream(), java.util.Arrays.stream(DecisionScene.values()).map(scene -> descriptor(scene.settingKey(),
            "决策业务场景", scene.label(), scene.description() + "；受决策总开关控制，共用模型和连接配置", "BOOLEAN"))).toList();
    private static final Map<String, Descriptor> BY_KEY = DESCRIPTORS.stream()
            .collect(java.util.stream.Collectors.toUnmodifiableMap(Descriptor::key, value -> value));

    private final ConfigurationAdministration configurationAdministration;
    private final ClinicalAiRuntimePolicy runtimePolicy;
    private final ClinicalAssistantSettings fallback;
    private final SecretEncryptionService secretEncryption;
    private final ExecutionContextProvider contextProvider;
    private final JsonCodec jsonCodec;
    private final com.rhn.ai.application.DecisionModelGateway decisionGateway;

    public ClinicalAiAdministrationService(ConfigurationAdministration configurationAdministration,
                                            ClinicalAiRuntimePolicy runtimePolicy,
                                            ClinicalAssistantSettings fallback,
                                            SecretEncryptionService secretEncryption,
                                            ExecutionContextProvider contextProvider,
                                            JsonCodec jsonCodec, com.rhn.ai.application.DecisionModelGateway decisionGateway) {
        this.configurationAdministration = configurationAdministration;
        this.runtimePolicy = runtimePolicy;
        this.fallback = fallback;
        this.secretEncryption = secretEncryption;
        this.contextProvider = contextProvider;
        this.jsonCodec = jsonCodec;
        this.decisionGateway = decisionGateway;
    }

    @Transactional(readOnly = true)
    public ConfigurationView configuration(Scope scope) {
        ExecutionContext context = contextProvider.requireCurrent();
        requireScope(scope, context);
        ClinicalAssistantSettings runtime = runtimePolicy.current(context);
        List<SettingView> settings = DESCRIPTORS.stream().map(descriptor -> view(descriptor, scope, context)).toList();
        return new ConfigurationView(scope, canManagePlatform(context), secretEncryption.available(),
                secretEncryption.keyId(), new RuntimeStatus(runtime.mode().name(), runtime.availableFor(context),
                runtime.mode() == ClinicalAssistantSettings.Mode.MODEL && runtime.endpoint() != null && runtime.model() != null,
                runtime.speechAvailable(), runtime.knowledgeAvailable(), runtime.provider(), runtime.model()), settings);
    }

    @Transactional
    public ConfigurationView update(UpdateRequest request) {
        ExecutionContext context = contextProvider.requireCurrent();
        requireScope(request.scope(), context);
        Set<String> submitted = new HashSet<>();
        for (SettingUpdate update : request.settings()) {
            Descriptor descriptor = BY_KEY.get(update.key());
            if (descriptor == null || !submitted.add(update.key())) {
                throw badRequest("AI_CONFIGURATION_KEY_INVALID", "AI 配置项不存在或重复提交");
            }
            save(descriptor, update, request.scope(), context, request.reason());
        }
        return configuration(request.scope());
    }

    @Transactional(readOnly = true)
    public ConfigurationTestResult test(ConfigurationTestRequest request) {
        ExecutionContext context = contextProvider.requireCurrent();
        requireScope(request.scope(), context);
        String target = request.target() == null ? "MODEL" : request.target().trim().toUpperCase(Locale.ROOT);
        if ("SPEECH".equals(target)) {
            return testSpeech(request, context);
        }
        if ("DECISION".equals(target)) return testDecision(request, context);
        if ("KNOWLEDGE".equals(target)) return testKnowledge(request, context);
        if (!"MODEL".equals(target)) throw badRequest("AI_TEST_TARGET_INVALID", "不支持的模型测试目标。");
        return testModel(request, context);
    }

    private ConfigurationTestResult testKnowledge(ConfigurationTestRequest request, ExecutionContext context) {
        long start = System.nanoTime();
        String endpoint = Strings.trimToNull(request.endpoint());
        if (endpoint == null) {
            endpoint = resolveText("knowledge-endpoint", request.scope(), context);
        }
        if (endpoint == null || (!endpoint.startsWith("http://") && !endpoint.startsWith("https://"))) {
            return new ConfigurationTestResult("KNOWLEDGE", false, 0, 0,
                    "知识库服务地址为空或格式不合法，请输入以 http:// 或 https:// 开头的完整服务地址", null);
        }

        String apiKey = Strings.trimToNull(request.secretValue());
        if (apiKey == null) {
            apiKey = resolveSecret("knowledge-api-key", request.scope(), context);
        }
        if (apiKey == null) {
            apiKey = resolveSecret("api-key", request.scope(), context);
        }

        int timeout = probeTimeout(request, context);
        HttpClient probeClient = probeHttpClient(timeout);

        String probeBody = jsonCodec.write(Map.of(
                "query", "高血压",
                "type", 1,
                "limit", 1,
                "enableAbstract", true));

        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(endpoint))
                .timeout(Duration.ofSeconds(timeout))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(probeBody));
        if (apiKey != null && !apiKey.isBlank()) {
            builder.header("Authorization", "Bearer " + apiKey);
        }

        try {
            HttpResponse<String> response = sendProbe(probeClient, builder.build());
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            int code = response.statusCode();
            String respBody = response.body() == null ? "" : response.body().trim();
            String truncatedBody = respBody.length() > 600 ? respBody.substring(0, 600) + "..." : respBody;

            if (code >= 200 && code < 300) {
                return new ConfigurationTestResult("KNOWLEDGE", true, code, latencyMs,
                        "临床知识库连接成功，检索测试探针响应正常", truncatedBody);
            }
            if (code == 401 || code == 403) {
                return new ConfigurationTestResult("KNOWLEDGE", false, code, latencyMs,
                        "认证失败 (HTTP " + code + ")：临床知识库 API Key 无效或缺少权限。", truncatedBody);
            }
            return new ConfigurationTestResult("KNOWLEDGE", false, code, latencyMs,
                    "临床知识库服务返回非成功状态码 (HTTP " + code + ")", truncatedBody);
        } catch (HttpTimeoutException exception) {
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            return new ConfigurationTestResult("KNOWLEDGE", false, 504, latencyMs,
                    String.format(Locale.ROOT, "临床知识库请求超时 (超过 %d 秒)：请检查服务地址与端口是否正确。", timeout),
                    exception.getMessage());
        } catch (java.net.ConnectException exception) {
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            return new ConfigurationTestResult("KNOWLEDGE", false, 502, latencyMs,
                    "网络连接失败：无法连通临床知识库服务，请确认 medical-llm-wiki 或目标知识库服务已启动。",
                    exception.getMessage());
        } catch (Exception exception) {
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            return new ConfigurationTestResult("KNOWLEDGE", false, 0, latencyMs,
                    "临床知识库测试探针执行异常：" + (exception.getMessage() != null ? exception.getMessage() : exception.getClass().getSimpleName()),
                    exception.toString());
        }
    }

    private ConfigurationTestResult testDecision(ConfigurationTestRequest request, ExecutionContext context) {
        int timeout = probeTimeout(request, context, "decision-timeout-seconds", 1, 30);
        var provider = DecisionProvider.parse(request.decisionProvider() == null
                ? resolveText("decision-provider", request.scope(), context) : request.decisionProvider());
        long start = System.nanoTime();
        try {
            String endpoint = Strings.trimToNull(request.endpoint());
            if (endpoint == null) endpoint = resolveText(provider.settingKey("endpoint"), request.scope(), context);
            URI uri = URI.create(endpoint);
            if (uri.getHost() == null || uri.getUserInfo() != null || uri.getFragment() != null
                    || !("http".equals(uri.getScheme()) || "https".equals(uri.getScheme())))
                throw new IllegalArgumentException();
            String model = Strings.trimToNull(request.model());
            if (model == null) model = resolveText(provider.settingKey("model"), request.scope(), context);
            String key = Strings.trimToNull(request.secretValue());
            if (key == null) key = resolveSecret(provider.settingKey("api-key"), request.scope(), context);
            var settings = new DecisionModelSettings(DecisionModelSettings.Mode.SHADOW, uri, model, key,
                    Duration.ofSeconds(timeout), 0.9, provider);
            var question = new com.rhn.ai.application.DecisionModelGateway.ChoiceQuestion("catalog_probe",
                    "Select the catalog item equivalent to state.intent. If none matches, choose NONE.",
                    Map.of("MATCH", "Complete blood count (CBC)", "NONE", "No equivalent catalog item"));
            var result = decisionGateway.decide(new DecisionModelGateway.Request(DecisionModelGateway.Request.CONFIGURATION_PROBE_VERSION,
                    jsonCodec.readTree("{\"intent\":\"Complete blood count (CBC)\"}"), List.of(question)), settings);
            boolean matched = "MATCH".equals(result.answers().get("catalog_probe").choice());
            return new ConfigurationTestResult("DECISION", matched, 200, result.latencyMs(),
                    matched ? provider.label() + " 连接及结构化响应校验通过；模型：" + result.model() + "。测试使用虚构目录，无患者数据。"
                            : provider.label() + " 返回了有效响应，但虚构目录匹配测试未通过。", null);
        } catch (RuntimeException e) {
            return new ConfigurationTestResult("DECISION", false, 0, (System.nanoTime() - start) / 1_000_000,
                    provider.label() + " 测试失败，请核对该模型的独立 API Key、模型、服务地址及网络。", null);
        }
    }

    private int probeTimeout(ConfigurationTestRequest request, ExecutionContext context) {
        return probeTimeout(request, context, "request-timeout-seconds", 5, 120);
    }

    private int probeTimeout(ConfigurationTestRequest request, ExecutionContext context,
                             String settingKey, int minimum, int maximum) {
        String error = "请求超时必须为 " + minimum + "–" + maximum + " 秒的整数";
        int timeout;
        try {
            timeout = request.timeoutSeconds() != null ? request.timeoutSeconds()
                    : Integer.parseInt(resolveText(settingKey, request.scope(), context));
        } catch (NumberFormatException exception) {
            throw badRequest("AI_TEST_TIMEOUT_INVALID", error);
        }
        // Match the range of the corresponding governed ai.clinical parameter.
        if (timeout < minimum || timeout > maximum) {
            throw badRequest("AI_TEST_TIMEOUT_INVALID", error);
        }
        return timeout;
    }

    private HttpClient probeHttpClient(int timeout) {
        return HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(Math.min(timeout, 8)))
                .build();
    }

    private HttpResponse<String> sendProbe(HttpClient probeClient, HttpRequest request)
            throws java.io.IOException, InterruptedException {
        return probeClient.send(request, HttpResponse.BodyHandlers.ofString());
    }

    private ConfigurationTestResult testModel(ConfigurationTestRequest request, ExecutionContext context) {
        String endpoint = Strings.trimToNull(request.endpoint());
        if (endpoint == null) {
            endpoint = resolveText("endpoint", request.scope(), context);
        }
        if (endpoint == null || (!endpoint.startsWith("http://") && !endpoint.startsWith("https://"))) {
            return new ConfigurationTestResult("MODEL", false, 0, 0,
                    "模型服务地址为空或格式不合法，请输入以 http:// 或 https:// 开头的完整服务地址", null);
        }

        String model = Strings.trimToNull(request.model());
        if (model == null) {
            model = resolveText("model", request.scope(), context);
        }
        if (model == null) {
            return new ConfigurationTestResult("MODEL", false, 0, 0,
                    "临床模型标识未配置，请填写模型标识 (如 qwen-plus、glm-4 或 deepseek-chat)", null);
        }

        String apiKey = Strings.trimToNull(request.secretValue());
        if (apiKey == null) {
            apiKey = resolveSecret("api-key", request.scope(), context);
        }

        int timeout = probeTimeout(request, context);

        HttpClient probeClient = probeHttpClient(timeout);

        String thinkingMode = Strings.trimToNull(request.thinkingMode());
        if (thinkingMode == null) thinkingMode = resolveText("thinking-mode", request.scope(), context);
        if (thinkingMode != null && !Set.of("ON", "OFF", "OMIT").contains(thinkingMode)) {
            throw badRequest("AI_TEST_THINKING_MODE_INVALID", "思考模式无效");
        }
        Map<String, Object> body = modelProbeBody(model, thinkingMode);

        long start = System.nanoTime();
        try {
            HttpResponse<String> response = sendProbe(probeClient, modelRequest(endpoint, apiKey, timeout, body));
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            int code = response.statusCode();
            String respBody = response.body() == null ? "" : response.body().trim();
            String truncatedBody = respBody.length() > 600 ? respBody.substring(0, 600) + "..." : respBody;

            return modelProbeResult(code, latencyMs, truncatedBody);
        } catch (HttpTimeoutException exception) {
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            return new ConfigurationTestResult("MODEL", false, 504, latencyMs,
                    String.format(Locale.ROOT, "请求超时 (超过 %d 秒)：无法在规定时间内连通模型服务，可能由于模型名称不存在、上游服务挂起或网络严重延迟。", timeout),
                    exception.getMessage());
        } catch (java.net.ConnectException exception) {
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            return new ConfigurationTestResult("MODEL", false, 502, latencyMs,
                    "网络连接失败：目标主机无法连通、端口未开放或防火墙阻断，请检查服务地址与网络环境。",
                    exception.getMessage());
        } catch (Exception exception) {
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            return new ConfigurationTestResult("MODEL", false, 0, latencyMs,
                    "测试探针执行异常：" + (exception.getMessage() != null ? exception.getMessage() : exception.getClass().getSimpleName()),
                    exception.toString());
        }
    }

    private Map<String, Object> modelProbeBody(String model, String thinkingMode) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("messages", List.of(Map.of("role", "user", "content", "Hello, please respond with ok")));
        body.put("max_tokens", 10);
        ClinicalAiRequestOptions.applyThinkingMode(body, thinkingMode);
        return body;
    }

    private HttpRequest modelRequest(String endpoint, String apiKey, int timeout, Map<String, Object> body) {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(endpoint))
                .timeout(Duration.ofSeconds(timeout))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(jsonCodec.write(body)));

        if (apiKey != null && !apiKey.isBlank()) {
            builder.header("Authorization", "Bearer " + apiKey.trim());
        }

        return builder.build();
    }

    private ConfigurationTestResult modelProbeResult(int code, long latencyMs, String truncatedBody) {
        if (code >= 200 && code < 300) {
            return new ConfigurationTestResult("MODEL", true, code, latencyMs,
                    String.format(Locale.ROOT, "模型服务连通正常！模型响应就绪 (耗时 %d ms)。", latencyMs),
                    truncatedBody);
        } else if (code == 401) {
            return new ConfigurationTestResult("MODEL", false, code, latencyMs,
                    "认证失败 (HTTP 401)：模型服务 API Key 无效或未授权，请检查密钥是否正确。",
                    truncatedBody);
        } else if (code == 403) {
            boolean quota = truncatedBody.toLowerCase(Locale.ROOT).contains("quota")
                    || truncatedBody.toLowerCase(Locale.ROOT).contains("balance")
                    || truncatedBody.toLowerCase(Locale.ROOT).contains("freetier");
            String msg = quota
                    ? "访问受限 (HTTP 403)：账号余额不足或免费额度已耗尽 (Free quota exhausted)，请前往云厂商控制台充值或开启计费。"
                    : "访问拒绝 (HTTP 403)：当前 API Key 无权访问该模型，请检查云厂商账号权限。";
            return new ConfigurationTestResult("MODEL", false, code, latencyMs, msg, truncatedBody);
        } else if (code == 404) {
            return new ConfigurationTestResult("MODEL", false, code, latencyMs,
                    "服务或模型未找到 (HTTP 404)：请核对服务地址完整路径 (是否需带 /chat/completions) 或模型标识拼写是否正确。",
                    truncatedBody);
        } else if (code == 429) {
            return new ConfigurationTestResult("MODEL", false, code, latencyMs,
                    "触发流控限流 (HTTP 429)：请求速率或并发量已达上游提供商上限，请稍后重试。",
                    truncatedBody);
        } else if (code == 400) {
            return new ConfigurationTestResult("MODEL", false, code, latencyMs,
                    "请求参数受限 (HTTP 400)：模型服务未接受测试请求参数，请参考原始报错信息。",
                    truncatedBody);
        } else {
            return new ConfigurationTestResult("MODEL", false, code, latencyMs,
                    String.format(Locale.ROOT, "模型服务返回非成功状态码 HTTP %d，请核对服务配置与状态。", code),
                    truncatedBody);
        }
    }

    /** One synthetic sample per audio format the browser/API can really send; never a user or patient recording. */
    private record SpeechProbe(String label, byte[] audio, String mime, String format, String fileName) {}

    // Fixed synthetic "你好": a WAV, and the same speech recorded by Chrome as webm/opus (the real recording format).
    private static final List<SpeechProbe> SPEECH_PROBES = List.of(
            new SpeechProbe("WAV", loadSpeechProbe("/ai/speech-probe.wav"), "audio/wav", "wav", "test.wav"),
            new SpeechProbe("webm", loadSpeechProbe("/ai/speech-probe.webm"), "audio/webm", "webm", "test.webm"));

    private static byte[] loadSpeechProbe(String resource) {
        try (var input = ClinicalAiAdministrationService.class.getResourceAsStream(resource)) {
            if (input == null) throw new IllegalStateException("Speech probe audio is missing: " + resource);
            return input.readAllBytes();
        } catch (java.io.IOException exception) {
            throw new IllegalStateException("Unable to load speech probe audio", exception);
        }
    }

    private ConfigurationTestResult testSpeech(ConfigurationTestRequest request, ExecutionContext context) {
        String endpoint = Strings.trimToNull(request.endpoint());
        if (endpoint == null) {
            endpoint = resolveText("speech-endpoint", request.scope(), context);
        }
        if (endpoint == null || (!endpoint.startsWith("http://") && !endpoint.startsWith("https://")
                && !endpoint.startsWith("ws://") && !endpoint.startsWith("wss://"))) {
            return new ConfigurationTestResult("SPEECH", false, 0, 0,
                    "语音服务地址为空或格式不合法，请输入以 http://、https://、ws:// 或 wss:// 开头的完整服务地址", null);
        }

        String model = Strings.trimToNull(request.model());
        if (model == null) {
            model = resolveText("speech-model", request.scope(), context);
        }
        if (model == null) model = "gpt-transcribe";

        String apiKey = Strings.trimToNull(request.secretValue());
        if (apiKey == null) {
            apiKey = resolveSecret("api-key", request.scope(), context);
        }

        int timeout = probeTimeout(request, context);

        // 实时流式语音模型（如 qwen-audio-3.0-asr-flash-streaming）或 ws/wss 地址走真实 WebSocket run-task 探针
        boolean isRealtimeStreaming = ClinicalAiRequestOptions.isQwenAudioStreamingModel(model)
                || endpoint.startsWith("ws://") || endpoint.startsWith("wss://");
        if (isRealtimeStreaming) {
            var probe = ClinicalRealtimeSpeechService.probeRealtimeConnection(
                    probeHttpClient(timeout), jsonCodec, URI.create(endpoint), model, apiKey, Duration.ofSeconds(timeout));
            return new ConfigurationTestResult("SPEECH", probe.success(), probe.statusCode(),
                    probe.latencyMs(), probe.message(), probe.detail());
        }

        long totalMs = 0;
        ConfigurationTestResult last = null;
        for (SpeechProbe probe : SPEECH_PROBES) {
            ConfigurationTestResult result = sendSpeechProbe(endpoint, model, apiKey, timeout, probe);
            totalMs += result.latencyMs();
            if (!result.success()) {
                // Name the failing format so a passing WAV can never hide a rejected real recording format.
                return new ConfigurationTestResult(result.target(), false, result.statusCode(), totalMs,
                        probe.label() + " 录音格式自检失败：" + result.message(), result.rawDetail());
            }
            last = result;
        }
        String formats = SPEECH_PROBES.stream().map(SpeechProbe::label).collect(java.util.stream.Collectors.joining("、"));
        return new ConfigurationTestResult(last.target(), true, last.statusCode(), totalMs,
                last.message() + " 已覆盖录音格式：" + formats + "。", last.rawDetail());
    }

    private ConfigurationTestResult sendSpeechProbe(String endpoint, String model, String apiKey, int timeout,
                                                    SpeechProbe probe) {
        HttpClient probeClient = probeHttpClient(timeout);

        long start = System.nanoTime();
        try {
            boolean isDashScope = ClinicalAiRequestOptions.usesDashScopeSpeech(URI.create(endpoint), model);
            HttpRequest httpRequest;
            boolean qwenCompatible = URI.create(endpoint).getPath().endsWith("/chat/completions")
                    && model.toLowerCase(Locale.ROOT).startsWith("qwen3-asr-flash");
            boolean qwenAudio = ClinicalAiRequestOptions.usesQwenAudioSpeech(URI.create(endpoint), model);
            if (qwenAudio) {
                httpRequest = qwenAudioSpeechRequest(endpoint, apiKey, model, timeout, probe);
            } else if (qwenCompatible) {
                httpRequest = qwenSpeechRequest(endpoint, apiKey, model, timeout, probe);
            } else if (isDashScope) {
                httpRequest = dashScopeRequest(endpoint, apiKey, model, timeout, probe);
            } else {
                httpRequest = openAiRequest(endpoint, apiKey, model, timeout, probe);
            }

            HttpResponse<String> response = sendProbe(probeClient, httpRequest);
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            int code = response.statusCode();
            String respBody = response.body() == null ? "" : response.body().trim();
            String truncatedBody = respBody.length() > 600 ? respBody.substring(0, 600) + "..." : respBody;

            if ((qwenCompatible || qwenAudio) && (code < 200 || code >= 300)) {
                String providerCode = "";
                try {
                    JsonNode root = jsonCodec.readTree(respBody);
                    providerCode = root.path("error").path("code").asString(root.path("code").asString(""));
                } catch (RuntimeException ignored) { /* Do not expose the provider response. */ }
                String message = code == 404
                        ? "语音服务地址返回 404，请检查地址路径；使用代理时还需确认已配置语音接口转发。"
                        : "insufficient_quota".equalsIgnoreCase(providerCode)
                        ? "语音识别额度已用尽，请联系管理员核对百炼额度或切换可用模型。"
                        : "语音识别测试失败，请检查服务地址、模型和密钥。";
                return new ConfigurationTestResult("SPEECH", false, code, latencyMs, message, null);
            }
            return speechProbeResult(code, latencyMs, respBody, truncatedBody, isDashScope);
        } catch (HttpTimeoutException exception) {
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            return new ConfigurationTestResult("SPEECH", false, 504, latencyMs,
                    String.format(Locale.ROOT, "语音请求超时 (超过 %d 秒)：请检查语音地址端口及网络延迟 (如避免误填 :9443 端口)。", timeout),
                    exception.getMessage());
        } catch (java.net.ConnectException exception) {
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            return new ConfigurationTestResult("SPEECH", false, 502, latencyMs,
                    "网络连接失败：目标语音主机无法连通或端口未开放，请核实地址与端口是否正确。",
                    exception.getMessage());
        } catch (Exception exception) {
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            return new ConfigurationTestResult("SPEECH", false, 0, latencyMs,
                    "语音测试探针执行异常：" + (exception.getMessage() != null ? exception.getMessage() : exception.getClass().getSimpleName()),
                    exception.toString());
        }
    }

    private HttpRequest qwenAudioSpeechRequest(String endpoint, String apiKey, String model, int timeout,
                                               SpeechProbe probe) {
        String data = "data:" + probe.mime() + ";base64," + java.util.Base64.getEncoder().encodeToString(probe.audio());
        String body = jsonCodec.write(Map.of("model", model,
                "input", Map.of("messages", List.of(Map.of("role", "user", "content", List.of(
                        Map.of("type", "input_audio", "input_audio", Map.of("data", data)))))),
                "parameters", Map.of("format", probe.format())));
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(endpoint))
                .timeout(Duration.ofSeconds(timeout)).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
        if (apiKey != null && !apiKey.isBlank()) builder.header("Authorization", "Bearer " + apiKey.trim());
        return builder.build();
    }

    private HttpRequest qwenSpeechRequest(String endpoint, String apiKey, String model, int timeout,
                                          SpeechProbe probe) {
        String data = "data:" + probe.mime() + ";base64," + java.util.Base64.getEncoder().encodeToString(probe.audio());
        String body = jsonCodec.write(Map.of("model", model, "stream", false,
                "messages", List.of(Map.of("role", "user", "content", List.of(
                        Map.of("type", "input_audio", "input_audio", Map.of("data", data))))),
                "asr_options", Map.of("enable_itn", true)));
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(endpoint))
                .timeout(Duration.ofSeconds(timeout)).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
        if (apiKey != null && !apiKey.isBlank()) builder.header("Authorization", "Bearer " + apiKey.trim());
        return builder.build();
    }

    private HttpRequest dashScopeRequest(String targetEndpoint, String apiKey, String model, int timeout,
                                         SpeechProbe probe) {
        // DashScope ASR 协议：JSON 负载 + X-DashScope-Async: enable + Data URI 音频
        String dataUrl = "data:" + probe.mime() + ";base64," + java.util.Base64.getEncoder().encodeToString(probe.audio());
        String effectiveModel = model;
        if ("qwen3-asr-flash".equalsIgnoreCase(effectiveModel)) {
            effectiveModel = "qwen3-asr-flash-filetrans";
        }
        String jsonBody = String.format(Locale.ROOT,
                "{\"model\":\"%s\",\"input\":{\"file_url\":\"%s\"},\"parameters\":{\"enable_words\":false}}",
                effectiveModel, dataUrl);
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(targetEndpoint))
                .timeout(Duration.ofSeconds(timeout))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .header("X-DashScope-Async", "enable")
                .POST(HttpRequest.BodyPublishers.ofString(jsonBody, StandardCharsets.UTF_8));
        if (apiKey != null && !apiKey.isBlank()) {
            b.header("Authorization", "Bearer " + apiKey.trim());
        }
        return b.build();
    }

    private HttpRequest openAiRequest(String targetEndpoint, String apiKey, String model, int timeout,
                                      SpeechProbe probe) {
        // 标准 OpenAI-compatible 协议：multipart/form-data
        String boundary = "rhn-test-speech-" + Long.toUnsignedString(GlobalIds.next(), 36);
        byte[] prefix = ("--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"model\"\r\n\r\n" + model + "\r\n"
                + "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"file\"; filename=\"" + probe.fileName() + "\"\r\n"
                + "Content-Type: " + probe.mime() + "\r\n\r\n").getBytes(StandardCharsets.UTF_8);
        byte[] suffix = ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);

        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(targetEndpoint))
                .timeout(Duration.ofSeconds(timeout))
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArrays(List.of(prefix, probe.audio(), suffix)));
        if (apiKey != null && !apiKey.isBlank()) {
            b.header("Authorization", "Bearer " + apiKey.trim());
        }
        return b.build();
    }

    private ConfigurationTestResult speechProbeResult(int code, long latencyMs, String respBody,
                                                      String truncatedBody, boolean isDashScope) {
        if (code >= 200 && code < 300) {
            String desc = isDashScope
                    ? String.format(Locale.ROOT, "千问语音服务连通正常！DashScope ASR 握手与鉴权通过 (耗时 %d ms)。", latencyMs)
                    : String.format(Locale.ROOT, "语音转写服务连通正常！响应就绪 (耗时 %d ms)。", latencyMs);
            return new ConfigurationTestResult("SPEECH", true, code, latencyMs, desc, truncatedBody);
        } else if (code == 400) {
            // 如果是格式校验，检查具体错误
            if (respBody.contains("Model") || respBody.contains("not found") || respBody.contains("InvalidParameter")) {
                return new ConfigurationTestResult("SPEECH", false, code, latencyMs,
                        "参数校验失败 (HTTP 400)：模型标识无效或参数格式受限，请确认模型是否为 qwen3-asr-flash-filetrans / sensevoice-v1 等。",
                        truncatedBody);
            }
            // The probes carry real speech, so a rejection means this audio format/request is not accepted.
            return new ConfigurationTestResult("SPEECH", false, code, latencyMs,
                    "语音服务拒绝了测试录音 (HTTP 400)：请核对模型、接口格式及是否支持该录音格式。",
                    truncatedBody);
        } else if (code == 401) {
            return new ConfigurationTestResult("SPEECH", false, code, latencyMs,
                    "认证失败 (HTTP 401)：语音服务 API Key 无效或未授权，请检查密钥是否正确。",
                    truncatedBody);
        } else if (code == 403) {
            boolean quota = respBody.contains("Quota") || respBody.contains("exhausted") || respBody.contains("FreeTierOnly");
            String msg = quota
                    ? "访问受限 (HTTP 403)：账号余额不足或免费额度已耗尽，请前往阿里云控制台开通或充值语音服务。"
                    : "访问拒绝 (HTTP 403)：当前 API Key 无权调用该语音模型，请在阿里云控制台检查语音服务开通状态。";
            return new ConfigurationTestResult("SPEECH", false, code, latencyMs, msg, truncatedBody);
        } else if (code == 404) {
            return new ConfigurationTestResult("SPEECH", false, code, latencyMs,
                    "服务地址未找到 (HTTP 404)：请核对语音服务地址完整路径 (千问语音请使用 /api/v1/services/audio/asr/transcription)。",
                    truncatedBody);
        } else {
            return new ConfigurationTestResult("SPEECH", false, code, latencyMs,
                    String.format(Locale.ROOT, "语音服务返回非成功状态码 HTTP %d，请核对服务配置与状态。", code),
                    truncatedBody);
        }
    }

    private String resolveText(String key, Scope scope, ExecutionContext context) {
        if (scope == Scope.TENANT) {
            ConfigurationValue resolved = runtimePolicy.resolved(context.tenantId(), key);
            if (resolved != null && resolved.value() != null && !resolved.value().isNull() && !resolved.value().asString().isBlank()) {
                return resolved.value().asString().trim();
            }
        }
        String fullKey = ClinicalAiRuntimePolicy.PREFIX + key;
        ManagedValue platformOverride = configurationAdministration.findValue(fullKey, "PLATFORM").orElse(null);
        if (platformOverride != null && platformOverride.active() && platformOverride.valueMode() == ValueMode.OVERRIDE
                && platformOverride.valueJson() != null) {
            try {
                JsonNode node = jsonCodec.readTree(platformOverride.valueJson());
                if (node != null && !node.isNull() && !node.asString().isBlank()) {
                    return node.asString().trim();
                }
            } catch (RuntimeException ignored) {
                // 平台覆盖值不是合法 JSON 时继续下探到内置默认值。
            }
        }
        JsonNode fallbackNode = fallbackValue(key);
        return fallbackNode == null || fallbackNode.isNull() || fallbackNode.asString().isBlank() ? null : fallbackNode.asString().trim();
    }

    private String resolveSecret(String key, Scope scope, ExecutionContext context) {
        String fullKey = ClinicalAiRuntimePolicy.PREFIX + key;
        String scopeCode = scope == Scope.PLATFORM ? "PLATFORM" : "TENANT:" + context.tenantId();
        ManagedValue override = configurationAdministration.findValue(fullKey, scopeCode).orElse(null);
        if (override != null && override.active() && override.valueMode() == ValueMode.OVERRIDE && override.secretReference() != null) {
            return secretEncryption.decrypt(override.secretReference(), ClinicalAiRuntimePolicy.binding(scopeCode, fullKey));
        }
        if (scope == Scope.TENANT) {
            ConfigurationValue resolved = runtimePolicy.resolved(context.tenantId(), key);
            if (resolved != null && resolved.secretReference() != null) {
                return runtimePolicy.decrypt(resolved);
            }
        }
        ManagedValue platformOverride = configurationAdministration.findValue(fullKey, "PLATFORM").orElse(null);
        if (platformOverride != null && platformOverride.active() && platformOverride.valueMode() == ValueMode.OVERRIDE && platformOverride.secretReference() != null) {
            return secretEncryption.decrypt(platformOverride.secretReference(), ClinicalAiRuntimePolicy.binding("PLATFORM", fullKey));
        }
        return fallbackSecret(key);
    }

    private void save(Descriptor descriptor, SettingUpdate update, Scope scope,
                      ExecutionContext context, String reason) {
        String key = ClinicalAiRuntimePolicy.PREFIX + descriptor.key();
        ValueMode mode = ValueMode.OVERRIDE;
        String valueJson = null;
        String secretRef = null;
        if (Boolean.TRUE.equals(update.clearOverride())) {
            if (update.value() != null || Strings.trimToNull(update.secretValue()) != null || Boolean.TRUE.equals(update.clearSecret())) {
                throw badRequest("AI_CONFIGURATION_RESET_CONFLICT", "恢复继承时不能同时提交新值");
            }
            configurationAdministration.saveValue(key, new ManagedValueCommand(update.expectedRevision(),
                    administrationScope(scope), scope == Scope.TENANT ? context.tenantId() : null,
                    ValueMode.INHERIT, null, null, Strings.trimToNull(reason), requestCode()));
            return;
        }
        if (descriptor.secret()) {
            String plaintext = Strings.trimToNull(update.secretValue());
            if (Boolean.TRUE.equals(update.clearSecret()) && plaintext != null) {
                throw badRequest("AI_SECRET_UPDATE_CONFLICT", "不能同时更新并清除同一个密钥");
            }
            if (!Boolean.TRUE.equals(update.clearSecret()) && plaintext == null) return;
            if (Boolean.TRUE.equals(update.clearSecret())) {
                mode = ValueMode.INHERIT;
            } else {
                String scopeCode = scope == Scope.PLATFORM ? "PLATFORM" : "TENANT:" + context.tenantId();
                secretRef = secretEncryption.encrypt(plaintext, ClinicalAiRuntimePolicy.binding(scopeCode, key));
            }
        } else {
            if (update.value() == null || update.value().isNull()) {
                throw badRequest("AI_CONFIGURATION_VALUE_REQUIRED", "配置值不能为空：" + key);
            }
            valueJson = jsonCodec.write(update.value());
        }
        configurationAdministration.saveValue(key, new ManagedValueCommand(update.expectedRevision(),
                administrationScope(scope), scope == Scope.TENANT ? context.tenantId() : null,
                mode, valueJson, secretRef, Strings.trimToNull(reason), requestCode()));
    }

    private SettingView view(Descriptor descriptor, Scope scope, ExecutionContext context) {
        String key = ClinicalAiRuntimePolicy.PREFIX + descriptor.key();
        String scopeCode = scope == Scope.PLATFORM ? "PLATFORM" : "TENANT:" + context.tenantId();
        ManagedValue override = configurationAdministration.findValue(key, scopeCode).orElse(null);
        ConfigurationValue resolved = scope == Scope.TENANT
                ? runtimePolicy.resolved(context.tenantId(), descriptor.key()) : null;
        JsonNode effectiveValue = null;
        String sourceScope = "DEPLOYMENT";
        boolean inherited = false;
        boolean secretConfigured;
        if (descriptor.secret()) {
            String fallbackSecret = fallbackSecret(descriptor.key());
            String secretReference = resolved == null ? activeSecretRef(override) : resolved.secretReference();
            secretConfigured = secretReference != null || Strings.trimToNull(fallbackSecret) != null;
            if (resolved != null && resolved.secretReference() != null) {
                sourceScope = resolved.resolvedScope();
                inherited = resolved.inherited();
            } else if (scope == Scope.PLATFORM && activeSecretRef(override) != null) {
                sourceScope = "PLATFORM";
            }
        } else {
            secretConfigured = false;
            if (scope == Scope.TENANT && resolved != null) {
                effectiveValue = resolved.value();
                sourceScope = resolved.resolvedScope();
                inherited = resolved.inherited();
            } else if (scope == Scope.PLATFORM && override != null && override.active()
                    && override.valueMode() == ValueMode.OVERRIDE) {
                effectiveValue = jsonCodec.readTree(override.valueJson());
                sourceScope = "PLATFORM";
            } else {
                effectiveValue = fallbackValue(descriptor.key());
            }
        }
        return new SettingView(descriptor.key(), descriptor.group(), descriptor.name(), descriptor.description(),
                descriptor.valueType(), descriptor.secret(), effectiveValue, sourceScope, inherited, secretConfigured,
                override != null, override == null ? null : override.revision(), override != null && override.active());
    }

    private JsonNode fallbackValue(String key) {
        for (var scene : DecisionScene.values()) {
            if (scene.settingKey().equals(key)) return jsonCodec.readTree(Boolean.toString(scene.defaultEnabled()));
        }
        Object value = switch (key) {
            case "mode" -> fallback.mode().name();
            case "model" -> fallback.model();
            case "thinking-mode" -> fallback.thinkingMode();
            case "endpoint" -> fallback.endpoint() == null ? null : fallback.endpoint().toString();
            case "request-timeout-seconds" -> fallback.requestTimeout().toSeconds();
            case "max-output-tokens" -> fallback.maxOutputTokens();
            case "suggestion-ttl-minutes" -> fallback.suggestionTtl().toMinutes();
            case "rollout-percentage" -> fallback.rolloutPercentage();
            case "voice-enabled" -> fallback.speechAvailable();
            case "voice-max-audio-mb" -> fallback.maxAudioBytes() / (1024 * 1024);
            case "speech-endpoint" -> fallback.speechEndpoint() == null ? null : fallback.speechEndpoint().toString();
            case "speech-model" -> fallback.speechModel();
            case "knowledge-enabled" -> fallback.knowledgeAvailable();
            case "knowledge-max-results" -> fallback.maxKnowledgeResults();
            case "knowledge-endpoint" -> fallback.knowledgeEndpoint() == null ? null : fallback.knowledgeEndpoint().toString();
            case "decision-mode" -> "DISABLED";
            case "decision-provider" -> DecisionProvider.JEV.name();
            case "decision-model" -> DecisionModelSettings.DEFAULT_MODEL;
            case "decision-endpoint" -> DecisionModelSettings.DEFAULT_ENDPOINT;
            case "decision-lingdt-model" -> DecisionProvider.LINGDT.defaultModel();
            case "decision-lingdt-endpoint" -> DecisionProvider.LINGDT.defaultEndpoint();
            case "decision-timeout-seconds" -> 8;
            case "decision-min-confidence-percent" -> 90;
            default -> null;
        };
        return value == null ? null : jsonCodec.readTree(jsonCodec.write(value));
    }

    private String fallbackSecret(String key) {
        return switch (key) {
            case "api-key" -> fallback.apiKey();
            case "knowledge-api-key" -> fallback.knowledgeApiKey();
            default -> null;
        };
    }

    private void requireScope(Scope scope, ExecutionContext context) {
        if (scope != Scope.PLATFORM && scope != Scope.TENANT) {
            throw badRequest("AI_CONFIGURATION_SCOPE_RESTRICTED", "AI 参数仅允许平台和租户作用域");
        }
        if (scope == Scope.PLATFORM && !canManagePlatform(context)) {
            throw forbidden("AI_PLATFORM_CONFIGURATION_FORBIDDEN", "只有 AI 配置管理员可以维护平台默认值");
        }
    }

    private boolean canManagePlatform(ExecutionContext context) {
        return context.hasAuthority(PLATFORM_ROLE) || context.hasAuthority("ROLE_ADMIN");
    }

    private String activeSecretRef(ManagedValue value) {
        return value != null && value.active() && value.valueMode() == ValueMode.OVERRIDE
                ? value.secretReference() : null;
    }

    private ConfigurationAdministration.Scope administrationScope(Scope scope) {
        return ConfigurationAdministration.Scope.valueOf(scope.name());
    }

    private String requestCode() {
        return "AI_CONFIG_" + GlobalIds.external(GlobalIds.next());
    }

    private static Descriptor descriptor(String key, String group, String name, String description, String valueType) {
        return new Descriptor(key, group, name, description, valueType, false);
    }

    private static Descriptor secret(String key, String group, String name, String description) {
        return new Descriptor(key, group, name, description, "STRING", true);
    }

    private record Descriptor(String key, String group, String name, String description,
                              String valueType, boolean secret) {
    }
}
