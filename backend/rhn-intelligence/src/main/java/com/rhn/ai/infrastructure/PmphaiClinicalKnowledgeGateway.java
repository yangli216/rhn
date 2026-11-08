package com.rhn.ai.infrastructure;

import com.rhn.ai.application.ClinicalAiModelException;
import com.rhn.ai.application.ClinicalAssistantSettings;
import com.rhn.ai.application.ClinicalKnowledgeGateway;
import com.rhn.shared.json.JsonCodec;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import tools.jackson.databind.JsonNode;

@Component
final class PmphaiClinicalKnowledgeGateway implements ClinicalKnowledgeGateway {
    private final ClinicalAssistantSettings settings;
    private final JsonCodec jsonCodec;
    private final HttpClient httpClient;
    private static final java.time.Duration CALCULATOR_TIMEOUT = java.time.Duration.ofSeconds(8);

    @Autowired
    PmphaiClinicalKnowledgeGateway(ClinicalAssistantSettings settings, JsonCodec jsonCodec) {
        this(settings, jsonCodec, HttpClient.newBuilder().connectTimeout(settings.requestTimeout()).build());
    }

    PmphaiClinicalKnowledgeGateway(ClinicalAssistantSettings settings, JsonCodec jsonCodec, HttpClient httpClient) {
        this.settings = settings;
        this.jsonCodec = jsonCodec;
        this.httpClient = httpClient;
    }

    @Override
    public List<KnowledgeResult> search(String query, int limit, ClinicalAssistantSettings runtimeSettings) {
        ClinicalAssistantSettings active = runtimeSettings == null ? settings : runtimeSettings;
        if (!active.knowledgeAvailable()) throw new ClinicalAiModelException("医学知识服务配置不完整");
        String body = jsonCodec.write(Map.of(
                "query", query,
                "type", 1,
                "limit", limit,
                "enableAbstract", true));
        HttpRequest.Builder builder = HttpRequest.newBuilder(active.knowledgeEndpoint())
                .timeout(active.requestTimeout())
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body));
        if (active.knowledgeApiKey() != null) {
            builder.header("Authorization", "Bearer " + active.knowledgeApiKey());
        }
        try {
            HttpResponse<String> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new ClinicalAiModelException("医学知识服务返回非成功状态：" + response.statusCode());
            }
            ProviderResult[] results = jsonCodec.read(response.body(), ProviderResult[].class);
            if (results == null) return List.of();
            return Arrays.stream(results).limit(limit).map(value -> new KnowledgeResult(
                    value.id(), value.name(), firstText(value.aiAbstract(), value.content()), value.score(),
                    value.sourceInfo() == null ? null : value.sourceInfo().knowledgeLibName(),
                    value.sourceInfo() == null ? null : value.sourceInfo().knowledgeLibId(),
                    value.sourceInfo() == null ? null : value.sourceInfo().publishYear(),
                    value.resourcePos())).toList();
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ClinicalAiModelException("医学知识请求被中断", exception);
        } catch (IOException | RuntimeException exception) {
            if (exception instanceof ClinicalAiModelException modelException) throw modelException;
            throw new ClinicalAiModelException("医学知识服务调用或结果解析失败", exception);
        }
    }

    @Override
    public EvidenceChainResult evaluateEvidenceChain(EvidenceChainRequest request, ClinicalAssistantSettings runtimeSettings) {
        ClinicalAssistantSettings active = runtimeSettings == null ? settings : runtimeSettings;
        if (!active.knowledgeAvailable()) throw new ClinicalAiModelException("医学知识服务配置不完整");
        URI targetUri = siblingEndpoint(active.knowledgeEndpoint(), "evidence-chain");
        String body = jsonCodec.write(request);
        HttpRequest.Builder builder = HttpRequest.newBuilder(targetUri)
                .timeout(active.requestTimeout())
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body));
        if (active.knowledgeApiKey() != null) {
            builder.header("Authorization", "Bearer " + active.knowledgeApiKey());
        }
        try {
            HttpResponse<String> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new ClinicalAiModelException("循证推导服务返回非成功状态：" + response.statusCode());
            }
            EvidenceChainResult result = jsonCodec.read(response.body(), EvidenceChainResult.class);
            if (result == null) {
                throw new ClinicalAiModelException("循证推导服务响应为空");
            }
            return result;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ClinicalAiModelException("循证推导请求被中断", exception);
        } catch (IOException | RuntimeException exception) {
            if (exception instanceof ClinicalAiModelException modelException) throw modelException;
            throw new ClinicalAiModelException("循证推导服务调用或结果解析失败", exception);
        }
    }

    @Override
    public PreflightSafetyResult evaluatePreflightSafety(PreflightSafetyRequest request, ClinicalAssistantSettings runtimeSettings) {
        ClinicalAssistantSettings active = runtimeSettings == null ? settings : runtimeSettings;
        if (!active.knowledgeAvailable()) throw new ClinicalAiModelException("医学知识服务配置不完整");
        URI targetUri = preflightSafetyEndpoint(active.knowledgeEndpoint());
        String body = jsonCodec.write(request);
        HttpRequest.Builder builder = HttpRequest.newBuilder(targetUri)
                .timeout(active.requestTimeout())
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body));
        if (active.knowledgeApiKey() != null) {
            builder.header("Authorization", "Bearer " + active.knowledgeApiKey());
        }
        try {
            HttpResponse<String> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new ClinicalAiModelException("处方预检安全服务返回非成功状态：" + response.statusCode());
            }
            PreflightSafetyResult result = jsonCodec.read(response.body(), PreflightSafetyResult.class);
            if (result == null) {
                throw new ClinicalAiModelException("处方预检安全服务响应为空");
            }
            return result;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ClinicalAiModelException("处方预检安全请求被中断", exception);
        } catch (IOException | RuntimeException exception) {
            if (exception instanceof ClinicalAiModelException modelException) throw modelException;
            throw new ClinicalAiModelException("处方预检安全服务调用或结果解析失败", exception);
        }
    }

    @Override
    public WikiDocResult lookupWikiDoc(String query, String docType, ClinicalAssistantSettings runtimeSettings) {
        return lookupWikiDoc(query, docType, null, runtimeSettings);
    }

    @Override
    public WikiDocResult lookupWikiDoc(String query, String docType, String icd10, ClinicalAssistantSettings runtimeSettings) {
        ClinicalAssistantSettings active = runtimeSettings == null ? settings : runtimeSettings;
        if (!active.knowledgeAvailable()) throw new ClinicalAiModelException("医学知识服务配置不完整");
        StringBuilder queryParams = new StringBuilder();
        if (query != null && !query.isBlank()) {
            queryParams.append("name=").append(java.net.URLEncoder.encode(query.trim(), java.nio.charset.StandardCharsets.UTF_8));
        }
        if (docType != null && !docType.isBlank()) {
            if (!queryParams.isEmpty()) queryParams.append("&");
            queryParams.append("type=").append(java.net.URLEncoder.encode(docType.trim(), java.nio.charset.StandardCharsets.UTF_8));
        }
        if (icd10 != null && !icd10.isBlank()) {
            if (!queryParams.isEmpty()) queryParams.append("&");
            queryParams.append("icd10=").append(java.net.URLEncoder.encode(icd10.trim(), java.nio.charset.StandardCharsets.UTF_8));
        }
        URI docEndpoint = siblingEndpoint(active.knowledgeEndpoint(), "doc");
        URI targetUri = queryParams.isEmpty() ? docEndpoint : URI.create(docEndpoint + "?" + queryParams);
        HttpRequest.Builder builder = HttpRequest.newBuilder(targetUri)
                .timeout(active.requestTimeout())
                .header("Accept", "application/json")
                .GET();
        if (active.knowledgeApiKey() != null) {
            builder.header("Authorization", "Bearer " + active.knowledgeApiKey());
        }
        try {
            HttpResponse<String> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 404) {
                return null;
            }
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new ClinicalAiModelException("知识库文档服务返回非成功状态：" + response.statusCode());
            }
            return jsonCodec.read(response.body(), WikiDocResult.class);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ClinicalAiModelException("知识库文档请求被中断", exception);
        } catch (IOException | RuntimeException exception) {
            if (exception instanceof ClinicalAiModelException modelException) throw modelException;
            throw new ClinicalAiModelException("知识库文档服务调用或解析失败", exception);
        }
    }

    @Override
    public CalculatorHydration hydrateCalculator(String calculator, Map<String, Object> patient,
                                                 ClinicalAssistantSettings runtimeSettings) {
        Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("calculator", calculator);
        body.put("patient", patient == null ? Map.of() : patient);
        JsonNode data = postCalculator(cdssEndpoint(active(runtimeSettings).knowledgeEndpoint(), "calculators/hydrate"),
                body, runtimeSettings);
        Map<String, CalculatorEvidence> evidence = new java.util.LinkedHashMap<>();
        JsonNode fields = data.path("emrHydration").path("fieldEvidence");
        for (var entry : fields.properties()) {
            JsonNode item = entry.getValue();
            JsonNode value = item.path("value");
            Object plain = value.isBoolean() ? (Object) value.asBoolean() : value.isNumber() ? value.numberValue()
                    : value.isString() ? value.asString() : null;
            evidence.put(entry.getKey(), new CalculatorEvidence(plain, text(item, "kind"), text(item, "matched"),
                    text(item, "snippet"), text(item, "section")));
        }
        return new CalculatorHydration(evidence);
    }

    @Override
    public CalculatorResult calculate(String calculator, Map<String, Object> params, ClinicalAssistantSettings runtimeSettings) {
        Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("calculator", calculator);
        body.put("params", params == null ? Map.of() : params);
        JsonNode data = postCalculator(cdssEndpoint(active(runtimeSettings).knowledgeEndpoint(), "calculate"), body, runtimeSettings);
        if (!data.path("score").isNumber()) throw new ClinicalAiModelException("临床评分服务响应缺少分值");
        List<String> pending = new java.util.ArrayList<>();
        data.path("pendingFields").forEach(value -> pending.add(value.asString()));
        Map<String, String> labels = new java.util.LinkedHashMap<>();
        for (var entry : data.path("pendingFieldLabels").properties()) labels.put(entry.getKey(), entry.getValue().asString(""));
        List<String> special = new java.util.ArrayList<>();
        data.path("specialPopulation").path("keys").forEach(value -> special.add(value.asString()));
        boolean complete = data.path("isComplete").isBoolean() ? data.path("isComplete").asBoolean() : pending.isEmpty();
        return new CalculatorResult((int) Math.round(data.path("score").asDouble()), text(data, "riskLevel"), complete,
                pending, labels, special, data.path("stratificationWithheld").asBoolean(false));
    }

    private JsonNode postCalculator(URI target, Map<String, Object> body, ClinicalAssistantSettings runtimeSettings) {
        ClinicalAssistantSettings active = active(runtimeSettings);
        if (!active.knowledgeAvailable()) throw new ClinicalAiModelException("医学知识服务配置不完整");
        java.time.Duration timeout = active.requestTimeout().compareTo(CALCULATOR_TIMEOUT) > 0 ? CALCULATOR_TIMEOUT : active.requestTimeout();
        HttpRequest.Builder builder = HttpRequest.newBuilder(target)
                .timeout(timeout)
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(jsonCodec.write(body)));
        if (active.knowledgeApiKey() != null) {
            builder.header("Authorization", "Bearer " + active.knowledgeApiKey());
        }
        try {
            HttpResponse<String> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new ClinicalAiModelException("临床评分服务返回非成功状态：" + response.statusCode());
            }
            JsonNode root = jsonCodec.readTree(response.body());
            if (root == null || !root.path("success").asBoolean(false) || !root.path("data").isObject()) {
                throw new ClinicalAiModelException("临床评分服务未返回有效结果");
            }
            return root.path("data");
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ClinicalAiModelException("临床评分请求被中断", exception);
        } catch (IOException | RuntimeException exception) {
            if (exception instanceof ClinicalAiModelException modelException) throw modelException;
            throw new ClinicalAiModelException("临床评分服务调用或结果解析失败", exception);
        }
    }

    private ClinicalAssistantSettings active(ClinicalAssistantSettings runtimeSettings) {
        return runtimeSettings == null ? settings : runtimeSettings;
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.path(field);
        return value.isNull() || value.isMissingNode() ? null : value.asString(null);
    }

    List<KnowledgeResult> search(String query, int limit) {
        return search(query, limit, settings);
    }

    private static URI preflightSafetyEndpoint(URI searchEndpoint) {
        return cdssEndpoint(searchEndpoint, "preflight-safety");
    }

    /** {@code http://host/api/knowledge/search} → {@code http://host/api/cdss/<operation>}; other layouts use a sibling path. */
    static URI cdssEndpoint(URI searchEndpoint, String operation) {
        String path = searchEndpoint.getRawPath();
        if (path != null && path.contains("/knowledge/")) {
            String cdssPath = path.substring(0, path.lastIndexOf("/knowledge/")) + "/cdss/" + operation;
            return URI.create(searchEndpoint.getScheme() + "://" + searchEndpoint.getRawAuthority() + cdssPath);
        }
        return siblingEndpoint(searchEndpoint, operation);
    }

    private static URI siblingEndpoint(URI searchEndpoint, String operation) {
        String path = searchEndpoint.getRawPath();
        int separator = path == null ? -1 : path.lastIndexOf('/');
        if (searchEndpoint.getScheme() == null || searchEndpoint.getRawAuthority() == null || separator < 0) {
            throw new ClinicalAiModelException("医学知识服务地址必须是完整的检索接口地址");
        }
        String siblingPath = path.substring(0, separator + 1) + operation;
        return URI.create(searchEndpoint.getScheme() + "://" + searchEndpoint.getRawAuthority() + siblingPath);
    }

    private static String firstText(String preferred, String fallback) {
        return preferred == null || preferred.isBlank() ? fallback : preferred;
    }

    private record ProviderResult(String id, String name, String content, Double score,
                                  String resourcePos, SourceInfo sourceInfo, String aiAbstract) {}

    private record SourceInfo(String knowledgeLibName, String knowledgeLibId, String publishYear) {}
}
