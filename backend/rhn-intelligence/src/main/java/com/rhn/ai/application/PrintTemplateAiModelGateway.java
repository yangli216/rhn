package com.rhn.ai.application;

interface PrintTemplateAiModelGateway {
    ModelCapabilities capabilities();

    String completeJson(String systemPrompt, String userContent, String promptVersion);

    String completeVisionJson(String systemPrompt, String userText, String imageMimeType,
                              String imageBase64, String promptVersion);

    record ModelCapabilities(boolean textAvailable, boolean visionAvailable, String model, String message) {}
}
