package com.rhn.ai.application;

import com.rhn.shared.api.BusinessException;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import jakarta.annotation.PreDestroy;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/** Ephemeral sessions: audio is never persisted and every operation rechecks the encounter. */
@Service
public class ClinicalRealtimeSpeechService {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String REALTIME_MODEL = "qwen-audio-3.0-asr-flash-streaming";
    private static final int MAX_SESSIONS = 64;
    private static final int MAX_CHUNK = 32000;
    private static final long IDLE_MILLIS = 30_000;
    private static final long MAX_MILLIS = 10 * 60_000;
    /**
     * 门诊医患对话交替频繁、停顿短，显式启用 VAD 断句并将静音阈值调至 450ms（百炼有效区间 200~6000ms），
     * 避免默认较长静音阈值把多轮医患问答合并成一条长句。
     */
    private static final int DEFAULT_MAX_SENTENCE_SILENCE_MS = 450;
    private static final Map<String, Object> REALTIME_ASR_PARAMETERS = Map.of(
            "format", "pcm",
            "sample_rate", 16000,
            "heartbeat", true,
            "semantic_punctuation_enabled", false,
            "max_sentence_silence", DEFAULT_MAX_SENTENCE_SILENCE_MS);
    private final ClinicalAssistantApplicationService assistant;
    private final ExecutionContextProvider contexts;
    private final JsonCodec json;
    private final HttpClient http;
    private final ModelCallRecorder recorder;
    private final Map<String, Session> sessions = new ConcurrentHashMap<>();
    private final ScheduledExecutorService cleaner = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "rhn-speech-cleaner"); t.setDaemon(true); return t;
    });

    @org.springframework.beans.factory.annotation.Autowired
    public ClinicalRealtimeSpeechService(ClinicalAssistantApplicationService assistant,
                                         ExecutionContextProvider contexts, JsonCodec json, ModelCallRecorder recorder) {
        this(assistant, contexts, json, HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build(), recorder);
    }
    ClinicalRealtimeSpeechService(ClinicalAssistantApplicationService assistant, ExecutionContextProvider contexts,
                                 JsonCodec json, HttpClient http) {
        this(assistant, contexts, json, http, ModelCallRecorder.noop());
    }
    ClinicalRealtimeSpeechService(ClinicalAssistantApplicationService assistant, ExecutionContextProvider contexts,
                                 JsonCodec json, HttpClient http, ModelCallRecorder recorder) {
        this.recorder = recorder;
        this.assistant = assistant; this.contexts = contexts; this.json = json; this.http = http;
        cleaner.scheduleAtFixedRate(this::expire, 10, 10, TimeUnit.SECONDS);
    }

    public record RealtimeSpeechStarted(String sessionId) {}
    public record RealtimeSpeechEvent(String type, String text, boolean sentenceEnd) {}
    public record RealtimeSpeechEvents(List<RealtimeSpeechEvent> events, boolean closed) {}
    public interface ClientBridge {
        void sendEvent(RealtimeSpeechEvent event, boolean closed);
        void close();
    }
    private record Owner(Long tenant, Long user, Long organization, Long department, Long practitioner, Long encounter) {
        boolean matchesUser(Long tenantId, Long userId, Long encounterId) {
            return tenant != null && user != null && encounter != null
                    && tenant.equals(tenantId) && user.equals(userId) && encounter.equals(encounterId);
        }
    }

    public RealtimeSpeechStarted start(Long encounter) {
        ClinicalAssistantSettings settings = assistant.authorizeRealtimeSpeech(encounter);
        ExecutionContext context = contexts.requireCurrent();
        Owner owner = owner(context, encounter);
        URI configured = settings.speechEndpoint();
        if (!isAvailable(settings)) {
            throw failure("AI_REALTIME_SPEECH_UNAVAILABLE", "请先配置百炼语音地址及密钥。", HttpStatus.SERVICE_UNAVAILABLE);
        }
        URI uri = ClinicalAiRequestOptions.resolveRealtimeSpeechUri(configured);
        String realtimeModel = ClinicalAiRequestOptions.resolveRealtimeSpeechModel(settings.speechModel());
        Session session = new Session(owner);
        synchronized (sessions) {
            if (sessions.size() >= MAX_SESSIONS) throw failure("AI_REALTIME_SPEECH_BUSY", "实时语音连接繁忙，请稍后重试。", HttpStatus.SERVICE_UNAVAILABLE);
            sessions.put(session.id, session);
        }
        try {
            WebSocket socket = http.newWebSocketBuilder().connectTimeout(Duration.ofSeconds(5))
                    .header("Authorization", "Bearer " + settings.apiKey()).buildAsync(uri, session).join();
            session.runTask(socket, settings.provider(), realtimeModel).join();
            return new RealtimeSpeechStarted(session.id);
        } catch (RuntimeException ex) {
            sessions.remove(session.id); session.close(SpeechCallMetadata.failureOutcome(ex));
            throw failure("AI_REALTIME_SPEECH_CONNECT_FAILED", "实时语音连接失败，请检查百炼配置。", HttpStatus.BAD_GATEWAY);
        }
    }

    public RealtimeSpeechEvents exchange(Long encounter, String id, byte[] audio, boolean finish) {
        assistant.authorizeRealtimeSpeech(encounter);
        Session s = sessions.get(id);
        if (s == null || !s.owner.equals(owner(contexts.requireCurrent(), encounter)))
            throw failure("AI_REALTIME_SPEECH_SESSION_NOT_FOUND", "实时语音会话不存在或已结束。", HttpStatus.NOT_FOUND);
        synchronized (s) {
            s.lastActivity = System.currentTimeMillis();
            if (audio != null && audio.length > 0) {
                if (audio.length > MAX_CHUNK || (audio.length & 1) != 0)
                    throw failure("AI_REALTIME_SPEECH_AUDIO_INVALID", "音频数据格式或大小不正确。", HttpStatus.BAD_REQUEST);
                if (!s.ready || s.closed || s.finishing) throw failure("AI_REALTIME_SPEECH_NOT_READY", "实时语音连接尚未就绪或已经结束。", HttpStatus.CONFLICT);
                try { s.socket.sendBinary(ByteBuffer.wrap(audio), true).join(); }
                catch (RuntimeException ex) { s.fail(SpeechCallMetadata.failureOutcome(ex)); }
            }
            if (finish && !s.finishing && !s.closed) {
                s.finishing = true;
                try { s.socket.sendText(json.write(Map.of("header", Map.of("action", "finish-task", "task_id", s.taskId, "streaming", "duplex"), "payload", Map.of("input", Map.of()))), true).join(); }
                catch (RuntimeException ex) { s.fail(SpeechCallMetadata.failureOutcome(ex)); }
            }
            List<RealtimeSpeechEvent> events = List.copyOf(s.events); s.events.clear();
            if (s.closed) sessions.remove(id, s);
            return new RealtimeSpeechEvents(events, s.closed);
        }
    }

    public void attachBridge(Long encounter, String id, Long tenantId, Long userId, ClientBridge bridge) {
        Session s = sessions.get(id);
        if (s == null || !s.owner.matchesUser(tenantId, userId, encounter)) {
            throw failure("AI_REALTIME_SPEECH_SESSION_NOT_FOUND", "实时语音会话不存在或已结束。", HttpStatus.NOT_FOUND);
        }
        List<RealtimeSpeechEvent> pending;
        boolean alreadyClosed;
        synchronized (s) {
            if (s.clientBridge != null) {
                throw failure("AI_REALTIME_SPEECH_NOT_READY", "实时语音连接已被占用。", HttpStatus.CONFLICT);
            }
            s.lastActivity = System.currentTimeMillis();
            s.clientBridge = bridge;
            pending = List.copyOf(s.events);
            s.events.clear();
            alreadyClosed = s.closed;
            if (alreadyClosed) sessions.remove(id, s);
        }
        for (int i = 0; i < pending.size(); i++) {
            boolean lastClosed = alreadyClosed && i == pending.size() - 1;
            bridge.sendEvent(pending.get(i), lastClosed);
        }
        if (alreadyClosed) bridge.close();
    }

    public void receiveAudioFrame(Long encounter, String id, Long tenantId, Long userId, byte[] audio) {
        Session s = sessions.get(id);
        if (s == null || !s.owner.matchesUser(tenantId, userId, encounter)) {
            throw failure("AI_REALTIME_SPEECH_SESSION_NOT_FOUND", "实时语音会话不存在或已结束。", HttpStatus.NOT_FOUND);
        }
        synchronized (s) {
            s.lastActivity = System.currentTimeMillis();
            if (audio == null || audio.length == 0) return;
            if (audio.length > MAX_CHUNK || (audio.length & 1) != 0) {
                throw failure("AI_REALTIME_SPEECH_AUDIO_INVALID", "音频数据格式或大小不正确。", HttpStatus.BAD_REQUEST);
            }
            if (!s.ready || s.closed || s.finishing) {
                throw failure("AI_REALTIME_SPEECH_NOT_READY", "实时语音连接尚未就绪或已经结束。", HttpStatus.CONFLICT);
            }
            try { s.socket.sendBinary(ByteBuffer.wrap(audio), true).join(); }
            catch (RuntimeException ex) { s.fail("FAILED"); }
        }
    }

    public void finishFromBridge(Long encounter, String id, Long tenantId, Long userId) {
        Session s = sessions.get(id);
        if (s == null || !s.owner.matchesUser(tenantId, userId, encounter)) return;
        synchronized (s) {
            s.lastActivity = System.currentTimeMillis();
            if (!s.finishing && !s.closed) {
                s.finishing = true;
                try {
                    s.socket.sendText(json.write(Map.of("header", Map.of("action", "finish-task", "task_id", s.taskId, "streaming", "duplex"),
                            "payload", Map.of("input", Map.of()))), true).join();
                } catch (RuntimeException ex) { s.fail("FAILED"); }
            }
        }
    }

    public void detachBridge(Long encounter, String id, ClientBridge bridge) {
        Session s = sessions.get(id);
        if (s == null || !s.owner.encounter.equals(encounter)) return;
        boolean shouldClose = false;
        synchronized (s) {
            if (s.clientBridge == bridge) {
                s.clientBridge = null;
                shouldClose = true;
            }
        }
        if (shouldClose && sessions.remove(id, s)) {
            s.close("CANCELLED");
        }
    }

    public void cancel(Long encounter, String id) {
        assistant.authorizeRealtimeSpeech(encounter);
        Session s = sessions.get(id);
        if (s == null || !s.owner.equals(owner(contexts.requireCurrent(), encounter)))
            throw failure("AI_REALTIME_SPEECH_SESSION_NOT_FOUND", "实时语音会话不存在或已结束。", HttpStatus.NOT_FOUND);
        if (sessions.remove(id, s)) s.close("CANCELLED");
    }

    public static boolean isEndpointAllowed(URI endpoint) {
        String host = endpoint == null ? null : endpoint.getHost();
        if (endpoint == null || host == null || endpoint.getUserInfo() != null) return false;
        // Plaintext is permitted only to an explicitly configured local reverse proxy.
        // Do not resolve arbitrary names here: their DNS result could change before connection.
        String scheme = endpoint.getScheme();
        if ("http".equalsIgnoreCase(scheme) || "ws".equalsIgnoreCase(scheme)) {
            return "127.0.0.1".equals(host);
        }
        return ("https".equalsIgnoreCase(scheme) || "wss".equalsIgnoreCase(scheme))
                && (host.equalsIgnoreCase("dashscope.aliyuncs.com") || host.equalsIgnoreCase("dashscope-intl.aliyuncs.com")
                || host.toLowerCase(java.util.Locale.ROOT).endsWith(".maas.aliyuncs.com"));
    }

    public static boolean isAvailable(ClinicalAssistantSettings settings) {
        if (!settings.speechAvailable() || settings.apiKey() == null) return false;
        return isEndpointAllowed(settings.speechEndpoint());
    }

    public record RealtimeProbeResult(boolean success, int statusCode, long latencyMs, String message, String detail) {}

    /** 通过真实 WebSocket 握手 + run-task 验证百炼流式语音模型（如 qwen-audio-3.0-asr-flash-streaming）可用性。 */
    public static RealtimeProbeResult probeRealtimeConnection(
            HttpClient http, JsonCodec json, URI configuredEndpoint, String configuredModel, String apiKey, Duration timeout) {
        long start = System.nanoTime();
        if (!isEndpointAllowed(configuredEndpoint)) {
            return new RealtimeProbeResult(false, 400, 0,
                    "实时语音地址不在允许范围内，请使用百炼官方域名（*.maas.aliyuncs.com / dashscope.aliyuncs.com）或 127.0.0.1 本地代理。",
                    null);
        }
        if (apiKey == null || apiKey.isBlank()) {
            return new RealtimeProbeResult(false, 401, 0, "请先配置百炼语音模型 API Key。", null);
        }
        URI wsUri = ClinicalAiRequestOptions.resolveRealtimeSpeechUri(configuredEndpoint);
        String model = ClinicalAiRequestOptions.resolveRealtimeSpeechModel(configuredModel);
        String taskId = randomId(true);
        CompletableFuture<String> outcome = new CompletableFuture<>();
        WebSocket.Listener listener = new WebSocket.Listener() {
            private final StringBuilder fragments = new StringBuilder();
            @Override public void onOpen(WebSocket ws) { ws.request(1); }
            @Override public java.util.concurrent.CompletionStage<?> onText(WebSocket ws, CharSequence data, boolean last) {
                fragments.append(data);
                if (last) {
                    try {
                        JsonNode root = json.readTree(fragments.toString());
                        String ev = root.path("header").path("event").asString("");
                        if ("task-started".equals(ev)) {
                            outcome.complete("OK");
                        } else if ("task-failed".equals(ev)) {
                            String errMsg = root.path("header").path("error_message").asString("模型任务启动被拒绝");
                            outcome.complete("FAILED:" + errMsg);
                        }
                    } catch (RuntimeException ex) {
                        outcome.complete("FAILED:返回报文解析失败");
                    }
                    fragments.setLength(0);
                }
                ws.request(1);
                return CompletableFuture.completedFuture(null);
            }
            @Override public java.util.concurrent.CompletionStage<?> onClose(WebSocket ws, int statusCode, String reason) {
                if (!outcome.isDone()) outcome.complete("FAILED:连接被关闭(" + statusCode + ")");
                return CompletableFuture.completedFuture(null);
            }
            @Override public void onError(WebSocket ws, Throwable error) {
                if (!outcome.isDone()) outcome.completeExceptionally(error);
            }
        };

        WebSocket ws = null;
        try {
            long timeoutSec = Math.max(3L, timeout == null ? 10L : timeout.toSeconds());
            ws = http.newWebSocketBuilder()
                    .connectTimeout(Duration.ofSeconds(Math.min(timeoutSec, 10L)))
                    .header("Authorization", "Bearer " + apiKey)
                    .buildAsync(wsUri, listener)
                    .get(timeoutSec, TimeUnit.SECONDS);
            ws.sendText(json.write(Map.of(
                    "header", Map.of("action", "run-task", "task_id", taskId, "streaming", "duplex"),
                    "payload", Map.of("task_group", "audio", "task", "asr", "function", "recognition",
                            "model", model, "parameters", REALTIME_ASR_PARAMETERS,
                            "input", Map.of()))), true).get(timeoutSec, TimeUnit.SECONDS);
            String res = outcome.get(timeoutSec, TimeUnit.SECONDS);
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            if ("OK".equals(res)) {
                try {
                    ws.sendText(json.write(Map.of(
                            "header", Map.of("action", "finish-task", "task_id", taskId, "streaming", "duplex"),
                            "payload", Map.of("input", Map.of()))), true);
                    ws.sendClose(WebSocket.NORMAL_CLOSURE, "probe-ok");
                } catch (RuntimeException ignored) { /* best-effort cleanup */ }
                return new RealtimeProbeResult(true, 200, latencyMs,
                        "实时语音流式连接测试成功（WebSocket · " + model + "）。", null);
            }
            String reason = res.startsWith("FAILED:") ? res.substring("FAILED:".length()) : res;
            return new RealtimeProbeResult(false, 400, latencyMs,
                    "实时语音模型启动失败（" + model + "）：" + reason, reason);
        } catch (java.util.concurrent.TimeoutException ex) {
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            return new RealtimeProbeResult(false, 504, latencyMs,
                    "实时语音 WebSocket 连接超时，请检查百炼地址与网络连通性。", ex.getMessage());
        } catch (Exception ex) {
            long latencyMs = (System.nanoTime() - start) / 1_000_000;
            Throwable cause = ex.getCause() != null ? ex.getCause() : ex;
            return new RealtimeProbeResult(false, 502, latencyMs,
                    "实时语音 WebSocket 握手失败，请核实服务地址、模型标识（" + model + "）与 API Key。",
                    cause.getMessage());
        } finally {
            if (ws != null && !ws.isOutputClosed()) {
                try { ws.abort(); } catch (RuntimeException ignored) { /* ignore */ }
            }
        }
    }

    private static String randomId(boolean task) {
        byte[] bytes = new byte[16]; RANDOM.nextBytes(bytes);
        if (task) { bytes[6] = (byte) ((bytes[6] & 0x0f) | 0x40); bytes[8] = (byte) ((bytes[8] & 0x3f) | 0x80); }
        String hex = HexFormat.of().formatHex(bytes);
        return task ? hex.substring(0, 8) + "-" + hex.substring(8, 12) + "-" + hex.substring(12, 16)
                + "-" + hex.substring(16, 20) + "-" + hex.substring(20) : hex;
    }

    private Owner owner(ExecutionContext c, Long encounter) { return new Owner(c.tenantId(), c.subjectId(), c.organizationId(), c.departmentId(), c.practitionerId(), encounter); }
    private BusinessException failure(String code, String message, HttpStatus status) { return new BusinessException(code, message, status); }
    void expire() {
        long now = System.currentTimeMillis();
        sessions.forEach((id, s) -> { if (now - s.lastActivity > IDLE_MILLIS || now - s.created > MAX_MILLIS) { if (sessions.remove(id, s)) s.close("TIMEOUT"); } });
    }
    @PreDestroy public void shutdown() { cleaner.shutdownNow(); sessions.values().forEach(s -> s.close("CANCELLED")); sessions.clear(); }

    private final class Session implements WebSocket.Listener {
        final String id = randomId(false); final String taskId = randomId(true);
        final Owner owner; final long created = System.currentTimeMillis(); volatile long lastActivity = created;
        final List<RealtimeSpeechEvent> events = new ArrayList<>(); final StringBuilder fragments = new StringBuilder();
        volatile WebSocket socket; volatile ClientBridge clientBridge; boolean ready; boolean finishing; boolean closed;
        ModelCallRecorder.Attempt attempt;
        Session(Owner owner) { this.owner = owner; }

        synchronized CompletableFuture<WebSocket> runTask(WebSocket connected, String provider, String realtimeModel) {
            socket = connected;
            if (closed) {
                socket.abort();
                throw new IllegalStateException("Realtime speech session already closed");
            }
            String message = json.write(Map.of("header", Map.of("action", "run-task", "task_id", taskId, "streaming", "duplex"),
                    "payload", Map.of("task_group", "audio", "task", "asr", "function", "recognition",
                            "model", realtimeModel, "parameters", REALTIME_ASR_PARAMETERS, "input", Map.of())));
            attempt = recorder.begin("SPEECH_REALTIME", provider, realtimeModel);
            return socket.sendText(message, true);
        }

        @Override public void onOpen(WebSocket ws) { ws.request(1); }
        @Override public synchronized java.util.concurrent.CompletionStage<?> onText(WebSocket ws, CharSequence data, boolean last) {
            if (closed) return CompletableFuture.completedFuture(null);
            fragments.append(data);
            if (last) {
                try {
                    JsonNode root = json.readTree(fragments.toString());
                    String type = root.path("header").path("event").asString("");
                    if (attempt != null) SpeechCallMetadata.recordUsage(attempt, root.path("payload").path("usage"));
                    if ("task-started".equals(type)) { ready = true; add(new RealtimeSpeechEvent("ready", "", false)); }
                    else if ("result-generated".equals(type)) {
                        JsonNode sentence = root.path("payload").path("output").path("sentence");
                        String text = sentence.path("text").asString("");
                        if (!text.isBlank()) {
                            if (attempt != null) attempt.firstVisible();
                            add(new RealtimeSpeechEvent("text", text, sentence.path("sentence_end").asBoolean(false)));
                        }
                    } else if ("task-finished".equals(type)) {
                        if (!closed) {
                            finish("SUCCESS");
                            add(new RealtimeSpeechEvent("finished", "", true));
                            ws.sendClose(WebSocket.NORMAL_CLOSURE, "finished");
                        }
                    }
                    else if ("task-failed".equals(type)) fail("FAILED");
                } catch (RuntimeException ex) { fail(SpeechCallMetadata.failureOutcome(ex)); }
                fragments.setLength(0);
            }
            ws.request(1); return CompletableFuture.completedFuture(null);
        }
        @Override public synchronized java.util.concurrent.CompletionStage<?> onClose(WebSocket ws, int code, String reason) { if (!closed) fail("FAILED"); return CompletableFuture.completedFuture(null); }
        @Override public synchronized void onError(WebSocket ws, Throwable error) { if (!closed) fail(SpeechCallMetadata.failureOutcome(error)); }
        synchronized void add(RealtimeSpeechEvent e) {
            ClientBridge bridge = clientBridge;
            if (bridge != null) {
                bridge.sendEvent(e, closed);
                if (closed) {
                    sessions.remove(id, this);
                    clientBridge = null;
                    bridge.close();
                }
                return;
            }
            if (events.size() >= 256) { fail("FAILED"); return; }
            events.add(e);
        }
        private void finish(String outcome) {
            if (closed) return;
            closed = true;
            if (attempt != null) attempt.finish(outcome);
        }
        synchronized void fail(String outcome) {
            if (!closed) {
                finish(outcome);
                RealtimeSpeechEvent err = new RealtimeSpeechEvent("error", "实时语音连接中断，请重新开始。", false);
                ClientBridge bridge = clientBridge;
                if (bridge != null) {
                    sessions.remove(id, this);
                    clientBridge = null;
                    bridge.sendEvent(err, true);
                    bridge.close();
                } else {
                    events.clear();
                    events.add(err);
                }
            }
            if (socket != null) socket.abort();
        }
        synchronized void close(String outcome) {
            finish(outcome);
            ClientBridge bridge = clientBridge;
            clientBridge = null;
            if (bridge != null) bridge.close();
            if (socket != null) socket.abort();
        }
    }
}
