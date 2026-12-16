package com.rhn.ai.web;

import com.rhn.ai.api.ClinicalAssistantContracts;
import com.rhn.ai.api.ClinicalAssistantContracts.*;
import com.rhn.ai.application.ClinicalAssistantApplicationService;
import com.rhn.ai.application.ClinicalAssistantApplicationService.EventRecordingOutcome;
import com.rhn.ai.application.ClinicalPlanPreflightService;
import com.rhn.ai.application.ClinicalPlanTemplateAiApplicationService;
import com.rhn.ai.application.HistoricalPlanResolutionService;
import com.rhn.ai.application.HistoricalPlanComparisonService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;

import java.util.List;

import static com.rhn.shared.api.BusinessErrors.conflict;

@RestController
@RequestMapping("/api/ai/clinical-assistant")
@PreAuthorize("hasAnyAuthority('OUTPATIENT_RECEPTION.ACCESS','ROLE_ADMIN')")
class ClinicalAssistantController {
    private final ClinicalAssistantApplicationService service;
    private final com.rhn.ai.application.ClinicalRealtimeSpeechService realtimeSpeech;
    private final ClinicalPlanPreflightService planPreflightService;
    private final ClinicalPlanTemplateAiApplicationService planTemplateAiService;
    private final HistoricalPlanResolutionService historicalPlanService;
    private final HistoricalPlanComparisonService historicalPlanComparisonService;
    private final com.rhn.shared.json.JsonCodec jsonCodec;

    ClinicalAssistantController(ClinicalAssistantApplicationService service,
                                com.rhn.ai.application.ClinicalRealtimeSpeechService realtimeSpeech,
                                ClinicalPlanPreflightService planPreflightService,
                                ClinicalPlanTemplateAiApplicationService planTemplateAiService,
                                HistoricalPlanResolutionService historicalPlanService,
                                HistoricalPlanComparisonService historicalPlanComparisonService,
                                com.rhn.shared.json.JsonCodec jsonCodec) {
        this.service = service;
        this.realtimeSpeech = realtimeSpeech;
        this.jsonCodec = jsonCodec;
        this.planPreflightService = planPreflightService;
        this.planTemplateAiService = planTemplateAiService;
        this.historicalPlanService = historicalPlanService;
        this.historicalPlanComparisonService = historicalPlanComparisonService;
    }

    @GetMapping("/capabilities")
    Capabilities capabilities() {
        return service.capabilities();
    }

    @PostMapping("/encounters/{encounterId}/plan-recommendations")
    List<RecommendedPlan> recommendPlans(@PathVariable Long encounterId, @Valid @RequestBody GenerateRequest input) {
        return service.recommendPlans(encounterId, input);
    }

    @PostMapping("/encounters/{encounterId}/suggestions")
    @ResponseStatus(HttpStatus.CREATED)
    Suggestion generate(@PathVariable Long encounterId, @Valid @RequestBody GenerateRequest input,
                        jakarta.servlet.http.HttpServletRequest request) {
        VoiceRequestTrace.SUGGESTION.record(request);
        return service.generate(encounterId, input);
    }

    @PostMapping(path = "/encounters/{encounterId}/suggestions/stream", produces = "text/event-stream")
    void generateStream(@PathVariable Long encounterId, @Valid @RequestBody GenerateRequest input,
                        jakarta.servlet.http.HttpServletRequest request,
                        jakarta.servlet.http.HttpServletResponse response) throws IOException {
        VoiceRequestTrace.SUGGESTION.record(request);
        response.setContentType("text/event-stream");
        response.setCharacterEncoding("UTF-8");
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Accel-Buffering", "no");
        try {
            // Remain on the authenticated request thread. The service transaction commits before 'complete'.
            Suggestion result = service.generate(encounterId, input,
                    delta -> sendStreamEvent(response, "delta", java.util.Map.of("text", delta)),
                    stage -> sendStreamEvent(response, "stage", stage));
            sendStreamEvent(response, "complete", result);
        } catch (RuntimeException exception) {
            var error = exception instanceof com.rhn.shared.api.BusinessException value ? value : null;
            if (!response.isCommitted()) {
                response.resetBuffer();
                response.setStatus(error == null ? 500 : error.status().value());
                response.setContentType("application/json");
                response.getWriter().write(jsonCodec.write(new com.rhn.shared.api.ApiError(
                        error == null ? "AI_STREAM_FAILED" : error.code(),
                        error == null ? "生成中断，请重新整理。" : error.getMessage(),
                        java.util.Objects.toString(request.getAttribute(com.rhn.shared.api.CorrelationIds.ATTRIBUTE_NAME), ""),
                        java.time.Instant.now(), java.util.List.of())));
                return;
            }
            sendStreamEvent(response, "error", java.util.Map.of(
                    "code", error == null ? "AI_STREAM_FAILED" : error.code(),
                    "message", error == null ? "生成中断，请重新整理。" : error.getMessage(),
                    "correlationId", java.util.Objects.toString(request.getAttribute(
                            com.rhn.shared.api.CorrelationIds.ATTRIBUTE_NAME), "")));
        }
    }

    private void sendStreamEvent(jakarta.servlet.http.HttpServletResponse response, String event, Object data) {
        try {
            var writer = response.getWriter();
            writer.write("event: " + event + "\ndata: " + jsonCodec.write(data) + "\n\n");
            writer.flush();
            if (writer.checkError()) throw new IOException("Stream client disconnected");
        } catch (IOException exception) {
            throw new java.io.UncheckedIOException(exception);
        }
    }

    record RealtimeAudioRequest(@jakarta.validation.constraints.Size(max = 43000) String audio, boolean finish) {}

    @PostMapping("/encounters/{encounterId}/realtime-speech")
    com.rhn.ai.application.ClinicalRealtimeSpeechService.RealtimeSpeechStarted startRealtimeSpeech(
            @PathVariable Long encounterId, jakarta.servlet.http.HttpServletRequest request) {
        VoiceRequestTrace.SPEECH_REALTIME.record(request);
        return realtimeSpeech.start(encounterId);
    }

    @PostMapping("/encounters/{encounterId}/dialogue-summary")
    DialogueSummaryResponse summarizeDialogue(@PathVariable Long encounterId,
                                              @Valid @RequestBody DialogueSummaryRequest input,
                                              jakarta.servlet.http.HttpServletRequest request) {
        VoiceRequestTrace.DIALOGUE_SUMMARY.record(request);
        return service.summarizeDialogue(encounterId, input);
    }

    @PostMapping("/encounters/{encounterId}/realtime-speech/{sessionId}/audio")
    com.rhn.ai.application.ClinicalRealtimeSpeechService.RealtimeSpeechEvents realtimeAudio(@PathVariable Long encounterId,
            @PathVariable String sessionId, @Valid @RequestBody RealtimeAudioRequest input) {
        byte[] audio;
        try { audio = input.audio() == null ? new byte[0] : java.util.Base64.getDecoder().decode(input.audio()); }
        catch (IllegalArgumentException ex) { throw com.rhn.shared.api.BusinessErrors.badRequest("AI_REALTIME_SPEECH_AUDIO_INVALID", "音频数据格式不正确。"); }
        return realtimeSpeech.exchange(encounterId, sessionId, audio, input.finish());
    }

    @org.springframework.web.bind.annotation.DeleteMapping("/encounters/{encounterId}/realtime-speech/{sessionId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void cancelRealtimeSpeech(@PathVariable Long encounterId, @PathVariable String sessionId) {
        realtimeSpeech.cancel(encounterId, sessionId);
    }

    @PostMapping(path = "/encounters/{encounterId}/transcriptions", consumes = "multipart/form-data")
    @ResponseStatus(HttpStatus.CREATED)
    Transcription transcribe(@PathVariable Long encounterId,
                             @RequestPart("file") MultipartFile file,
                             jakarta.servlet.http.HttpServletRequest request) throws IOException {
        return service.transcribe(encounterId, file.getContentType(), file.getBytes(),
                java.util.Objects.toString(request.getAttribute(
                        com.rhn.shared.api.CorrelationIds.ATTRIBUTE_NAME), ""));
    }

    @PostMapping("/encounters/{encounterId}/knowledge-searches")
    KnowledgeSearch searchKnowledge(@PathVariable Long encounterId,
                                    @Valid @RequestBody KnowledgeSearchRequest input) {
        return service.searchKnowledge(encounterId, input);
    }

    @PostMapping("/encounters/{encounterId}/evidence-chain")
    com.rhn.ai.application.ClinicalKnowledgeGateway.EvidenceChainResult evidenceChain(
            @PathVariable Long encounterId,
            @Valid @RequestBody EvidenceChainQuery input) {
        return service.getEvidenceChain(encounterId, input);
    }

    @PostMapping("/encounters/{encounterId}/treatment-matches")
    List<TreatmentMatch> resolveTreatments(@PathVariable Long encounterId, @Valid @RequestBody TreatmentMatchRequest input) {
        return service.resolveTreatments(encounterId, input);
    }

    @GetMapping("/wiki/doc")
    com.rhn.ai.application.ClinicalKnowledgeGateway.WikiDocResult wikiDoc(
            @RequestParam(name = "name", required = false) String name,
            @RequestParam(name = "id", required = false) String id,
            @RequestParam(name = "type", required = false) String type,
            @RequestParam(name = "icd10", required = false) String icd10) {
        String query = (name != null && !name.isBlank()) ? name : id;
        return service.getWikiDoc(query, type, icd10);
    }

    @PostMapping("/encounters/{encounterId}/plan-templates/{templateId}/preflight")
    PlanPreflight preflightPlan(@PathVariable Long encounterId, @PathVariable Long templateId,
                                @Valid @RequestBody PlanPreflightRequest input) {
        return planPreflightService.preflight(encounterId, templateId, input);
    }

    @GetMapping("/encounters/{encounterId}/suggestions")
    List<Suggestion> history(@PathVariable Long encounterId) {
        return service.history(encounterId);
    }

    @PostMapping("/suggestions/{suggestionId}/events")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void recordEvent(@PathVariable Long suggestionId, @Valid @RequestBody EventRequest input) {
        EventRecordingOutcome outcome = service.recordEvent(suggestionId, input);
        if (outcome == EventRecordingOutcome.ADOPTION_REJECTED_EXPIRED) {
            throw conflict("AI_SUGGESTION_EXPIRED", "AI 建议已过期，请重新分析后再采纳");
        }
    }

    @GetMapping("/suggestions/{suggestionId}/events")
    List<Event> eventHistory(@PathVariable Long suggestionId) {
        return service.eventHistory(suggestionId);
    }

    @PostMapping("/plan-templates/draft")
    com.rhn.ai.api.ClinicalAssistantContracts.PlanTextDraft compilePlanDraft(
            @Valid @RequestBody ClinicalAssistantContracts.CompilePlanDraftRequest input) {
        return planTemplateAiService.compilePlanDraftFromInput(input);
    }

    @PostMapping(path = "/plan-templates/draft/stream", produces = "text/event-stream")
    void compilePlanDraftStream(@Valid @RequestBody ClinicalAssistantContracts.CompilePlanDraftRequest input,
                                jakarta.servlet.http.HttpServletRequest request,
                                jakarta.servlet.http.HttpServletResponse response) {
        streamPlan(request, response, onDelta -> planTemplateAiService.compilePlanDraftFromInput(input, onDelta));
    }

    @PostMapping("/plan-templates/draft/convert")
    com.rhn.outpatient.api.OutpatientPlanTemplateContracts.SaveRequest convertPlanDraft(
            @Valid @RequestBody ClinicalAssistantContracts.CompilePlanDraftRequest input) {
        return planTemplateAiService.convertPlanDraftFromInput(input);
    }

    @PostMapping("/plan-templates/guideline-extract")
    com.rhn.ai.api.ClinicalAssistantContracts.PlanTextDraft compileGuidelinePlan(
            @Valid @RequestBody ClinicalAssistantContracts.CompileGuidelinePlanRequest input) {
        return planTemplateAiService.compilePlanFromGuideline(input);
    }

    @PostMapping(path = "/plan-templates/guideline-extract/stream", produces = "text/event-stream")
    void compileGuidelinePlanStream(@Valid @RequestBody ClinicalAssistantContracts.CompileGuidelinePlanRequest input,
                                    jakarta.servlet.http.HttpServletRequest request,
                                    jakarta.servlet.http.HttpServletResponse response) {
        streamPlan(request, response, onDelta -> planTemplateAiService.compilePlanFromGuideline(input, onDelta));
    }

    @PostMapping("/plan-templates/guideline-extract/convert")
    com.rhn.outpatient.api.OutpatientPlanTemplateContracts.SaveRequest convertGuidelinePlan(
            @Valid @RequestBody ClinicalAssistantContracts.CompileGuidelinePlanRequest input) {
        return planTemplateAiService.convertPlanFromGuideline(input);
    }

    @GetMapping("/plan-templates/mined-suggestions")
    List<ClinicalAssistantContracts.MinedPlanSuggestionView> minedPlanSuggestions() {
        return planTemplateAiService.minePersonalSuggestions();
    }

    @GetMapping("/encounters/{encounterId}/historical-stable-plan")
    ClinicalAssistantContracts.HistoricalStablePlanView getHistoricalStablePlan(@PathVariable Long encounterId) {
        return historicalPlanService.resolveHistoricalStablePlan(encounterId).orElse(null);
    }

    @GetMapping("/encounters/{encounterId}/historical-plan-comparison")
    ClinicalAssistantContracts.HistoricalPlanComparisonView compareHistoricalPlan(
            @PathVariable Long encounterId, @RequestParam Long templateId) {
        return historicalPlanComparisonService.compare(encounterId, templateId);
    }

    private void streamPlan(jakarta.servlet.http.HttpServletRequest request,
                            jakarta.servlet.http.HttpServletResponse response,
                            java.util.function.Function<java.util.function.Consumer<String>,
                                    ClinicalAssistantContracts.PlanTextDraft> operation) {
        response.setContentType("text/event-stream");
        response.setCharacterEncoding("UTF-8");
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Accel-Buffering", "no");
        try {
            var result = operation.apply(delta -> sendStreamEvent(response, "delta", java.util.Map.of("text", delta)));
            sendStreamEvent(response, "complete", result);
        } catch (RuntimeException exception) {
            if (!response.isCommitted()) {
                response.resetBuffer();
                response.setContentType("application/json");
                throw exception;
            }
            var error = exception instanceof com.rhn.shared.api.BusinessException value ? value : null;
            sendStreamEvent(response, "error", java.util.Map.of(
                    "code", error == null ? "AI_PLAN_STREAM_FAILED" : error.code(),
                    "message", error == null ? "方案生成中断，请重试。" : error.getMessage(),
                    "correlationId", java.util.Objects.toString(request.getAttribute(
                            com.rhn.shared.api.CorrelationIds.ATTRIBUTE_NAME), "")));
        }
    }
}
