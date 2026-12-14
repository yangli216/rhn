package com.rhn.ai.application;

import com.rhn.shared.api.BusinessException;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.time.Duration;
import java.util.Set;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ClinicalRealtimeSpeechServiceTest {
    @Test void streamsEventsBindsOwnerAndClosesOnDisconnect() {
        var assistant = mock(ClinicalAssistantApplicationService.class);
        var contexts = mock(ExecutionContextProvider.class);
        var http = mock(HttpClient.class);
        var builder = mock(WebSocket.Builder.class, RETURNS_SELF);
        var socket = mock(WebSocket.class);
        var listener = org.mockito.ArgumentCaptor.forClass(WebSocket.Listener.class);
        when(http.newWebSocketBuilder()).thenReturn(builder);
        when(builder.buildAsync(any(URI.class), listener.capture())).thenReturn(CompletableFuture.completedFuture(socket));
        when(socket.sendText(anyString(), eq(true))).thenReturn(CompletableFuture.completedFuture(socket));
        when(socket.sendBinary(any(), eq(true))).thenReturn(CompletableFuture.completedFuture(socket));
        when(contexts.requireCurrent()).thenReturn(context(1L));
        when(assistant.authorizeRealtimeSpeech(7L)).thenReturn(settings());
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin("SPEECH_REALTIME", "test", "qwen-audio-3.0-asr-flash-streaming")).thenReturn(attempt);
        var service = new ClinicalRealtimeSpeechService(assistant, contexts, codec(), http, recorder);
        try {
            String id = service.start(7L).sessionId();
            var runTaskPayload = org.mockito.ArgumentCaptor.forClass(String.class);
            verify(socket).sendText(runTaskPayload.capture(), eq(true));
            JsonNode runTaskParams = new ObjectMapper().readTree(runTaskPayload.getValue())
                    .path("payload").path("parameters");
            assertEquals(16000, runTaskParams.path("sample_rate").asInt());
            assertFalse(runTaskParams.path("semantic_punctuation_enabled").asBoolean(true));
            assertEquals(450, runTaskParams.path("max_sentence_silence").asInt());
            listener.getValue().onText(socket, "{\"header\":{\"event\":\"task-started\"}}", true);
            var ready = service.exchange(7L, id, new byte[]{1, 2}, false);
            assertEquals("ready", ready.events().getFirst().type());
            verify(socket).sendBinary(any(), eq(true));
            listener.getValue().onText(socket, "{\"header\":{\"event\":\"result-generated\"},\"payload\":{\"output\":{\"sentence\":{\"text\":\"咳嗽\",\"sentence_end\":true}}}}", true);
            assertEquals("咳嗽", service.exchange(7L, id, new byte[0], false).events().getFirst().text());
            when(contexts.requireCurrent()).thenReturn(context(2L));
            assertEquals("AI_REALTIME_SPEECH_SESSION_NOT_FOUND", assertThrows(BusinessException.class,
                    () -> service.exchange(7L, id, new byte[0], false)).code());
            when(contexts.requireCurrent()).thenReturn(context(1L));
            listener.getValue().onError(socket, new RuntimeException("disconnect"));
            var closed = service.exchange(7L, id, new byte[0], false);
            assertTrue(closed.closed()); assertEquals("error", closed.events().getFirst().type());
            verify(socket).abort();
            listener.getValue().onClose(socket, 1006, "closed");
            verify(recorder).begin("SPEECH_REALTIME", "test", "qwen-audio-3.0-asr-flash-streaming");
            verify(attempt).firstVisible();
            verify(attempt).finish("FAILED");
            verifyNoMoreInteractions(recorder, attempt);
        } finally { service.shutdown(); }
    }
    @ParameterizedTest
    @ValueSource(strings = {"CONNECT_FAILED", "SUCCESS", "CANCELLED"})
    void recordsOneTerminalOutcomeOnlyAfterRunTask(String scenario) {
        var assistant = mock(ClinicalAssistantApplicationService.class);
        var contexts = mock(ExecutionContextProvider.class);
        var http = mock(HttpClient.class);
        var socket = mock(WebSocket.class);
        var builder = mock(WebSocket.Builder.class, RETURNS_SELF);
        var listener = org.mockito.ArgumentCaptor.forClass(WebSocket.Listener.class);
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(contexts.requireCurrent()).thenReturn(context(1L));
        when(assistant.authorizeRealtimeSpeech(7L)).thenReturn(settings());
        when(http.newWebSocketBuilder()).thenReturn(builder);
        when(builder.buildAsync(any(URI.class), listener.capture())).thenReturn("CONNECT_FAILED".equals(scenario)
                ? CompletableFuture.failedFuture(new java.net.ConnectException()) : CompletableFuture.completedFuture(socket));
        when(socket.sendText(anyString(), eq(true))).thenReturn(CompletableFuture.completedFuture(socket));
        when(recorder.begin(anyString(), anyString(), anyString())).thenReturn(attempt);
        var service = new ClinicalRealtimeSpeechService(assistant, contexts, codec(), http, recorder);
        try {
            if ("CONNECT_FAILED".equals(scenario)) {
                assertEquals("AI_REALTIME_SPEECH_CONNECT_FAILED", assertThrows(BusinessException.class, () -> service.start(7L)).code());
                verifyNoInteractions(recorder, attempt);
                return;
            }
            String id = service.start(7L).sessionId();
            if ("CANCELLED".equals(scenario)) {
                service.cancel(7L, id);
            } else {
                listener.getValue().onText(socket, """
                        {"header":{"event":"task-finished"},"payload":{"usage":{"output_tokens":2,"total_tokens":7}}}
                        """, true);
                verify(attempt).usage(null, 2L, 7L);
                assertTrue(service.exchange(7L, id, new byte[0], false).closed());
            }
            listener.getValue().onError(socket, new RuntimeException());
            listener.getValue().onClose(socket, 1000, "closed");
            verify(recorder).begin("SPEECH_REALTIME", "test", "qwen-audio-3.0-asr-flash-streaming");
            verify(attempt).finish(scenario);
            verifyNoMoreInteractions(recorder, attempt);
        } finally { service.shutdown(); }
    }

    @Test void localProxyUsesPlainWebSocketAndRejectsOtherPlaintextHosts() {
        var assistant = mock(ClinicalAssistantApplicationService.class);
        var contexts = mock(ExecutionContextProvider.class);
        var http = mock(HttpClient.class);
        var builder = mock(WebSocket.Builder.class, RETURNS_SELF);
        var socket = mock(WebSocket.class);
        when(http.newWebSocketBuilder()).thenReturn(builder);
        when(builder.buildAsync(any(URI.class), any())).thenReturn(CompletableFuture.completedFuture(socket));
        when(socket.sendText(anyString(), eq(true))).thenReturn(CompletableFuture.completedFuture(socket));
        when(contexts.requireCurrent()).thenReturn(context(1L));
        when(assistant.authorizeRealtimeSpeech(7L)).thenReturn(settings("http://127.0.0.1:18081/api/v1/services/aigc/multimodal-generation/generation"));
        var service = new ClinicalRealtimeSpeechService(assistant, contexts, codec(), http);
        try {
            service.start(7L);
            verify(builder).buildAsync(eq(URI.create("ws://127.0.0.1:18081/api-ws/v1/inference")), any());
            verify(builder).header("Authorization", "Bearer secret");
            assertFalse(ClinicalRealtimeSpeechService.isAvailable(settings("http://example.com:18081/api")));
            assertFalse(ClinicalRealtimeSpeechService.isAvailable(settings("http://rhn-bailian-ssh-proxy.aliyuncs.com:18081/api")));
            assertFalse(ClinicalRealtimeSpeechService.isAvailable(settings("http://user@127.0.0.1:18081/api")));
            assertTrue(ClinicalRealtimeSpeechService.isAvailable(settings("https://dashscope.aliyuncs.com/api")));
        } finally { service.shutdown(); }
    }

    @Test void bridgesWebSocketClientFramesAndRejectsUnauthorizedAttach() {
        var assistant = mock(ClinicalAssistantApplicationService.class);
        var contexts = mock(ExecutionContextProvider.class);
        var http = mock(HttpClient.class);
        var builder = mock(WebSocket.Builder.class, RETURNS_SELF);
        var socket = mock(WebSocket.class);
        var listener = org.mockito.ArgumentCaptor.forClass(WebSocket.Listener.class);
        when(http.newWebSocketBuilder()).thenReturn(builder);
        when(builder.buildAsync(any(URI.class), listener.capture())).thenReturn(CompletableFuture.completedFuture(socket));
        when(socket.sendText(anyString(), eq(true))).thenReturn(CompletableFuture.completedFuture(socket));
        when(socket.sendBinary(any(), eq(true))).thenReturn(CompletableFuture.completedFuture(socket));
        when(socket.sendClose(anyInt(), anyString())).thenReturn(CompletableFuture.completedFuture(socket));
        when(contexts.requireCurrent()).thenReturn(context(1L));
        when(assistant.authorizeRealtimeSpeech(7L)).thenReturn(settings());

        var service = new ClinicalRealtimeSpeechService(assistant, contexts, codec(), http);
        try {
            String id = service.start(7L).sessionId();
            // 提前到达的 ready 事件在桥接附着时立即回放给客户端
            listener.getValue().onText(socket, "{\"header\":{\"event\":\"task-started\"}}", true);

            // 非本人用户附着被拒绝
            var otherBridge = mock(ClinicalRealtimeSpeechService.ClientBridge.class);
            assertEquals("AI_REALTIME_SPEECH_SESSION_NOT_FOUND", assertThrows(BusinessException.class,
                    () -> service.attachBridge(7L, id, 1L, 2L, otherBridge)).code());

            // 本人单次附着成功并立刻收到 ready 事件
            var bridge = mock(ClinicalRealtimeSpeechService.ClientBridge.class);
            service.attachBridge(7L, id, 1L, 1L, bridge);
            verify(bridge).sendEvent(eq(new ClinicalRealtimeSpeechService.RealtimeSpeechEvent("ready", "", false)), eq(false));

            // 禁止二次重复附着
            assertEquals("AI_REALTIME_SPEECH_NOT_READY", assertThrows(BusinessException.class,
                    () -> service.attachBridge(7L, id, 1L, 1L, otherBridge)).code());

            // 二进制 PCM 帧直接转发至百炼上游 WebSocket
            service.receiveAudioFrame(7L, id, 1L, 1L, new byte[]{1, 2, 3, 4});
            verify(socket).sendBinary(any(), eq(true));

            // 上游实时吐字零延迟直推客户端桥接
            listener.getValue().onText(socket, "{\"header\":{\"event\":\"result-generated\"},\"payload\":{\"output\":{\"sentence\":{\"text\":\"咽痛\",\"sentence_end\":true}}}}", true);
            verify(bridge).sendEvent(eq(new ClinicalRealtimeSpeechService.RealtimeSpeechEvent("text", "咽痛", true)), eq(false));

            // 客户端发送 finish 后通知百炼结束，收到 task-finished 自动推送关闭
            service.finishFromBridge(7L, id, 1L, 1L);
            listener.getValue().onText(socket, "{\"header\":{\"event\":\"task-finished\"}}", true);
            verify(bridge).sendEvent(eq(new ClinicalRealtimeSpeechService.RealtimeSpeechEvent("finished", "", true)), eq(true));
            verify(bridge).close();
        } finally { service.shutdown(); }
    }

    @Test void supportsConfiguredStreamingModelAndWssEndpointWithRealtimeProbe() {
        var assistant = mock(ClinicalAssistantApplicationService.class);
        var contexts = mock(ExecutionContextProvider.class);
        var http = mock(HttpClient.class);
        var builder = mock(WebSocket.Builder.class, RETURNS_SELF);
        var socket = mock(WebSocket.class);
        var listener = org.mockito.ArgumentCaptor.forClass(WebSocket.Listener.class);
        var payloadSent = org.mockito.ArgumentCaptor.forClass(String.class);
        when(http.newWebSocketBuilder()).thenReturn(builder);
        when(builder.buildAsync(any(URI.class), listener.capture())).thenAnswer(inv -> {
            return CompletableFuture.completedFuture(socket);
        });
        when(socket.sendText(payloadSent.capture(), eq(true))).thenAnswer(inv -> {
            String text = inv.getArgument(0, String.class);
            if (text.contains("\"run-task\"")) {
                listener.getValue().onText(socket, "{\"header\":{\"event\":\"task-started\"}}", true);
            }
            return CompletableFuture.completedFuture(socket);
        });
        when(socket.sendClose(anyInt(), anyString())).thenReturn(CompletableFuture.completedFuture(socket));
        when(contexts.requireCurrent()).thenReturn(context(1L));

        String wssUrl = "wss://ws-demo.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference";
        var streamingSettings = new ClinicalAssistantSettings("MODEL", "test", "model", Duration.ofMinutes(30),
                "https://example.com/chat", "secret", Duration.ofSeconds(5), 1200,
                wssUrl, "qwen-audio-3.0-asr-flash-streaming", 1024, "", "", 5);
        assertTrue(ClinicalRealtimeSpeechService.isAvailable(streamingSettings));
        assertEquals("qwen-audio-3.0-asr-flash-streaming",
                ClinicalAiRequestOptions.resolveRealtimeSpeechModel("qwen-audio-3.0-asr-flash-streaming"));
        assertEquals("qwen-audio-3.0-asr-flash",
                ClinicalAiRequestOptions.resolveBatchQwenAudioModel("qwen-audio-3.0-asr-flash-streaming"));

        when(assistant.authorizeRealtimeSpeech(9L)).thenReturn(streamingSettings);
        var service = new ClinicalRealtimeSpeechService(assistant, contexts, codec(), http);
        try {
            service.start(9L);
            verify(builder).buildAsync(eq(URI.create(wssUrl)), any());
            assertTrue(payloadSent.getValue().contains("\"model\":\"qwen-audio-3.0-asr-flash-streaming\""));
        } finally { service.shutdown(); }

        var probe = ClinicalRealtimeSpeechService.probeRealtimeConnection(
                http, codec(), URI.create(wssUrl), "qwen-audio-3.0-asr-flash-streaming", "secret", Duration.ofSeconds(5));
        assertTrue(probe.success());
        assertTrue(probe.message().contains("qwen-audio-3.0-asr-flash-streaming"));
    }
    private ExecutionContext context(Long subject) {
        return new ExecutionContext(1L, subject, "doctor", "test", Set.of(), 2L, 3L, "ALL", Set.of(), Set.of(), 4L);
    }
    private ClinicalAssistantSettings settings() {
        return settings("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions");
    }
    private ClinicalAssistantSettings settings(String speechEndpoint) {
        return new ClinicalAssistantSettings("MODEL", "test", "model", Duration.ofMinutes(30),
                "https://example.com/chat", "secret", Duration.ofSeconds(5), 1200,
                speechEndpoint, "qwen3-asr-flash", 1024, "", "", 5);
    }
    private JsonCodec codec() {
        ObjectMapper mapper = new ObjectMapper();
        return new JsonCodec() {
            public String write(Object value) { return mapper.writeValueAsString(value); }
            public JsonNode readTree(String value) { return mapper.readTree(value); }
            public <T> T read(String value, Class<T> type) { return mapper.readValue(value, type); }
            @SuppressWarnings("unchecked") public java.util.Map<String, Object> readObject(String value) { return mapper.readValue(value, java.util.LinkedHashMap.class); }
        };
    }
}
