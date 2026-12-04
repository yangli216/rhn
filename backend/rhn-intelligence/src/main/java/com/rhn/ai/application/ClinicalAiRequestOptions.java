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

    public static boolean isQwenAudioStreamingModel(String model) {
        if (model == null) return false;
        String normalized = model.trim().toLowerCase(Locale.ROOT);
        return normalized.startsWith("qwen-audio-") && normalized.endsWith("-asr-flash-streaming");
    }

    public static String resolveRealtimeSpeechModel(String configuredModel) {
        if (configuredModel == null || configuredModel.isBlank()) {
            return "qwen-audio-3.0-asr-flash-streaming";
        }
        String trimmed = configuredModel.trim();
        String lower = trimmed.toLowerCase(Locale.ROOT);
        if (lower.startsWith("qwen-audio-") && lower.endsWith("-streaming")) {
            return trimmed;
        }
        if (lower.startsWith("qwen-audio-") && lower.contains("-asr-flash")) {
            return trimmed + "-streaming";
        }
        return "qwen-audio-3.0-asr-flash-streaming";
    }

    public static String resolveBatchQwenAudioModel(String configuredModel) {
        if (configuredModel == null) return null;
        String trimmed = configuredModel.trim();
        if (isQwenAudioStreamingModel(trimmed)) {
            return trimmed.substring(0, trimmed.length() - "-streaming".length());
        }
        return trimmed;
    }

    public static URI resolveRealtimeSpeechUri(URI configured) {
        if (configured == null || configured.getHost() == null) return null;
        String scheme = configured.getScheme();
        String wsScheme = ("http".equalsIgnoreCase(scheme) || "ws".equalsIgnoreCase(scheme)) ? "ws" : "wss";
        String path = configured.getPath();
        String targetPath = (path != null && path.contains("/api-ws/")) ? path : "/api-ws/v1/inference";
        String portPart = configured.getPort() == -1 ? "" : ":" + configured.getPort();
        return URI.create(wsScheme + "://" + configured.getHost() + portPart + targetPath);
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
