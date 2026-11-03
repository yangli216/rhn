package com.rhn.ai.application;

import java.net.URI;
import java.util.Locale;
import java.util.Map;

/** Provider extensions must not leak into unrelated OpenAI-compatible services. */
public final class ClinicalAiRequestOptions {
    private ClinicalAiRequestOptions() { }

    public static String normalizedThinkingMode(String value) {
        return switch (value == null ? "OFF" : value.trim().toUpperCase(Locale.ROOT)) {
            case "ON" -> "ON";
            case "OMIT" -> "OMIT";
            default -> "OFF";
        };
    }

    public static void applyThinkingMode(Map<String, Object> body, String value) {
        switch (normalizedThinkingMode(value)) {
            case "ON" -> body.put("enable_thinking", true);
            case "OFF" -> body.put("enable_thinking", false);
            default -> { }
        }
    }

    public static boolean usesQwenAudioSpeech(URI endpoint, String model) {
        return endpoint != null && endpoint.getPath() != null
                && endpoint.getPath().endsWith("/services/aigc/multimodal-generation/generation")
                && model != null && model.toLowerCase(Locale.ROOT).startsWith("qwen-audio-")
                && model.toLowerCase(Locale.ROOT).contains("-asr-flash");
    }

    public static boolean usesDashScopeSpeech(URI endpoint, String model) {
        if (endpoint != null) {
            String path = endpoint.getPath() == null ? "" : endpoint.getPath().toLowerCase(Locale.ROOT);
            // An explicit OpenAI-compatible interface takes precedence over model/provider hints.
            if (path.endsWith("/audio/transcriptions") || path.endsWith("/audio/transcriptions/")) return false;
            if ("dashscope.aliyuncs.com".equalsIgnoreCase(endpoint.getHost())
                    || path.contains("/services/audio/asr/transcription")) return true;
        }
        // Preserve compatibility for existing DashScope proxies with custom paths.
        String normalizedModel = model == null ? "" : model.toLowerCase(Locale.ROOT);
        return normalizedModel.startsWith("qwen") || normalizedModel.startsWith("paraformer")
                || normalizedModel.startsWith("sensevoice");
    }
}
