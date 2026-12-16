package com.rhn.ai.web;

import com.rhn.shared.api.CorrelationIds;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/** Optional client hints for log correlation only. Never used for access, routing or billing. */
enum VoiceRequestTrace {
    SPEECH_REALTIME(Set.of("MICROPHONE", "REPLAY")),
    DIALOGUE_SUMMARY(Set.of("SUMMARY")),
    SUGGESTION(Set.of("LIVE", "SAFETY", "MANUAL", "CORRECTION", "FINALIZE", "WRITEBACK", "SCENE"));

    private static final Logger log = LoggerFactory.getLogger(VoiceRequestTrace.class);
    private static final Pattern UUID_V4 = Pattern.compile(
            "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", Pattern.CASE_INSENSITIVE);
    private final Set<String> triggers;

    VoiceRequestTrace(Set<String> triggers) {
        this.triggers = triggers;
    }

    void record(HttpServletRequest request) {
        var headers = request.getHeaders("X-RHN-Voice-Trace");
        if (headers == null || !headers.hasMoreElements()) return;
        String value = headers.nextElement();
        if (headers.hasMoreElements() || value.length() > 48 || value.indexOf('/') != 36) return;
        String traceId = value.substring(0, 36);
        String trigger = value.substring(37);
        if (!triggers.contains(trigger) || !UUID_V4.matcher(traceId).matches()) return;
        if (!(request.getAttribute(CorrelationIds.ATTRIBUTE_NAME) instanceof String id)
                || !UUID_V4.matcher(id).matches()) return;
        log.info("clinical_ai_voice_request traceId={} correlationId={} requestKind={} trigger={}",
                traceId.toLowerCase(Locale.ROOT), id.toLowerCase(Locale.ROOT), name(), trigger);
    }
}
