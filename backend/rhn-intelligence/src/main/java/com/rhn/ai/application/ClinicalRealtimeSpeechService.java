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
    private record Owner(Long tenant, Long user, Long organization, Long department, Long practitioner, Long encounter) {}

    public RealtimeSpeechStarted start(Long encounter) {
        ClinicalAssistantSettings settings = assistant.authorizeRealtimeSpeech(encounter);
        ExecutionContext context = contexts.requireCurrent();
        Owner owner = owner(context, encounter);
        URI configured = settings.speechEndpoint();
        String host = configured == null ? null : configured.getHost();
        if (!isAvailable(settings)) {
            throw failure("AI_REALTIME_SPEECH_UNAVAILABLE", "请先配置百炼语音地址及密钥。", HttpStatus.SERVICE_UNAVAILABLE);
        }
        String scheme = "http".equalsIgnoreCase(configured.getScheme()) ? "ws" : "wss";
        URI uri = URI.create(scheme + "://" + host + (configured.getPort() == -1 ? "" : ":" + configured.getPort()) + "/api-ws/v1/inference");
        Session session = new Session(owner);
        synchronized (sessions) {
            if (sessions.size() >= MAX_SESSIONS) throw failure("AI_REALTIME_SPEECH_BUSY", "实时语音连接繁忙，请稍后重试。", HttpStatus.SERVICE_UNAVAILABLE);
            sessions.put(session.id, session);
        }
        try {
            WebSocket socket = http.newWebSocketBuilder().connectTimeout(Duration.ofSeconds(5))
                    .header("Authorization", "Bearer " + settings.apiKey()).buildAsync(uri, session).join();
            session.runTask(socket, settings.provider()).join();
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

    public void cancel(Long encounter, String id) {
        assistant.authorizeRealtimeSpeech(encounter);
        Session s = sessions.get(id);
        if (s == null || !s.owner.equals(owner(contexts.requireCurrent(), encounter)))
            throw failure("AI_REALTIME_SPEECH_SESSION_NOT_FOUND", "实时语音会话不存在或已结束。", HttpStatus.NOT_FOUND);
        if (sessions.remove(id, s)) s.close("CANCELLED");
    }

    public static boolean isAvailable(ClinicalAssistantSettings settings) {
        URI endpoint = settings.speechEndpoint();
        String host = endpoint == null ? null : endpoint.getHost();
        if (!settings.speechAvailable() || settings.apiKey() == null || host == null
                || endpoint.getUserInfo() != null) return false;
        // Plaintext is permitted only to an explicitly configured local reverse proxy.
        // Do not resolve arbitrary names here: their DNS result could change before connection.
        if ("http".equalsIgnoreCase(endpoint.getScheme())) return "127.0.0.1".equals(host);
        return "https".equalsIgnoreCase(endpoint.getScheme())
                && (host.equalsIgnoreCase("dashscope.aliyuncs.com") || host.equalsIgnoreCase("dashscope-intl.aliyuncs.com")
                || host.toLowerCase(java.util.Locale.ROOT).endsWith(".maas.aliyuncs.com"));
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
        volatile WebSocket socket; boolean ready; boolean finishing; boolean closed;
        ModelCallRecorder.Attempt attempt;
        Session(Owner owner) { this.owner = owner; }

        synchronized CompletableFuture<WebSocket> runTask(WebSocket connected, String provider) {
            socket = connected;
            if (closed) {
                socket.abort();
                throw new IllegalStateException("Realtime speech session already closed");
            }
            String message = json.write(Map.of("header", Map.of("action", "run-task", "task_id", taskId, "streaming", "duplex"),
                    "payload", Map.of("task_group", "audio", "task", "asr", "function", "recognition",
                            "model", REALTIME_MODEL, "parameters", Map.of("format", "pcm", "sample_rate", 16000, "heartbeat", true), "input", Map.of())));
            attempt = recorder.begin("SPEECH_REALTIME", provider, REALTIME_MODEL);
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
                        add(new RealtimeSpeechEvent("finished", "", true));
                        if (!closed) {
                            finish("SUCCESS");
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
        synchronized void add(RealtimeSpeechEvent e) { if (events.size() >= 256) { fail("FAILED"); return; } events.add(e); }
        private void finish(String outcome) {
            if (closed) return;
            closed = true;
            if (attempt != null) attempt.finish(outcome);
        }
        synchronized void fail(String outcome) {
            if (!closed) {
                events.clear();
                events.add(new RealtimeSpeechEvent("error", "实时语音连接中断，请重新开始。", false));
            }
            close(outcome);
        }
        synchronized void close(String outcome) {
            finish(outcome);
            if (socket != null) socket.abort();
        }
    }
}
