package com.rhn.ai.application;

import com.rhn.shared.api.BusinessException;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import org.junit.jupiter.api.Test;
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
        var service = new ClinicalRealtimeSpeechService(assistant, contexts, codec(), http);
        try {
            String id = service.start(7L).sessionId();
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
