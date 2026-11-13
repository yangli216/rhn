package com.rhn.ai.application;

import tools.jackson.databind.JsonNode;

import java.net.http.HttpTimeoutException;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletionException;
import java.util.concurrent.TimeoutException;

/** Numeric metadata reported by the speech provider. Duration-based billing is not a token count. */
public final class SpeechCallMetadata {
    private SpeechCallMetadata() {}

    public static void recordUsage(ModelCallRecorder.Attempt attempt, JsonNode usage) {
        if (usage == null || !usage.isObject()) return;
        Long input = token(usage, "input_tokens", "prompt_tokens");
        Long output = token(usage, "output_tokens", "completion_tokens");
        Long total = token(usage, "total_tokens");
        if (input != null || output != null || total != null) attempt.usage(input, output, total);
    }

    private static Long token(JsonNode usage, String... fields) {
        for (String field : fields) {
            JsonNode value = usage.path(field);
            if (value.isIntegralNumber() && value.canConvertToLong() && value.asLong() >= 0) return value.asLong();
        }
        return null;
    }

    public static String failureOutcome(Throwable failure) {
        if (failure instanceof CompletionException && failure.getCause() != null) return failureOutcome(failure.getCause());
        if (failure instanceof HttpTimeoutException || failure instanceof TimeoutException
                || failure instanceof ClinicalAiModelException ex && ex.reason() == ClinicalAiModelException.Reason.TIMEOUT) return "TIMEOUT";
        if (failure instanceof InterruptedException || failure instanceof CancellationException) return "CANCELLED";
        return "FAILED";
    }
}
