package com.rhn.ai.application;

import com.rhn.shared.api.BusinessException;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class HttpPrintTemplateAiModelGatewayTest {
    private final JsonCodec jsonCodec = createJsonCodec();

    @Test
    void allows_any_configured_model_for_vision_and_maps_upstream_multimodal_error() throws IOException {
        AtomicReference<String> receivedBody = new AtomicReference<>("");
        AtomicReference<Integer> responseStatus = new AtomicReference<>(200);
        AtomicReference<String> responseBody = new AtomicReference<>(jsonCodec.write(Map.of(
                "choices", new Object[]{
                        Map.of("finish_reason", "stop", "message", Map.of("content", "{\"templateName\":\"AI处方\"}"))
                }
        )));

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            byte[] reqBytes = exchange.getRequestBody().readAllBytes();
            receivedBody.set(new String(reqBytes, StandardCharsets.UTF_8));
            byte[] out = responseBody.get().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(responseStatus.get(), out.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(out);
            }
        });
        server.start();
        try {
            String endpoint = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1/chat/completions";
            ClinicalAssistantSettings settings = new ClinicalAssistantSettings(
                    "MODEL", "openai-compatible", "deepseek-4.1", Duration.ofMinutes(30),
                    endpoint, "test-key", Duration.ofSeconds(10), 4096,
                    "", "", 1048576, "", "", 5
            );
            ExecutionContext ctx = new ExecutionContext(1L, 2L, "admin", "corr-1", Set.of());
            ExecutionContextProvider contexts = mock(ExecutionContextProvider.class);
            when(contexts.requireCurrent()).thenReturn(ctx);
            ClinicalAiRuntimePolicy policy = mock(ClinicalAiRuntimePolicy.class);
            when(policy.current(ctx)).thenReturn(settings);

            HttpPrintTemplateAiModelGateway gateway = new HttpPrintTemplateAiModelGateway(policy, contexts, jsonCodec);

            // 1. capabilities 不再被旧白名单拦截
            var caps = gateway.capabilities();
            assertTrue(caps.textAvailable());
            assertTrue(caps.visionAvailable());
            assertEquals("deepseek-4.1", caps.model());

            // 2. completeVisionJson 直接携带 image_url 发送到上游
            String jsonResult = gateway.completeVisionJson("sys", "请复刻图片", "image/png", "AQID", "V1");
            assertEquals("{\"templateName\":\"AI处方\"}", jsonResult);
            assertTrue(receivedBody.get().contains("\"image_url\""));
            assertTrue(receivedBody.get().contains("data:image/png;base64,AQID"));

            // 3. 当上游明确提示模型不支持图片时，准确转为 PRINT_AI_MULTIMODAL_UNSUPPORTED
            responseStatus.set(400);
            responseBody.set(jsonCodec.write(Map.of("error", Map.of("message", "image_url is not supported for this model"))));
            BusinessException ex = assertThrows(BusinessException.class,
                    () -> gateway.completeVisionJson("sys", "请复刻图片", "image/png", "AQID", "V1"));
            assertEquals("PRINT_AI_MULTIMODAL_UNSUPPORTED", ex.code());
        } finally {
            server.stop(0);
        }
    }

    private static JsonCodec createJsonCodec() {
        var mapper = JsonMapper.builder().build();
        return new JsonCodec() {
            @Override public String write(Object value) { return mapper.writeValueAsString(value); }
            @Override public JsonNode readTree(String value) { return mapper.readTree(value); }
            @Override public <T> T read(String value, Class<T> type) { return mapper.readValue(value, type); }
            @Override @SuppressWarnings("unchecked")
            public Map<String, Object> readObject(String value) { return mapper.readValue(value, LinkedHashMap.class); }
        };
    }
}
