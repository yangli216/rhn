package com.rhn.ai.web;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.rhn.shared.api.CorrelationIds;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.assertj.core.api.Assertions.assertThat;

class VoiceRequestTraceTest {
    private static final String TRACE = "e6ac25d2-ad74-4d60-94cc-3a6f7797b52f";
    private static final String REQUEST = "86740a68-30b5-4093-9bd2-917ff9360320";
    private final Logger logger = (Logger) LoggerFactory.getLogger(VoiceRequestTrace.class);
    private final ListAppender<ILoggingEvent> logs = new ListAppender<>();

    @BeforeEach void start() {
        logs.start();
        logger.addAppender(logs);
    }

    @AfterEach void stop() {
        logger.detachAppender(logs);
        logs.stop();
    }

    @Test void logsOnlyBoundedKeysWithTheRequestCorrelationId() {
        VoiceRequestTrace.SPEECH_REALTIME.record(request(TRACE + "/REPLAY"));
        VoiceRequestTrace.DIALOGUE_SUMMARY.record(request(TRACE + "/SUMMARY"));
        VoiceRequestTrace.SUGGESTION.record(request(TRACE + "/SAFETY"));
        String prefix = "clinical_ai_voice_request traceId=" + TRACE + " correlationId=" + REQUEST;
        assertThat(logs.list).extracting(ILoggingEvent::getFormattedMessage).containsExactly(
                prefix + " requestKind=SPEECH_REALTIME trigger=REPLAY",
                prefix + " requestKind=DIALOGUE_SUMMARY trigger=SUMMARY",
                prefix + " requestKind=SUGGESTION trigger=SAFETY");
    }

    @Test void rejectsMissingDuplicateWrongKindAndUntrustedTextWithoutLogging() {
        VoiceRequestTrace.SUGGESTION.record(request());
        VoiceRequestTrace.SUGGESTION.record(request(TRACE + "/LIVE", TRACE + "/MANUAL"));
        VoiceRequestTrace.SPEECH_REALTIME.record(request(TRACE + "/LIVE"));
        VoiceRequestTrace.SUGGESTION.record(request(TRACE + "/secret"));
        VoiceRequestTrace.SUGGESTION.record(request(TRACE.replace("-4d60", "-1d60") + "/LIVE"));
        var badId = request(TRACE + "/MANUAL");
        badId.setAttribute(CorrelationIds.ATTRIBUTE_NAME, "untrusted");
        VoiceRequestTrace.SUGGESTION.record(badId);
        assertThat(logs.list).isEmpty();
    }

    private static MockHttpServletRequest request(String... headers) {
        var request = new MockHttpServletRequest();
        request.setAttribute(CorrelationIds.ATTRIBUTE_NAME, REQUEST);
        for (String value : headers) request.addHeader("X-RHN-Voice-Trace", value);
        return request;
    }
}
