package com.rhn;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class PrintTemplateAuthoringIntegrationTest extends RhnIntegrationTestSupport {

    @Test
    void exports_design_kit_preflights_applies_idempotently_and_roundtrips_with_conflict_detection() throws Exception {
        JsonNode catalog = parseJson(mockMvc.perform(get("/api/platform/printing/administration/catalog")
                        .with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());

        JsonNode rxDef = find(catalog.get("documentDefinitions"), "documentType", "OUTPATIENT_PRESCRIPTION");
        JsonNode a5Landscape = find(catalog.get("mediaProfiles"), "mediaCode", "A5_LANDSCAPE");
        String defId = rxDef.get("id").asString();
        String mediaId = a5Landscape.get("id").asString();

        // 1. Export Design Kit ZIP and inspect entries
        byte[] zipBytes = mockMvc.perform(get("/api/platform/printing/administration/authoring/design-kit")
                        .param("documentDefinitionId", defId)
                        .param("mediaProfileId", mediaId)
                        .with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();

        Map<String, String> zipFiles = unzip(zipBytes);
        assertTrue(zipFiles.containsKey("README.md"));
        assertTrue(zipFiles.containsKey("context.json"));
        assertTrue(zipFiles.containsKey("field-catalog.json"));
        assertTrue(zipFiles.containsKey("starter.rhn-print.json"));
        assertTrue(zipFiles.containsKey("examples/western.json"));
        assertTrue(zipFiles.containsKey("examples/herbal.json"));
        assertFalse(zipFiles.get("context.json").contains("Authorization"));

        // 2. Preflight starter artifact as external agent deliverable
        String starterArtifact = zipFiles.get("starter.rhn-print.json");
        JsonNode preflighted = parseJson(mockMvc.perform(post("/api/platform/printing/administration/authoring/candidates/preflight")
                        .with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentDefinitionId", Long.valueOf(defId),
                                "mediaProfileId", Long.valueOf(mediaId),
                                "sourceTool", "Codex-Test",
                                "artifactJson", starterArtifact))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.candidateStatus").value("VALIDATED"))
                .andReturn().getResponse().getContentAsString());
        String candId = preflighted.get("id").asString();

        // 3. Preview candidate PDF
        byte[] candPdf = mockMvc.perform(post("/api/platform/printing/administration/authoring/candidates/{id}/preview", candId)
                        .with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        assertEquals("%PDF-", new String(candPdf, 0, 5, StandardCharsets.US_ASCII));

        // 4. Apply candidate idempotently to create draft
        String idempKey = "APPLY-" + System.nanoTime();
        String applyBody = objectMapper.writeValueAsString(Map.of(
                "mode", "CREATE_NEW",
                "templateCode", "AI_RX_TEST_" + (System.nanoTime() % 100000),
                "templateName", "AI 门诊处方 A5",
                "idempotencyKey", idempKey));
        JsonNode applied1 = parseJson(mockMvc.perform(post("/api/platform/printing/administration/authoring/candidates/{id}/apply", candId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(applyBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.replayed").value(false))
                .andReturn().getResponse().getContentAsString());

        JsonNode applied2 = parseJson(mockMvc.perform(post("/api/platform/printing/administration/authoring/candidates/{id}/apply", candId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(applyBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.replayed").value(true))
                .andReturn().getResponse().getContentAsString());
        assertEquals(applied1.get("draftId").asString(), applied2.get("draftId").asString());

        // 5. Export draft -> modify -> preflight -> update draft (roundtrip), and verify stale revision conflict
        String draftId = applied1.get("draftId").asString();
        String exportedDraft = mockMvc.perform(get("/api/platform/printing/administration/authoring/drafts/{id}/export", draftId)
                        .with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();

        ObjectNode modArtifact = (ObjectNode) objectMapper.readTree(exportedDraft);
        ((ObjectNode) modArtifact.get("template")).put("name", "AI 门诊处方 A5 往返调整版");

        JsonNode ctxNode = parseJson(mockMvc.perform(get("/api/platform/printing/administration/authoring/context")
                        .param("documentDefinitionId", defId)
                        .param("draftId", draftId)
                        .with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());

        JsonNode roundtripCand = parseJson(mockMvc.perform(post("/api/platform/printing/administration/authoring/candidates/preflight")
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentDefinitionId", Long.valueOf(defId),
                                "mediaProfileId", Long.valueOf(mediaId),
                                "baselineDraftId", Long.valueOf(draftId),
                                "baselineRevision", ctxNode.get("currentDraftRevision").asLong(),
                                "baselineHash", ctxNode.get("currentConfigHash").asString(),
                                "artifactJson", objectMapper.writeValueAsString(modArtifact)))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.candidateStatus").value("VALIDATED"))
                .andReturn().getResponse().getContentAsString());

        // Stale revision should fail with 409 PRINT_BASELINE_CONFLICT
        mockMvc.perform(post("/api/platform/printing/administration/authoring/candidates/{id}/apply", roundtripCand.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "mode", "UPDATE_CURRENT",
                                "targetDraftId", Long.valueOf(draftId),
                                "expectedRevision", 999L,
                                "idempotencyKey", "STALE-" + System.nanoTime()))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PRINT_BASELINE_CONFLICT"));
    }

    @Test
    void manages_tenant_media_profiles_and_protects_platform_presets() throws Exception {
        JsonNode catalog = parseJson(mockMvc.perform(get("/api/platform/printing/administration/catalog")
                        .with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        String platformMediaId = catalog.get("mediaProfiles").get(0).get("id").asString();

        mockMvc.perform(put("/api/platform/printing/administration/media-profiles/{id}", platformMediaId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.ofEntries(
                                Map.entry("expectedRevision", 0),
                                Map.entry("mediaCode", "A4_PORTRAIT"),
                                Map.entry("mediaName", "篡改平台介质"),
                                Map.entry("mediaKind", "SHEET"),
                                Map.entry("widthMm", 210),
                                Map.entry("heightMm", 297),
                                Map.entry("orientation", "PORTRAIT"),
                                Map.entry("columns", 1),
                                Map.entry("rows", 1),
                                Map.entry("dpi", 300),
                                Map.entry("sensorMode", "NONE")))))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PRINT_PLATFORM_MEDIA_IMMUTABLE"));

        String mediaCode = "CUSTOM_LBL_" + (System.nanoTime() % 100000);
        JsonNode created = parseJson(mockMvc.perform(post("/api/platform/printing/administration/media-profiles")
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.ofEntries(
                                Map.entry("mediaCode", mediaCode),
                                Map.entry("mediaName", "自定义输液标签 80x50"),
                                Map.entry("mediaKind", "LABEL"),
                                Map.entry("widthMm", 80),
                                Map.entry("heightMm", 50),
                                Map.entry("orientation", "LANDSCAPE"),
                                Map.entry("marginTopMm", 2),
                                Map.entry("marginRightMm", 2),
                                Map.entry("marginBottomMm", 2),
                                Map.entry("marginLeftMm", 2),
                                Map.entry("horizontalGapMm", 2),
                                Map.entry("verticalGapMm", 2),
                                Map.entry("columns", 1),
                                Map.entry("rows", 1),
                                Map.entry("dpi", 203),
                                Map.entry("sensorMode", "GAP")))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scope").value("TENANT"))
                .andReturn().getResponse().getContentAsString());

        mockMvc.perform(put("/api/platform/printing/administration/media-profiles/{id}", created.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.ofEntries(
                                Map.entry("expectedRevision", created.get("revision").asLong()),
                                Map.entry("mediaCode", mediaCode),
                                Map.entry("mediaName", "自定义输液标签 80x50 (已校准)"),
                                Map.entry("mediaKind", "LABEL"),
                                Map.entry("widthMm", 80),
                                Map.entry("heightMm", 50),
                                Map.entry("orientation", "LANDSCAPE"),
                                Map.entry("marginTopMm", 2.5),
                                Map.entry("marginRightMm", 2),
                                Map.entry("marginBottomMm", 2),
                                Map.entry("marginLeftMm", 2),
                                Map.entry("horizontalGapMm", 2),
                                Map.entry("verticalGapMm", 2),
                                Map.entry("columns", 1),
                                Map.entry("rows", 1),
                                Map.entry("dpi", 300),
                                Map.entry("sensorMode", "GAP"),
                                Map.entry("active", true)))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dpi").value(300));
    }

    private Map<String, String> unzip(byte[] zipBytes) throws Exception {
        Map<String, String> entries = new HashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                entries.put(entry.getName(), new String(zis.readAllBytes(), StandardCharsets.UTF_8));
            }
        }
        return entries;
    }

    private JsonNode parseJson(String raw) { return objectMapper.readTree(raw); }

    private JsonNode find(JsonNode array, String key, String value) {
        for (JsonNode item : array) {
            if (value.equals(item.get(key).asString())) return item;
        }
        throw new AssertionError("Missing item " + key + "=" + value);
    }
}
