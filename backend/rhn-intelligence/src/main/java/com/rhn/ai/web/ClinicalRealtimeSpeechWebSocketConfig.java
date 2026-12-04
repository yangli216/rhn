package com.rhn.ai.web;

import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;
import org.springframework.web.socket.server.HandshakeInterceptor;

import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 注册门诊实时语音 WebSocket 端点；握手依赖已有 Spring Security 登录态，仅允许会话本人单次附着。
 */
@Configuration
@EnableWebSocket
public class ClinicalRealtimeSpeechWebSocketConfig implements WebSocketConfigurer {
    static final String WS_PATH_PATTERN = "/api/ai/clinical-assistant/encounters/*/realtime-speech/*/ws";
    private static final Pattern PATH_EXTRACTOR = Pattern.compile(
            "^/api/ai/clinical-assistant/encounters/(\\d+)/realtime-speech/([a-fA-F0-9]{16,64})/ws$");

    private final ClinicalRealtimeSpeechWebSocketHandler handler;
    private final ExecutionContextProvider executionContextProvider;

    public ClinicalRealtimeSpeechWebSocketConfig(
            ClinicalRealtimeSpeechWebSocketHandler handler,
            ExecutionContextProvider executionContextProvider) {
        this.handler = handler;
        this.executionContextProvider = executionContextProvider;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(handler, WS_PATH_PATTERN)
                .addInterceptors(new RealtimeSpeechHandshakeInterceptor(executionContextProvider));
    }

    private static final class RealtimeSpeechHandshakeInterceptor implements HandshakeInterceptor {
        private final ExecutionContextProvider executionContextProvider;

        RealtimeSpeechHandshakeInterceptor(ExecutionContextProvider executionContextProvider) {
            this.executionContextProvider = executionContextProvider;
        }

        @Override
        public boolean beforeHandshake(
                ServerHttpRequest request,
                ServerHttpResponse response,
                WebSocketHandler wsHandler,
                Map<String, Object> attributes) {
            String path = request.getURI().getPath();
            Matcher matcher = PATH_EXTRACTOR.matcher(path == null ? "" : path);
            if (!matcher.matches()) {
                response.setStatusCode(HttpStatus.NOT_FOUND);
                return false;
            }
            Long encounterId;
            try {
                encounterId = Long.valueOf(matcher.group(1));
            } catch (NumberFormatException ex) {
                response.setStatusCode(HttpStatus.BAD_REQUEST);
                return false;
            }
            String sessionId = matcher.group(2);
            ExecutionContext ctx;
            try {
                ctx = executionContextProvider.requireCurrent();
            } catch (RuntimeException ex) {
                response.setStatusCode(HttpStatus.UNAUTHORIZED);
                return false;
            }
            if (ctx.tenantId() == null || ctx.subjectId() == null) {
                response.setStatusCode(HttpStatus.UNAUTHORIZED);
                return false;
            }
            attributes.put(ClinicalRealtimeSpeechWebSocketHandler.ATTR_ENCOUNTER_ID, encounterId);
            attributes.put(ClinicalRealtimeSpeechWebSocketHandler.ATTR_SESSION_ID, sessionId);
            attributes.put(ClinicalRealtimeSpeechWebSocketHandler.ATTR_TENANT_ID, ctx.tenantId());
            attributes.put(ClinicalRealtimeSpeechWebSocketHandler.ATTR_USER_ID, ctx.subjectId());
            return true;
        }

        @Override
        public void afterHandshake(
                ServerHttpRequest request,
                ServerHttpResponse response,
                WebSocketHandler wsHandler,
                Exception exception) {
            // 无需额外处理
        }
    }
}
