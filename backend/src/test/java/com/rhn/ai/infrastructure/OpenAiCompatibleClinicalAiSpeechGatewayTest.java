package com.rhn.ai.infrastructure;

import com.rhn.ai.application.ClinicalAiModelException;
import com.rhn.ai.application.ClinicalAiSpeechGateway.SpeechRequest;
import com.rhn.ai.application.ClinicalAssistantSettings;
import com.rhn.ai.application.ModelCallRecorder;
import com.rhn.shared.json.JsonCodec;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class OpenAiCompatibleClinicalAiSpeechGatewayTest {
    private HttpServer server;
    private final JsonCodec jsonCodec = new TestJsonCodec();

    @AfterEach
    void stopServer() {
        if (server != null) server.stop(0);
    }

    @ParameterizedTest
    @ValueSource(strings = {"test-transcribe", "qwen3-asr-flash", "paraformer-v2", "sensevoice-v1"})
    void sendsAuthorizedMultipartRequestAndParsesTranscript(String model) throws Exception {
        AtomicReference<String> contentType = new AtomicReference<>();
        AtomicReference<String> authorization = new AtomicReference<>();
        AtomicReference<byte[]> requestBody = new AtomicReference<>();
        startServer(exchange -> {
            contentType.set(exchange.getRequestHeaders().getFirst("Content-Type"));
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            requestBody.set(exchange.getRequestBody().readAllBytes());
            byte[] response = "{\"text\":\"  患者咳嗽三天。  \"}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });

        var gateway = new OpenAiCompatibleClinicalAiSpeechGateway(settings("server-secret", model), jsonCodec);
        String result = gateway.transcribe(new SpeechRequest(
                "audio/webm", "clinical-dictation.webm", "audio-payload".getBytes(StandardCharsets.UTF_8), "zh"));

        assertEquals("患者咳嗽三天。", result);
        assertEquals("Bearer server-secret", authorization.get());
        assertTrue(contentType.get().startsWith("multipart/form-data; boundary=rhn-"));
        String body = new String(requestBody.get(), StandardCharsets.UTF_8);
        assertTrue(body.contains("name=\"model\"\r\n\r\n" + model + "\r\n"));
        assertTrue(body.contains("name=\"language\"\r\n\r\nzh"));
        assertTrue(body.contains("name=\"prompt\""));
        assertTrue(body.contains("name=\"file\"; filename=\"clinical-dictation.webm\""));
        assertTrue(body.contains("Content-Type: audio/webm"));
        assertTrue(body.contains("audio-payload"));
        assertTrue(body.endsWith("--\r\n"));
    }

    @Test
    void recordsOnlySubmittedRequestsAndKnownTokenCounts() throws Exception {
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin("SPEECH_TRANSCRIPTION", "test", "test-asr")).thenReturn(attempt);
        var client = mock(HttpClient.class);
        var settings = new ClinicalAssistantSettings("MODEL", "test", "model", Duration.ofMinutes(30),
                "https://model.example/chat", "test-key", Duration.ofSeconds(5), 1200,
                "https://speech.example/v1/audio/transcriptions", "test-asr", 1024, "", "", 5);
        var gateway = new OpenAiCompatibleClinicalAiSpeechGateway(settings, jsonCodec, client, System::nanoTime, recorder);
        ClinicalAssistantSettings unavailable = mock(ClinicalAssistantSettings.class);
        var input = new SpeechRequest("audio/wav", "a.wav", new byte[]{1, 2}, "zh");
        assertThrows(ClinicalAiModelException.class, () -> gateway.transcribe(input, unavailable));
        verifyNoInteractions(recorder, client);

        var result = response("""
                {"text":"示例", "usage":{"input_tokens":0,"output_tokens":-1,"total_tokens":"10","seconds":10}}
                """);
        when(client.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(result);
        assertEquals("示例", gateway.transcribe(input));
        var order = inOrder(recorder, client, attempt);
        order.verify(recorder).begin("SPEECH_TRANSCRIPTION", "test", "test-asr");
        order.verify(client).send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class));
        order.verify(attempt).usage(0L, null, null);
        order.verify(attempt).firstVisible();
        order.verify(attempt).finish("SUCCESS");
        verifyNoMoreInteractions(recorder, client, attempt);
    }

    @ParameterizedTest
    @CsvSource({
            "test-asr,/v1/audio/transcriptions,PROVIDER_REJECTED",
            "qwen3-asr-flash,/v1/chat/completions,QUOTA_EXHAUSTED",
            "qwen-audio-3.0-asr-flash,/services/aigc/multimodal-generation/generation,QUOTA_EXHAUSTED",
            "qwen3-asr-flash,/services/audio/asr/transcription,PROVIDER_REJECTED"
    })
    void preservesReportedSpeechUsageOnHttpRejection(String model, String path, ClinicalAiModelException.Reason reason) throws Exception {
        var client = mock(HttpClient.class);
        var result = response("""
                {"error":{"code":"insufficient_quota","message":"synthetic detail"},"usage":{"input_tokens":0,"completion_tokens":2,"total_tokens":"2","seconds":7}}
                """);
        when(result.statusCode()).thenReturn(403);
        when(client.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(result);
        var settings = new ClinicalAssistantSettings("MODEL", "test", "model", Duration.ofMinutes(30),
                "https://model.example/chat", "test-key", Duration.ofSeconds(5), 1200,
                "https://speech.example" + path, model, 1024, "", "", 5);
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin(anyString(), anyString(), anyString())).thenReturn(attempt);
        var gateway = new OpenAiCompatibleClinicalAiSpeechGateway(settings, jsonCodec, client, System::nanoTime, recorder);
        var error = assertThrows(ClinicalAiModelException.class, () -> gateway.transcribe(
                new SpeechRequest("audio/wav", "sample.wav", new byte[]{1}, "zh")));
        assertEquals(reason, error.reason());
        assertEquals(403, error.providerStatus());
        assertFalse(error.getMessage().contains("synthetic detail"));
        var order = inOrder(attempt);
        order.verify(attempt).usage(0L, 2L, null);
        order.verify(attempt).finish("FAILED");
        verifyNoMoreInteractions(attempt);
    }

    @Test
    void retainsUsageFromRejectedDashScopePollWhileRetryingNonJsonFailures() throws Exception {
        var client = mock(HttpClient.class);
        var quota = response("""
                {"usage":{"total_tokens":3}}
                """);
        when(quota.statusCode()).thenReturn(429);
        var busy = response("unavailable");
        when(busy.statusCode()).thenReturn(503);
        var submitted = response("""
                {"output":{"task_id":"example"}}
                """);
        var failed = response("""
                {"output":{"task_status":"FAILED"}}
                """);
        when(client.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class)))
                .thenReturn(submitted, quota, busy, failed);
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin(anyString(), anyString(), anyString())).thenReturn(attempt);
        var gateway = new OpenAiCompatibleClinicalAiSpeechGateway(dashScopeSettings(Duration.ofSeconds(5)),
                jsonCodec, client, () -> 0L, recorder);
        var error = assertThrows(ClinicalAiModelException.class, () -> gateway.transcribe(
                new SpeechRequest("audio/wav", "sample.wav", new byte[]{1}, "zh")));
        assertEquals("DashScope 语音识别任务失败", error.getMessage());
        var order = inOrder(attempt);
        order.verify(attempt).usage(null, null, 3L);
        order.verify(attempt).finish("FAILED");
        verifyNoMoreInteractions(attempt);
    }

    @Test
    void sendsQwenCompatibleAudioAndReadsText() throws Exception {
        AtomicReference<String> body = new AtomicReference<>();
        AtomicReference<String> authorization = new AtomicReference<>();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] response = "{\"choices\":[{\"message\":{\"content\":\" 咳嗽三天 \"}}]}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.start();
        var settings = new ClinicalAssistantSettings("MODEL", "test", "model", Duration.ofMinutes(30),
                "http://127.0.0.1:9/v1/chat/completions", "secret", Duration.ofSeconds(5), 1200,
                "http://127.0.0.1:" + server.getAddress().getPort() + "/v1/chat/completions",
                "qwen3-asr-flash", 1024, "", "", 5);
        var gateway = new OpenAiCompatibleClinicalAiSpeechGateway(settings, jsonCodec);
        assertEquals("咳嗽三天", gateway.transcribe(new SpeechRequest("audio/wav", "a.wav", new byte[]{1, 2, 3}, "zh")));
        assertEquals("Bearer secret", authorization.get());
        JsonNode request = jsonCodec.readTree(body.get());
        assertEquals("data:audio/wav;base64,AQID", request.path("messages").path(0).path("content").path(0).path("input_audio").path("data").asString());
        assertEquals("qwen3-asr-flash", request.path("model").asString());
    }

    @Test
    void sendsQwenAudioNativeRequestAndReadsTranscript() throws Exception {
        AtomicReference<String> body = new AtomicReference<>();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/services/aigc/multimodal-generation/generation", exchange -> {
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] response = "{\"output\":{\"text\":\"患者咳嗽三天，没有发热。\"}}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length); exchange.getResponseBody().write(response); exchange.close();
        });
        server.start();
        var settings = new ClinicalAssistantSettings("MODEL", "test", "model", Duration.ofMinutes(30),
                "http://127.0.0.1:9/v1/chat/completions", "secret", Duration.ofSeconds(5), 1200,
                "http://127.0.0.1:" + server.getAddress().getPort() + "/api/v1/services/aigc/multimodal-generation/generation",
                "qwen-audio-3.0-asr-flash", 1024, "", "", 5);
        var gateway = new OpenAiCompatibleClinicalAiSpeechGateway(settings, jsonCodec);
        assertEquals("患者咳嗽三天，没有发热。", gateway.transcribe(new SpeechRequest("audio/webm", "a.webm", new byte[]{1, 2, 3}, "zh")));
        JsonNode request = jsonCodec.readTree(body.get());
        assertEquals("webm", request.path("parameters").path("format").asString());
        assertEquals("data:audio/webm;base64,AQID", request.path("input").path("messages").path(0).path("content").path(0).path("input_audio").path("data").asString());
    }

    @Test
    void mapsQwenInsufficientQuotaWithoutExposingProviderDetails() throws Exception {
        HttpClient client = mock(HttpClient.class);
        @SuppressWarnings("unchecked") HttpResponse<String> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(403);
        when(response.body()).thenReturn("{\"error\":{\"code\":\"insufficient_quota\",\"message\":\"private detail\"}}");
        when(client.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(response);
        var settings = new ClinicalAssistantSettings("MODEL", "test", "model", Duration.ofMinutes(30),
                "http://example.com/chat", "secret", Duration.ofSeconds(5), 1200,
                "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", "qwen3-asr-flash", 1024, "", "", 5);
        var gateway = new OpenAiCompatibleClinicalAiSpeechGateway(settings, jsonCodec, client);
        var error = assertThrows(ClinicalAiModelException.class, () -> gateway.transcribe(new SpeechRequest("audio/wav", "a.wav", new byte[]{1}, "zh")));
        assertEquals(ClinicalAiModelException.Reason.QUOTA_EXHAUSTED, error.reason());
        assertFalse(error.getMessage().contains("private detail"));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', nullValues = "NULL", value = {
            "{\"code\":\"InvalidParameter\",\"message\":\"private detail\"}|InvalidParameter",
            "{\"error\":{\"code\":\"invalid_request.audio\"}}|invalid_request.audio",
            "{}|NULL",
            "not json|NULL",
            "{\"code\":\"bad code with spaces\"}|NULL",
            "{\"code\":\"含中文的错误\"}|NULL"})
    void keepsOnlyShortUpstreamErrorCodeOnQwenAudioRejection(String body, String expectedCode) throws Exception {
        HttpClient client = mock(HttpClient.class);
        @SuppressWarnings("unchecked") HttpResponse<String> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(400);
        when(response.body()).thenReturn(body);
        when(client.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(response);
        var settings = new ClinicalAssistantSettings("MODEL", "test", "model", Duration.ofMinutes(30),
                "http://example.com/chat", "secret", Duration.ofSeconds(5), 1200,
                "https://example.com/api/v1/services/aigc/multimodal-generation/generation",
                "qwen-audio-3.0-asr-flash", 1024, "", "", 5);
        var gateway = new OpenAiCompatibleClinicalAiSpeechGateway(settings, jsonCodec, client);
        var error = assertThrows(ClinicalAiModelException.class, () -> gateway.transcribe(
                new SpeechRequest("audio/webm", "a.webm", new byte[]{1}, "zh")));
        assertEquals(ClinicalAiModelException.Reason.PROVIDER_REJECTED, error.reason());
        assertEquals(400, error.providerStatus());
        assertEquals(expectedCode, error.providerCode());
        assertFalse(error.getMessage().contains("private detail"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/services/audio/asr/transcription", "/private-asr/submit", "/api/v1/private-asr/submit"})
    void sendsDashScopeAsrRequestAndPollsTranscript(String submitPath) throws Exception {
        AtomicReference<String> asyncHeader = new AtomicReference<>();
        AtomicReference<String> authorization = new AtomicReference<>();
        AtomicReference<String> submitBody = new AtomicReference<>();

        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        int port = server.getAddress().getPort();

        server.createContext(submitPath, exchange -> {
            asyncHeader.set(exchange.getRequestHeaders().getFirst("X-DashScope-Async"));
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            submitBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] response = "{\"output\":{\"task_id\":\"task-999\",\"task_status\":\"PENDING\"}}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });

        server.createContext((submitPath.startsWith("/api/v1/") ? "/api/v1" : "") + "/tasks/task-999", exchange -> {
            byte[] response = ("{\"output\":{\"task_id\":\"task-999\",\"task_status\":\"SUCCEEDED\","
                    + "\"results\":[{\"transcription_url\":\"http://127.0.0.1:" + port + "/results/trans-999\"}]}}")
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });

        server.createContext("/results/trans-999", exchange -> {
            byte[] response = "{\"transcripts\":[{\"text\":\"患者发热伴咽痛两日。\"}]}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.start();

        ClinicalAssistantSettings settings = new ClinicalAssistantSettings("MODEL", "test-provider", "test-model", Duration.ofMinutes(30),
                "http://127.0.0.1:9/v1/chat/completions", "dashscope-secret", Duration.ofSeconds(5), 1200,
                "http://127.0.0.1:" + port + submitPath,
                "qwen3-asr-flash", 20 * 1024 * 1024, "", "", 5);

        var gateway = new OpenAiCompatibleClinicalAiSpeechGateway(settings, jsonCodec);
        String result = gateway.transcribe(new SpeechRequest(
                "audio/wav", "test.wav", new byte[]{1, 2, 3}, "zh"));

        assertEquals("患者发热伴咽痛两日。", result);
        assertEquals("enable", asyncHeader.get());
        assertEquals("Bearer dashscope-secret", authorization.get());
        assertTrue(submitBody.get().contains("qwen3-asr-flash-filetrans"));
        assertTrue(submitBody.get().contains("data:audio/wav;base64,"));
    }

    @ParameterizedTest
    @CsvSource({
            "qwen3-asr-flash,https://speech.example:9443/private-asr?version=2",
            "paraformer-v2,https://speech.example/private-asr",
            "sensevoice-v1,https://speech.example/private-asr",
            "qwen3-asr-flash,https://dashscope-intl.aliyuncs.com/api/v1/services/audio/asr/transcription",
            "qwen3-asr-flash,https://dashscope.aliyuncs.com/misconfigured-path"
    })
    void honorsRuntimeEndpointWithoutFallingBackToPublicService(String model, String endpoint) throws Exception {
        var defaults = new ClinicalAssistantSettings("MODEL", "test-provider", "test-model", Duration.ofMinutes(30),
                "https://model.example/chat", "default-key", Duration.ofSeconds(5), 1200,
                "https://default.example/asr", "default-model", 1024, "", "", 5);
        var runtime = new ClinicalAssistantSettings("MODEL", "test-provider", "test-model", Duration.ofMinutes(30),
                "https://model.example/chat", "runtime-key", Duration.ofSeconds(5), 1200,
                endpoint, model, 1024, "", "", 5);
        var client = mock(HttpClient.class);
        when(client.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class)))
                .thenThrow(new java.net.ConnectException("synthetic connection failure"));
        var gateway = new OpenAiCompatibleClinicalAiSpeechGateway(defaults, jsonCodec, client);

        assertThrows(ClinicalAiModelException.class, () -> gateway.transcribe(
                new SpeechRequest("audio/wav", "test.wav", new byte[]{1, 2, 3}, "zh"), runtime));
        var sent = ArgumentCaptor.forClass(HttpRequest.class);
        verify(client).send(sent.capture(), any(HttpResponse.BodyHandler.class));
        assertEquals(URI.create(endpoint), sent.getValue().uri());
        assertEquals("Bearer runtime-key", sent.getValue().headers().firstValue("Authorization").orElseThrow());
        assertEquals("enable", sent.getValue().headers().firstValue("X-DashScope-Async").orElseThrow());
        verifyNoMoreInteractions(client);
    }

    @ParameterizedTest
    @ValueSource(ints = {5, 90})
    void sharesRuntimeTimeoutAcrossSubmissionRepeatedPollingAndDownload(int seconds) throws Exception {
        var clock = new AtomicLong();
        var calls = new AtomicInteger();
        var client = mock(HttpClient.class);
        when(client.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenAnswer(call -> {
            clock.addAndGet(Duration.ofSeconds(1).toNanos());
            return response(switch (calls.getAndIncrement()) {
                case 0 -> "{\"output\":{\"task_id\":\"task-budget\"}}";
                case 1 -> "{\"output\":{\"task_status\":\"RUNNING\"}}";
                case 2 -> "{\"output\":{\"task_status\":\"SUCCEEDED\",\"result\":{\"transcription_url\":\"https://speech.example/result\"}}}";
                default -> "{\"transcripts\":[{\"text\":\"患者咳嗽三天。\"}]}";
            });
        });
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin("SPEECH_TRANSCRIPTION", "test-provider", "qwen3-asr-flash-filetrans")).thenReturn(attempt);
        var gateway = new OpenAiCompatibleClinicalAiSpeechGateway(
                dashScopeSettings(Duration.ofSeconds(45)), jsonCodec, client, clock::get, recorder);

        String result = gateway.transcribe(new SpeechRequest("audio/wav", "test.wav", new byte[]{1}, "zh"),
                dashScopeSettings(Duration.ofSeconds(seconds)));

        assertEquals("患者咳嗽三天。", result);
        verify(recorder).begin("SPEECH_TRANSCRIPTION", "test-provider", "qwen3-asr-flash-filetrans");
        verify(attempt).firstVisible();
        verify(attempt).finish("SUCCESS");
        verifyNoMoreInteractions(recorder, attempt);
        var sent = ArgumentCaptor.forClass(HttpRequest.class);
        verify(client, times(4)).send(sent.capture(), any(HttpResponse.BodyHandler.class));
        for (int index = 0; index < 4; index++) {
            assertEquals(Duration.ofSeconds(seconds - index), sent.getAllValues().get(index).timeout().orElseThrow());
        }
        assertEquals("POST", sent.getAllValues().getFirst().method());
        assertEquals("/tasks/task-budget", sent.getAllValues().get(1).uri().getPath());
        assertEquals("/tasks/task-budget", sent.getAllValues().get(2).uri().getPath());
        assertEquals("/result", sent.getAllValues().getLast().uri().getPath());
    }

    @ParameterizedTest
    @ValueSource(ints = {1, 2, 3})
    void stopsAtExhaustedBudgetWithoutStartingNextStageOrReturningLateText(int exhaustedAfter) throws Exception {
        var clock = new AtomicLong();
        var calls = new AtomicInteger();
        var client = mock(HttpClient.class);
        when(client.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenAnswer(call -> {
            int stage = calls.incrementAndGet();
            if (stage == exhaustedAfter) clock.set(Duration.ofSeconds(5).toNanos());
            return response(switch (stage) {
                case 1 -> "{\"output\":{\"task_id\":\"task-budget\"}}";
                case 2 -> "{\"output\":{\"task_status\":\"SUCCEEDED\",\"result\":{\"transcription_url\":\"https://speech.example/result\"}}}";
                default -> "{\"transcripts\":[{\"text\":\"迟到的转写结果\"}]}";
            });
        });
        var recorder = mock(ModelCallRecorder.class);
        var attempt = mock(ModelCallRecorder.Attempt.class);
        when(recorder.begin(anyString(), anyString(), anyString())).thenReturn(attempt);
        var gateway = new OpenAiCompatibleClinicalAiSpeechGateway(
                dashScopeSettings(Duration.ofSeconds(45)), jsonCodec, client, clock::get, recorder);

        var error = assertThrows(ClinicalAiModelException.class, () -> gateway.transcribe(
                new SpeechRequest("audio/wav", "test.wav", new byte[]{1}, "zh"), dashScopeSettings(Duration.ofSeconds(5))));

        assertTrue(error.getMessage().contains("转写超时 (5 秒)"));
        verify(attempt).finish("TIMEOUT");
        verifyNoMoreInteractions(attempt);
        verify(client, times(exhaustedAfter)).send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class));
        verifyNoMoreInteractions(client);
    }

    private ClinicalAssistantSettings dashScopeSettings(Duration timeout) {
        return new ClinicalAssistantSettings("MODEL", "test-provider", "test-model", Duration.ofMinutes(30),
                "https://model.example/chat", "test-key", timeout, 1200,
                "https://speech.example/services/audio/asr/transcription", "qwen3-asr-flash", 1024, "", "", 5);
    }

    @SuppressWarnings("unchecked")
    private HttpResponse<String> response(String body) {
        HttpResponse<String> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn(body);
        return response;
    }

    private ClinicalAssistantSettings settings(String apiKey, String model) {
        return new ClinicalAssistantSettings("MODEL", "test-provider", "test-model", Duration.ofMinutes(30),
                "http://127.0.0.1:9/v1/chat/completions", apiKey, Duration.ofSeconds(5), 1200,
                "http://127.0.0.1:" + server.getAddress().getPort() + "/v1/audio/transcriptions",
                model, 20 * 1024 * 1024, "", "", 5);
    }

    private void startServer(com.sun.net.httpserver.HttpHandler handler) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/audio/transcriptions", handler);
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
