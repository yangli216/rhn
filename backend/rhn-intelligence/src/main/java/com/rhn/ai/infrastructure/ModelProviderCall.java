package com.rhn.ai.infrastructure;

import com.rhn.ai.application.ClinicalAiModelException;
import com.rhn.ai.application.ModelCallRecorder;
import com.rhn.shared.json.JsonCodec;
import tools.jackson.databind.JsonNode;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.http.HttpTimeoutException;
import java.util.concurrent.CancellationException;

/** The caller validates configuration and builds the request before entering the provider boundary. */
final class ModelProviderCall {
    private ModelProviderCall() {}

    @FunctionalInterface
    interface Operation<T> {
        T sendAndDecode(ModelCallRecorder.Attempt attempt) throws IOException, InterruptedException;
    }

    static <T> T execute(ModelCallRecorder recorder, String feature, String provider, String model,
                         Operation<T> operation) throws IOException, InterruptedException {
        var attempt = recorder.begin(feature, provider, model);
        String outcome = "FAILED";
        try {
            T result = operation.sendAndDecode(attempt);
            outcome = "SUCCESS";
            return result;
        } catch (InterruptedException | UncheckedIOException | CancellationException exception) {
            outcome = "CANCELLED";
            throw exception;
        } catch (HttpTimeoutException exception) {
            outcome = "TIMEOUT";
            throw exception;
        } catch (ClinicalAiModelException exception) {
            outcome = switch (exception.reason()) {
                case TIMEOUT, FIRST_VISIBLE_TIMEOUT -> "TIMEOUT";
                case INTERRUPTED -> "CANCELLED";
                default -> "FAILED";
            };
            throw exception;
        } finally {
            attempt.finish(outcome);
        }
    }

    static JsonNode readErrorBody(JsonCodec json, String body) {
        try {
            return json.readTree(body);
        } catch (RuntimeException invalidBody) {
            // Providers can send plain text or truncated JSON on an HTTP error.
            return null;
        }
    }

    static void openAiUsage(ModelCallRecorder.Attempt attempt, JsonNode response) {
        if (response == null) return;
        JsonNode usage = response.path("usage");
        attempt.usage(count(usage.path("prompt_tokens")), count(usage.path("completion_tokens")),
                count(usage.path("total_tokens")));
    }

    static Long count(JsonNode value) {
        return value.isIntegralNumber() && value.canConvertToLong() && value.asLong() >= 0 ? value.asLong() : null;
    }
}
