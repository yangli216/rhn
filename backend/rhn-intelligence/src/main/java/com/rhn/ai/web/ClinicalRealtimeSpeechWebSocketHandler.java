package com.rhn.ai.web;

import com.rhn.ai.application.ClinicalRealtimeSpeechService;
import com.rhn.shared.api.BusinessException;
import com.rhn.shared.json.JsonCodec;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.AbstractWebSocketHandler;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.Map;

/**
 * 浏览器 <-> RHN 后端实时语音双向 WebSocket 处理器：
 * 上行接收原始 16 kHz PCM16 二进制音频帧与 finish 控制帧，下行零延迟推送百炼转写事件。
 */
@Component
public class ClinicalRealtimeSpeechWebSocketHandler extends AbstractWebSocketHandler {
    static final String ATTR_ENCOUNTER_ID = "rhn.speech.encounterId";
    static final String ATTR_SESSION_ID = "rhn.speech.sessionId";
    static final String ATTR_TENANT_ID = "rhn.speech.tenantId";
    static final String ATTR_USER_ID = "rhn.speech.userId";
    private static final String ATTR_BRIDGE = "rhn.speech.bridge";

    private final ClinicalRealtimeSpeechService realtimeSpeech;
    private final JsonCodec jsonCodec;

    public ClinicalRealtimeSpeechWebSocketHandler(ClinicalRealtimeSpeechService realtimeSpeech, JsonCodec jsonCodec) {
        this.realtimeSpeech = realtimeSpeech;
        this.jsonCodec = jsonCodec;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws Exception {
        Long encounterId = (Long) session.getAttributes().get(ATTR_ENCOUNTER_ID);
        String sessionId = (String) session.getAttributes().get(ATTR_SESSION_ID);
        Long tenantId = (Long) session.getAttributes().get(ATTR_TENANT_ID);
        Long userId = (Long) session.getAttributes().get(ATTR_USER_ID);
        if (encounterId == null || sessionId == null || tenantId == null || userId == null) {
            session.close(CloseStatus.POLICY_VIOLATION);
            return;
        }
        // 允许单帧最大 64 KB（服务端业务上限为 32 KB PCM16）
        session.setBinaryMessageSizeLimit(65536);
        session.setTextMessageSizeLimit(4096);

        ClinicalRealtimeSpeechService.ClientBridge bridge = new SessionClientBridge(session, jsonCodec);
        session.getAttributes().put(ATTR_BRIDGE, bridge);
        try {
            realtimeSpeech.attachBridge(encounterId, sessionId, tenantId, userId, bridge);
        } catch (BusinessException ex) {
            session.getAttributes().remove(ATTR_BRIDGE);
            safeSendJson(session, Map.of(
                    "events", List.of(new ClinicalRealtimeSpeechService.RealtimeSpeechEvent("error", ex.getMessage(), false)),
                    "closed", true));
            session.close(CloseStatus.POLICY_VIOLATION);
        }
    }

    @Override
    protected void handleBinaryMessage(WebSocketSession session, BinaryMessage message) throws Exception {
        Long encounterId = (Long) session.getAttributes().get(ATTR_ENCOUNTER_ID);
        String sessionId = (String) session.getAttributes().get(ATTR_SESSION_ID);
        Long tenantId = (Long) session.getAttributes().get(ATTR_TENANT_ID);
        Long userId = (Long) session.getAttributes().get(ATTR_USER_ID);
        if (encounterId == null || sessionId == null || tenantId == null || userId == null) return;

        ByteBuffer payload = message.getPayload();
        byte[] bytes = new byte[payload.remaining()];
        payload.get(bytes);
        try {
            realtimeSpeech.receiveAudioFrame(encounterId, sessionId, tenantId, userId, bytes);
        } catch (BusinessException ex) {
            safeSendJson(session, Map.of(
                    "events", List.of(new ClinicalRealtimeSpeechService.RealtimeSpeechEvent("error", ex.getMessage(), false)),
                    "closed", true));
            session.close(CloseStatus.BAD_DATA);
        }
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        Long encounterId = (Long) session.getAttributes().get(ATTR_ENCOUNTER_ID);
        String sessionId = (String) session.getAttributes().get(ATTR_SESSION_ID);
        Long tenantId = (Long) session.getAttributes().get(ATTR_TENANT_ID);
        Long userId = (Long) session.getAttributes().get(ATTR_USER_ID);
        if (encounterId == null || sessionId == null || tenantId == null || userId == null) return;
        try {
            var node = jsonCodec.readTree(message.getPayload());
            String action = node.path("action").asString("");
            if ("finish".equals(action)) {
                realtimeSpeech.finishFromBridge(encounterId, sessionId, tenantId, userId);
            }
        } catch (RuntimeException ignored) {
            // 忽略非预期控制帧，保持连接稳定
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        detach(session);
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        detach(session);
    }

    private void detach(WebSocketSession session) {
        Long encounterId = (Long) session.getAttributes().get(ATTR_ENCOUNTER_ID);
        String sessionId = (String) session.getAttributes().get(ATTR_SESSION_ID);
        var bridge = (ClinicalRealtimeSpeechService.ClientBridge) session.getAttributes().remove(ATTR_BRIDGE);
        if (encounterId != null && sessionId != null && bridge != null) {
            realtimeSpeech.detachBridge(encounterId, sessionId, bridge);
        }
    }

    private void safeSendJson(WebSocketSession session, Object payload) {
        synchronized (session) {
            if (!session.isOpen()) return;
            try {
                session.sendMessage(new TextMessage(jsonCodec.write(payload)));
            } catch (IOException ignored) {
                // 客户端已断开
            }
        }
    }

    private static final class SessionClientBridge implements ClinicalRealtimeSpeechService.ClientBridge {
        private final WebSocketSession session;
        private final JsonCodec jsonCodec;

        SessionClientBridge(WebSocketSession session, JsonCodec jsonCodec) {
            this.session = session;
            this.jsonCodec = jsonCodec;
        }

        @Override
        public void sendEvent(ClinicalRealtimeSpeechService.RealtimeSpeechEvent event, boolean closed) {
            synchronized (session) {
                if (!session.isOpen()) return;
                try {
                    var payload = new ClinicalRealtimeSpeechService.RealtimeSpeechEvents(List.of(event), closed);
                    session.sendMessage(new TextMessage(jsonCodec.write(payload)));
                } catch (IOException ignored) {
                    // 客户端已断开，后续由 afterConnectionClosed 清理
                }
            }
        }

        @Override
        public void close() {
            synchronized (session) {
                if (!session.isOpen()) return;
                try {
                    session.close(CloseStatus.NORMAL);
                } catch (IOException ignored) {
                    // 忽略关闭异常
                }
            }
        }
    }
}
