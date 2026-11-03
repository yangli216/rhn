package com.rhn.ai.api;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import tools.jackson.databind.JsonNode;

import java.util.List;

public final class ClinicalAiAdministrationContracts {
    private ClinicalAiAdministrationContracts() {
    }

    public enum Scope {
        PLATFORM, TENANT
    }

    public record ConfigurationView(
            Scope scope,
            boolean canManagePlatform,
            boolean encryptionAvailable,
            String encryptionKeyId,
            RuntimeStatus runtime,
            List<SettingView> settings) {
    }

    public record RuntimeStatus(
            String mode,
            boolean assistantReady,
            boolean modelReady,
            boolean speechReady,
            boolean knowledgeReady,
            String provider,
            String model) {
    }

    public record SettingView(
            String key,
            String group,
            String name,
            String description,
            String valueType,
            boolean secret,
            JsonNode effectiveValue,
            String sourceScope,
            boolean inherited,
            boolean secretConfigured,
            boolean overridePresent,
            Long overrideRevision,
            boolean overrideActive) {
        public SettingView {
            effectiveValue = effectiveValue == null ? null : effectiveValue.deepCopy();
        }

        @Override
        public JsonNode effectiveValue() {
            return effectiveValue == null ? null : effectiveValue.deepCopy();
        }
    }

    @io.swagger.v3.oas.annotations.media.Schema(name = "ClinicalAiConfigurationUpdateRequest")
    public record UpdateRequest(
            @NotNull Scope scope,
            @NotEmpty @Size(max = 32) List<@Valid SettingUpdate> settings,
            @Size(max = 1000) String reason) {
    }

    public record SettingUpdate(
            @NotBlank @Size(max = 160) String key,
            JsonNode value,
            @Size(max = 500) String secretValue,
            Boolean clearSecret,
            Boolean clearOverride,
            Long expectedRevision) {
        public SettingUpdate {
            value = value == null ? null : value.deepCopy();
        }

        @Override
        public JsonNode value() {
            return value == null ? null : value.deepCopy();
        }
    }

    public record ConfigurationTestRequest(
            @NotNull Scope scope,
            @NotBlank String target,
            String endpoint,
            String model,
            @Size(max = 500) String secretValue,
            Integer timeoutSeconds,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true, allowableValues = {"JEV", "LINGDT"},
                    description = "决策连接测试供应商；省略时使用当前作用域保存的选择，未配置时为 JEV")
            String decisionProvider,
            @io.swagger.v3.oas.annotations.media.Schema(nullable = true, allowableValues = {"OFF", "ON", "OMIT"},
                    description = "模型思考模式；省略时使用当前作用域配置")
            String thinkingMode) {
        public ConfigurationTestRequest(Scope scope, String target, String endpoint, String model,
                                        String secretValue, Integer timeoutSeconds, String decisionProvider) {
            this(scope, target, endpoint, model, secretValue, timeoutSeconds, decisionProvider, null);
        }
        public ConfigurationTestRequest(Scope scope, String target, String endpoint, String model,
                                        String secretValue, Integer timeoutSeconds) {
            this(scope, target, endpoint, model, secretValue, timeoutSeconds, null, null);
        }
    }

    public record ConfigurationTestResult(
            String target,
            boolean success,
            int statusCode,
            long latencyMs,
            String message,
            String rawDetail) {
    }
}
