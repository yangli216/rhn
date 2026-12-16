package com.rhn.ai.application;

import com.rhn.shared.time.BusinessTime;
import com.rhn.ai.application.ClinicalAiContextAssembler.ServerContext;
import com.rhn.ai.api.ClinicalAssistantContracts.AnatomyFinding;
import com.rhn.ai.api.ClinicalAssistantContracts.Capabilities;
import com.rhn.ai.api.ClinicalAssistantContracts.TreatmentMatch;
import com.rhn.ai.api.ClinicalAssistantContracts.TreatmentMatchRequest;
import com.rhn.ai.api.ClinicalAssistantContracts.TreatmentRecommendation;
import com.rhn.ai.api.ClinicalAssistantContracts.DiagnosisCandidate;
import com.rhn.ai.api.ClinicalAssistantContracts.DialogueChangeType;
import com.rhn.ai.api.ClinicalAssistantContracts.DialogueSummaryInputTurn;
import com.rhn.ai.api.ClinicalAssistantContracts.DialogueSummaryItem;
import com.rhn.ai.api.ClinicalAssistantContracts.DialogueSummaryRequest;
import com.rhn.ai.api.ClinicalAssistantContracts.DialogueSummaryResponse;
import com.rhn.ai.api.ClinicalAssistantContracts.DiagnosisInput;
import com.rhn.ai.api.ClinicalAssistantContracts.Draft;
import com.rhn.ai.api.ClinicalAssistantContracts.GenerationIntent;
import com.rhn.ai.api.ClinicalAssistantContracts.EvidenceChainQuery;
import com.rhn.ai.api.ClinicalAssistantContracts.Event;
import com.rhn.ai.api.ClinicalAssistantContracts.EventRequest;
import com.rhn.ai.api.ClinicalAssistantContracts.GenerateRequest;
import com.rhn.ai.api.ClinicalAssistantContracts.GenerationStage;
import com.rhn.ai.api.ClinicalAssistantContracts.KnowledgeReference;
import com.rhn.ai.api.ClinicalAssistantContracts.KnowledgeSearch;
import com.rhn.ai.api.ClinicalAssistantContracts.KnowledgeSearchRequest;
import com.rhn.ai.api.ClinicalAssistantContracts.RecordDraft;
import com.rhn.ai.api.ClinicalAssistantContracts.RecommendedPlan;
import com.rhn.ai.api.ClinicalAssistantContracts.SafetyAlert;
import com.rhn.ai.api.ClinicalAssistantContracts.Suggestion;
import com.rhn.ai.api.ClinicalAssistantContracts.SuggestionContent;
import com.rhn.ai.api.ClinicalAssistantContracts.Transcription;
import com.rhn.ai.domain.AiSuggestion;
import com.rhn.ai.domain.AiSuggestionEvent;
import com.rhn.ai.domain.AiSuggestionStatus;
import com.rhn.ai.infrastructure.AiSuggestionEventRepository;
import com.rhn.ai.infrastructure.AiSuggestionRepository;
import com.rhn.diagnostics.api.DiagnosticReportResponse;
import com.rhn.healthcore.api.AllergyDirectory;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.outpatient.api.EncounterDirectory;
import com.rhn.outpatient.api.OutpatientPlanTemplateDirectory;
import com.rhn.platform.terminology.api.TerminologyDirectory;
import com.rhn.shared.api.BusinessException;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import com.rhn.shared.json.JsonCodec;
import com.rhn.shared.text.Strings;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicLong;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.forbidden;
import static com.rhn.shared.api.BusinessErrors.notFound;

@Service
public class ClinicalAssistantApplicationService {
    private static final Logger log = LoggerFactory.getLogger(ClinicalAssistantApplicationService.class);
    private static final String ICD10_SYSTEM = "WHO.BD.CS.ICD10";
    private static final String PROMPT_VERSION = "RHN-CLINICAL-ASSISTANT-V17";
    private static final String LOCAL_PROMPT_VERSION = "local-assist-v2";
    /** Record-only expansion of a short chief complaint; never retrieves plans or drafts diagnoses/orders. */
    private static final String RECORD_EXPANSION_PROMPT_VERSION = "RHN-RECORD-EXPANSION-V2";
    private static final String RECORD_EXPANSION_STAGE = "RECORD_EXPANSION";
    private static final String DIAGNOSIS_RECOMMENDATION_PROMPT_VERSION = "RHN-DIAGNOSIS-RECOMMENDATION-V1";
    private static final String DIAGNOSIS_RECOMMENDATION_STAGE = "DIAGNOSIS_ONLY";
    private static final String TREATMENT_RECOMMENDATION_PROMPT_VERSION = "RHN-TREATMENT-RECOMMENDATION-V3";
    private static final String TREATMENT_RECOMMENDATION_STAGE = "TREATMENT_ONLY";
    private static final int TREATMENT_RECOMMENDATION_MAX_ITEMS = 12;
    private static final String RECORD_EXPANSION_RECOMMENDATION_LABEL = "AI推荐·待核实";
    static final int RECORD_EXPANSION_MAX_AI_MARKS_PER_FIELD = 3;
    static final int RECORD_EXPANSION_MAX_AI_MARKS_TOTAL = 8;
    private static final java.util.Set<String> RECORD_EXPANSION_UNMARKED_FIELDS = java.util.Set.of("healthEducation", "followUp");
    private static final String DISCLAIMER = "本结果仅为本地规则辅助生成的待核对建议，不构成诊断或处方；系统不会自动保存病历、确认诊断、开立医嘱或完成诊毕，须由医生独立判断并确认。";
    private static final String MODEL_DISCLAIMER = "本结果由模型基于当前就诊资料生成，并已通过院内术语、方案白名单和确定性安全规则复核；不构成诊断或处方，须由医生独立判断并确认。";
    /** 发热提示阈值（℃）。 */
    private static final java.math.BigDecimal FEVER_TEMPERATURE = new java.math.BigDecimal("38.0");
    /** 高热（危急）提示阈值（℃）。 */
    private static final java.math.BigDecimal HIGH_FEVER_TEMPERATURE = new java.math.BigDecimal("39.0");

    private final ClinicalAiRuntimePolicy runtimePolicy;
    private final EncounterDirectory encounterDirectory;
    private final ResidentDirectory residentDirectory;
    private final TerminologyDirectory terminologyDirectory;
    private final OutpatientPlanTemplateDirectory planDirectory;
    private final DiagnosisNormalizationService diagnosisNormalizer;
    private final ClinicalPlanRetrievalService planRetrieval;
    private final ExecutionContextProvider contextProvider;
    private final AiSuggestionRepository suggestions;
    private final AiSuggestionEventRepository events;
    private final JsonCodec jsonCodec;
    private final ClinicalAiModelGateway modelGateway;
    private final ClinicalAiSpeechGateway speechGateway;
    private final ClinicalKnowledgeGateway knowledgeGateway;
    private final ClinicalAiMetrics metrics;
    private final ClinicalTreatmentRecommendationService treatmentService;
    private final TransactionTemplate transactionTemplate;

    private final ClinicalAiContextAssembler contextAssembler;

    public ClinicalAssistantApplicationService(ClinicalAiContextAssembler contextAssembler,
                                        ClinicalAiRuntimePolicy runtimePolicy,
                                               EncounterDirectory encounterDirectory,

                                               ResidentDirectory residentDirectory,
                                               TerminologyDirectory terminologyDirectory,
                                               OutpatientPlanTemplateDirectory planDirectory,
                                               DiagnosisNormalizationService diagnosisNormalizer,
                                               ClinicalPlanRetrievalService planRetrieval,

                                               ExecutionContextProvider contextProvider,
                                               AiSuggestionRepository suggestions,
                                               AiSuggestionEventRepository events,
                                               JsonCodec jsonCodec,
                                               ClinicalAiModelGateway modelGateway,
                                               ClinicalAiSpeechGateway speechGateway,
                                               ClinicalKnowledgeGateway knowledgeGateway,
                                               ClinicalAiMetrics metrics, ClinicalTreatmentRecommendationService treatmentService,
                                               PlatformTransactionManager transactionManager) {
        this.contextAssembler = contextAssembler;
        this.runtimePolicy = runtimePolicy;
        this.encounterDirectory = encounterDirectory;
        this.residentDirectory = residentDirectory;
        this.terminologyDirectory = terminologyDirectory;
        this.planDirectory = planDirectory;
        this.diagnosisNormalizer = diagnosisNormalizer;
        this.planRetrieval = planRetrieval;
        this.contextProvider = contextProvider;
        this.suggestions = suggestions;
        this.events = events;
        this.jsonCodec = jsonCodec;
        this.modelGateway = modelGateway;
        this.speechGateway = speechGateway;
        this.knowledgeGateway = knowledgeGateway;
        this.metrics = metrics;
        this.treatmentService = treatmentService;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
    }

    public Capabilities capabilities() {
        ExecutionContext context = contextProvider.requireCurrent();
        ClinicalAssistantSettings runtime = runtimePolicy.current(context);
        var features = new java.util.ArrayList<>(runtime.featuresFor(context));
        if (runtime.availableFor(context) && ClinicalRealtimeSpeechService.isAvailable(runtime)) features.add("REALTIME_SPEECH");
        if (runtime.availableFor(context)
                && runtimePolicy.booleanValue(context.tenantId(), DecisionScene.RECORD_QUALITY.settingKey(), false)) {
            var decision = DecisionModelSettings.current(runtimePolicy, context.tenantId());
            if (decision.mode() != DecisionModelSettings.Mode.DISABLED && decision.ready()) features.add("RECORD_QUALITY_REVIEW");
        }
        return new Capabilities(runtime.mode().name(), runtime.availableFor(context), runtime.provider(), runtime.model(),
                runtime.messageFor(context), features);
    }

    /** Re-evaluated on every realtime request, including audio and close. */
    public ClinicalAssistantSettings authorizeRealtimeSpeech(Long encounterId) {
        Access access = requireAccess(encounterId, true);
        ClinicalAssistantSettings runtime = runtimePolicy.current(access.context());
        requireAvailable(runtime, access.context());
        if (!runtime.speechAvailable()) {
            throw new BusinessException("AI_SPEECH_UNAVAILABLE", "语音转写尚未配置。", HttpStatus.SERVICE_UNAVAILABLE);
        }
        return runtime;
    }

    public Transcription transcribe(Long encounterId, String contentType, byte[] audio) {
        return transcribe(encounterId, contentType, audio, "");
    }

    public Transcription transcribe(Long encounterId, String contentType, byte[] audio, String correlationId) {
        Access access = requireAccess(encounterId, true);
        ClinicalAssistantSettings runtime = runtimePolicy.current(access.context());
        requireAvailable(runtime, access.context());
        if (!runtime.speechAvailable()) {
            throw new BusinessException("AI_SPEECH_UNAVAILABLE",
                    "语音转写尚未配置；医生站其他功能不受影响。", HttpStatus.SERVICE_UNAVAILABLE);
        }
        String normalizedType = safe(contentType).toLowerCase(Locale.ROOT).split(";", 2)[0];
        Map<String, String> extensions = Map.of("audio/webm", "webm", "audio/wav", "wav",
                "audio/x-wav", "wav", "audio/mpeg", "mp3", "audio/mp4", "mp4",
                "audio/m4a", "m4a", "audio/x-m4a", "m4a");
        String extension = extensions.get(normalizedType);
        if (extension == null) {
            throw new BusinessException("AI_SPEECH_FORMAT_UNSUPPORTED", "仅支持 webm、wav、mp3、mp4 或 m4a 录音。",
                    HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        }
        if (audio == null || audio.length == 0) {
            throw new BusinessException("AI_SPEECH_EMPTY", "录音内容为空，请重新录制。", HttpStatus.BAD_REQUEST);
        }
        if (audio.length > runtime.maxAudioBytes()) {
            throw new BusinessException("AI_SPEECH_TOO_LARGE",
                    "录音超过 " + displayBytes(runtime.maxAudioBytes()) + "，请缩短后重试。",
                    HttpStatus.PAYLOAD_TOO_LARGE);
        }
        String transcript;
        long startedNanos = System.nanoTime();
        try {
            transcript = speechGateway.transcribe(new ClinicalAiSpeechGateway.SpeechRequest(
                    normalizedType, "clinical-dictation." + extension, audio, "zh"), runtime);
        } catch (ClinicalAiModelException exception) {
            logSpeechFailure(correlationId, exception.reason().name(), exception.providerStatus(),
                    exception.providerCode(), startedNanos, audio.length, normalizedType);
            if (exception.reason() == ClinicalAiModelException.Reason.QUOTA_EXHAUSTED) {
                throw new BusinessException("AI_SPEECH_QUOTA_EXHAUSTED",
                        "语音识别额度已用尽，请联系管理员核对百炼额度或切换可用模型。", HttpStatus.SERVICE_UNAVAILABLE);
            }
            throw new BusinessException("AI_SPEECH_PROVIDER_UNAVAILABLE",
                    "语音转写暂时不可用，请改用文字输入或稍后重试。", HttpStatus.BAD_GATEWAY);
        } catch (RuntimeException exception) {
            logSpeechFailure(correlationId, "UNEXPECTED:" + exception.getClass().getSimpleName(), null, null,
                    startedNanos, audio.length, normalizedType);
            throw new BusinessException("AI_SPEECH_PROVIDER_UNAVAILABLE",
                    "语音转写暂时不可用，请改用文字输入或稍后重试。", HttpStatus.BAD_GATEWAY);
        }
        return new Transcription(clipped(transcript, 10000), runtime.provider(), runtime.speechModel(),
                normalizedType, audio.length, Instant.now());
    }

    /** Operational trace only: stage, upstream status, timing and size; never audio, text or patient data. */
    private void logSpeechFailure(String correlationId, String stage, Integer providerStatus, String providerCode,
                                  long startedNanos, int audioBytes, String contentType) {
        log.warn("speech transcription failed correlationId={} stage={} providerStatus={} providerCode={} elapsedMs={} audioBytes={} contentType={}",
                safe(correlationId), stage, providerStatus, providerCode, (System.nanoTime() - startedNanos) / 1_000_000,
                audioBytes, contentType);
    }

    public KnowledgeSearch searchKnowledge(Long encounterId, KnowledgeSearchRequest input) {
        Access access = requireAccess(encounterId, true);
        ClinicalAssistantSettings runtime = runtimePolicy.current(access.context());
        requireAvailable(runtime, access.context());
        if (!runtime.knowledgeAvailable()) {
            throw new BusinessException("AI_KNOWLEDGE_UNAVAILABLE",
                    "医学知识检索尚未配置；医生站其他功能不受影响。", HttpStatus.SERVICE_UNAVAILABLE);
        }
        String query = clipped(input.query(), 500);
        List<ClinicalKnowledgeGateway.KnowledgeResult> raw;
        try {
            raw = knowledgeGateway.search(query, runtime.maxKnowledgeResults(), runtime);
        } catch (RuntimeException exception) {
            throw new BusinessException("AI_KNOWLEDGE_PROVIDER_UNAVAILABLE",
                    "医学知识检索暂时不可用，请稍后重试。", HttpStatus.BAD_GATEWAY);
        }
        List<KnowledgeReference> results = raw == null ? List.of() : raw.stream()
                .filter(java.util.Objects::nonNull)
                .filter(value -> !blank(value.id()) && !blank(value.title()) && !blank(value.sourceName()))
                .limit(runtime.maxKnowledgeResults())
                .map(value -> new KnowledgeReference(clipped(value.id(), 200), clipped(value.title(), 500),
                        clipped(value.excerpt(), 2000), value.score() == null ? null
                        : Math.max(0, Math.min(value.score(), 1)), clipped(value.sourceName(), 300),
                        clipped(value.sourceId(), 200), clipped(value.publishYear(), 32),
                        clipped(value.resourcePosition(), 500)))
                .toList();
        return new KnowledgeSearch(query, runtime.provider(), results, Instant.now());
    }

    public DialogueSummaryResponse summarizeDialogue(Long encounterId, DialogueSummaryRequest input) {
        Access access = requireAccess(encounterId, true);
        ClinicalAssistantSettings runtime = runtimePolicy.current(access.context());
        requireAvailable(runtime, access.context());
        List<DialogueSummaryInputTurn> contextTurns = input.contextTurns() == null ? List.of() : input.contextTurns().stream()
                .filter(java.util.Objects::nonNull)
                .map(t -> new DialogueSummaryInputTurn(clipped(t.id(), 64), normalizeSpeaker(t.speaker()),
                        clipped(t.text(), 1000), clipped(t.timestamp(), 32)))
                .filter(t -> !blank(t.id()) && !blank(t.text()))
                .limit(6)
                .toList();
        List<DialogueSummaryInputTurn> newTurns = input.newTurns().stream()
                .filter(java.util.Objects::nonNull)
                .map(t -> new DialogueSummaryInputTurn(clipped(t.id(), 64), normalizeSpeaker(t.speaker()),
                        clipped(t.text(), 2000), clipped(t.timestamp(), 32)))
                .filter(t -> !blank(t.id()) && !blank(t.text()))
                .limit(20)
                .toList();
        if (newTurns.isEmpty()) {
            return new DialogueSummaryResponse(List.of(), runtime.provider(), runtime.model());
        }
        if (runtime.mode() != ClinicalAssistantSettings.Mode.MODEL) {
            return new DialogueSummaryResponse(mockSummarizeDialogue(newTurns), runtime.provider(), runtime.model());
        }
        var sanitized = new DialogueSummaryRequest(contextTurns, newTurns);
        ClinicalAiModelGateway.DialogueSummaryResult result;
        try {
            result = modelGateway.summarizeDialogue(sanitized, runtime);
        } catch (ClinicalAiModelException ex) {
            throw new BusinessException("AI_DIALOGUE_SUMMARY_UNAVAILABLE",
                    "对话要点整理暂时不可用，已保留原始转写。", HttpStatus.BAD_GATEWAY);
        }
        return normalizeDialogueSummary(sanitized, result, runtime.provider(), runtime.model());
    }

    static DialogueSummaryResponse normalizeDialogueSummary(DialogueSummaryRequest request,
            ClinicalAiModelGateway.DialogueSummaryResult result, String provider, String model) {
        if (result == null || result.items().isEmpty()) return new DialogueSummaryResponse(List.of(), provider, model);
        var turnById = new LinkedHashMap<String, DialogueSummaryInputTurn>();
        for (var turn : request.newTurns()) turnById.put(turn.id(), turn);
        List<DialogueSummaryItem> normalized = new ArrayList<>();
        Set<String> covered = new LinkedHashSet<>();
        List<DialogueSummaryInputTurn> context = request.contextTurns() == null ? List.of() : request.contextTurns();
        boolean reliable = turnById.size() == request.newTurns().size() && result.items().size() <= 30
                && context.stream().noneMatch(turn -> turnById.containsKey(turn.id()));
        for (var item : result.items()) {
            if (normalized.size() >= 30) break;
            List<String> ids = item.sourceTurnIds().stream().filter(turnById::containsKey).distinct().toList();
            // Never fabricate provenance for an unlinked item or silently transfer a context result to the new batch.
            if (blank(item.summary()) || ids.isEmpty() || ids.size() != item.sourceTurnIds().size()) {
                reliable = false;
                continue;
            }
            String speaker = normalizeSpeaker(item.speaker());
            if (!speaker.equals(item.speaker()) || item.summary().length() > 300 || ids.stream()
                    .map(turnById::get).anyMatch(t -> !"UNKNOWN".equals(t.speaker()) && !t.speaker().equals(speaker))) {
                reliable = false;
            }
            covered.addAll(ids);
            normalized.add(new DialogueSummaryItem(speaker, clipped(item.summary(), 300), ids, turnById.get(ids.getFirst()).timestamp()));
        }
        DialogueChangeType change = reliable && covered.equals(turnById.keySet())
                ? dialogueChangeType(request.newTurns(), context, result.changeType()) : DialogueChangeType.UNCERTAIN;
        return new DialogueSummaryResponse(normalized, provider, model, change);
    }

    private static DialogueChangeType dialogueChangeType(List<DialogueSummaryInputTurn> turns,
            List<DialogueSummaryInputTurn> context, String signal) {
        if (signal == null) return DialogueChangeType.UNCERTAIN;
        DialogueChangeType change;
        try {
            change = DialogueChangeType.valueOf(signal);
        } catch (IllegalArgumentException invalid) {
            return DialogueChangeType.UNCERTAIN;
        }
        // A model's no-change claim alone cannot suppress a new statement or a short reply to a question.
        if (change == DialogueChangeType.NO_CHANGE && turns.stream().anyMatch(turn ->
                !turn.text().matches("(?:你好|您好|谢谢|再见)[，。！!]*") && context.stream().noneMatch(prior ->
                        turn.text().length() > 2 && prior.speaker().equals(turn.speaker()) && prior.text().equals(turn.text())))) {
            return DialogueChangeType.UNCERTAIN;
        }
        return change;
    }

    private static String normalizeSpeaker(String speaker) {
        if ("DOCTOR".equals(speaker) || "PATIENT".equals(speaker)) return speaker;
        return "UNKNOWN";
    }

    private static List<DialogueSummaryItem> mockSummarizeDialogue(List<DialogueSummaryInputTurn> turns) {
        List<DialogueSummaryItem> out = new java.util.ArrayList<>();
        for (var turn : turns) {
            String cleaned = turn.text()
                    .replaceAll("^(?:嗯+|啊+|哦+|呃+|那个|就是)[，,。、\\s]*", "")
                    .replaceAll("[，,。、\\s]*(?:嗯+|啊+|哦+|呃+)$", "")
                    .trim();
            if (cleaned.isEmpty()) continue;
            String speaker = turn.speaker();
            if ("UNKNOWN".equals(speaker)) {
                speaker = (cleaned.endsWith("？") || cleaned.endsWith("?") || cleaned.contains("有没有") || cleaned.contains("吗？"))
                        ? "DOCTOR" : "PATIENT";
            }
            out.add(new DialogueSummaryItem(speaker, clipped(cleaned, 300), List.of(turn.id()), turn.timestamp()));
        }
        return out;
    }

    public List<TreatmentMatch> resolveTreatments(Long encounterId, TreatmentMatchRequest input) {
        Access access = requireAccess(encounterId, true);
        if (!java.util.Objects.equals(access.context().organizationId(), access.encounter().organizationId())) {
            throw new BusinessException("AI_CATALOG_CONTEXT_MISMATCH", "请切换到本次就诊机构后核对医嘱。", HttpStatus.CONFLICT);
        }
        var intents = input.intents().stream().map(item -> new TreatmentRecommendation(item.type(), item.catalogItemId(), item.medicationId(),
                null, item.name(), item.specification(), item.rationale(), null, null,
                "EXAMINATION".equalsIgnoreCase(item.type()) ? item.examination() : null, null)).toList();
        return treatmentService.resolve(intents, LocalDate.now(BusinessTime.ZONE));
    }

    public ClinicalKnowledgeGateway.EvidenceChainResult getEvidenceChain(Long encounterId, EvidenceChainQuery input) {
        Access access = requireAccess(encounterId, true);
        ClinicalAssistantSettings runtime = runtimePolicy.current(access.context());
        requireAvailable(runtime, access.context());
        if (!runtime.knowledgeAvailable()) {
            throw new BusinessException("AI_KNOWLEDGE_UNAVAILABLE",
                    "临床知识库服务尚未配置；医生站其他功能不受影响。", HttpStatus.SERVICE_UNAVAILABLE);
        }

        ResidentDirectory.ResidentSnapshot resident = residentDirectory.requireSnapshot(access.encounter().residentId());
        Integer age = null;
        if (resident.birthDate() != null) {
            age = java.time.Period.between(resident.birthDate(), BusinessTime.today()).getYears();
        }
        String gender = safe(resident.gender());

        String chiefComplaint = input.chiefComplaint();
        String presentIllness = input.presentIllness();
        String physicalExam = input.physicalExam();
        String medicalHistory = input.medicalHistory();
        Map<String, Object> vitals = input.vitals() == null ? Map.of() : input.vitals();

        var patientContext = new ClinicalKnowledgeGateway.EvidenceChainRequest.PatientContext(
                age,
                gender,
                chiefComplaint,
                presentIllness,
                physicalExam,
                medicalHistory,
                vitals
        );

        var request = new ClinicalKnowledgeGateway.EvidenceChainRequest(
                input.diagnosis(),
                input.diagnosisCode(),
                patientContext
        );

        try {
            return knowledgeGateway.evaluateEvidenceChain(request, runtime);
        } catch (RuntimeException exception) {
            throw new BusinessException("AI_EVIDENCE_CHAIN_UNAVAILABLE",
                    "循证推导服务暂时不可用，请稍后重试。", HttpStatus.BAD_GATEWAY);
        }
    }

    public ClinicalKnowledgeGateway.WikiDocResult getWikiDoc(String query, String type) {
        return getWikiDoc(query, type, null);
    }

    public ClinicalKnowledgeGateway.WikiDocResult getWikiDoc(String query, String type, String icd10) {
        ExecutionContext requestContext = contextProvider.requireCurrent();
        ClinicalAssistantSettings runtime = runtimePolicy.current(requestContext);
        requireAvailable(runtime, requestContext);
        if (!runtime.knowledgeAvailable()) {
            throw new BusinessException("AI_KNOWLEDGE_UNAVAILABLE",
                    "临床知识库服务尚未配置；医生站其他功能不受影响。", HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            ClinicalKnowledgeGateway.WikiDocResult doc = (icd10 != null && !icd10.isBlank())
                    ? knowledgeGateway.lookupWikiDoc(query, type, icd10, runtime)
                    : knowledgeGateway.lookupWikiDoc(query, type, runtime);
            if (doc == null) {
                throw notFound("AI_WIKI_DOC_NOT_FOUND", "未找到对应的临床说明书或指南文档");
            }
            return doc;
        } catch (BusinessException e) {
            throw e;
        } catch (RuntimeException exception) {
            throw new BusinessException("AI_WIKI_DOC_UNAVAILABLE",
                    "知识库文档服务暂时不可用，请稍后重试。", HttpStatus.BAD_GATEWAY);
        }
    }

    private static String displayBytes(int bytes) {
        if (bytes % (1024 * 1024) == 0) return bytes / (1024 * 1024) + " MB";
        if (bytes % 1024 == 0) return bytes / 1024 + " KB";
        return bytes + " bytes";
    }

    /** Match visible, existing whole plans before generating any clinical draft. */
    public List<RecommendedPlan> recommendPlans(Long encounterId, GenerateRequest input) {
        Access access = requireAccess(encounterId, true);
        var index = planDirectory.searchIndexForCurrentContext();
        if (index.isEmpty()) return List.of();
        // Proactive lookups are free: deterministic diagnosis/keyword matching only, never a model call.
        if (input.planPreview()) return recommendedPlans(retrievePlans(input, index));
        ClinicalAssistantSettings runtime = runtimePolicy.current(access.context());
        List<String> expansion = List.of();
        if (runtime.mode() == ClinicalAssistantSettings.Mode.MODEL && !planSearchText(input).isBlank()) {
            requireAvailable(runtime, access.context());
            try {
                var query = modelGateway.expandPlanQuery(planSearchText(input), runtime);
                if (query != null) expansion = query.terms();
            } catch (ClinicalAiModelException unavailable) {
                log.info("Plan query expansion unavailable; retaining lexical recall, reason={}", unavailable.reason());
            }
        }
        var matches = retrievePlans(input, index, expansion);
        if (matches.isEmpty()) return List.of();
        if (runtime.mode() != ClinicalAssistantSettings.Mode.MODEL) return recommendedPlans(matches);
        requireAvailable(runtime, access.context());
        var context = contextAssembler.load(access.context(), access.encounter(), false);
        var ids = matches.stream().map(match -> match.plan().id()).toList();
        var candidates = planDirectory.visibleByIds(ids).stream()
                .sorted(Comparator.comparingInt(plan -> ids.indexOf(plan.id()))).toList();
        if (candidates.isEmpty()) return List.of();
        var request = new ClinicalAiModelGateway.ModelRequest("CLINICAL_PLAN_MATCH_V1", input.question(),
                input.voiceTranscript(), input.draft(), context.resident(), context.allergies(), candidates,
                List.of(), List.of(), null, input.receptionScene(), input.receptionSceneContext(),
                "PLAN_MATCH", List.of(), new ClinicalAiModelGateway.TemporalContext(Instant.now(), access.encounter().registeredAt()));
        // A separate matching prompt returns existing IDs only; no suggestion or draft is persisted.
        try {
            var result = modelGateway.analyze(request, runtime);
            return validatedPlans(result == null ? List.of() : result.recommendedPlans(), candidates);
        } catch (ClinicalAiModelException exception) {
            log.warn("Whole plan matching failed, reason={}, correlationId={}", exception.reason(), access.context().correlationId());
            throw conflict("AI_PLAN_MATCH_UNAVAILABLE", "诊疗方案匹配暂不可用，可重试或跳过匹配继续 AI 共写。");
        }
    }

    public Suggestion generate(Long encounterId, GenerateRequest input) {
        return generate(encounterId, input, null);
    }

    public Suggestion generate(Long encounterId, GenerateRequest input, java.util.function.Consumer<String> onDelta) {
        return generate(encounterId, input, onDelta, null);
    }

    public Suggestion generate(Long encounterId, GenerateRequest input, java.util.function.Consumer<String> onDelta,
                               java.util.function.Consumer<GenerationStage> onStage) {
        if (input.planPreview()) throw badRequest("AI_INTENT_UNSUPPORTED", "PLAN_PREVIEW 仅用于诊疗方案匹配");
        long started = System.nanoTime();
        ExecutionContext requestContext = contextProvider.requireCurrent();
        ClinicalAssistantSettings runtime = runtimePolicy.current(requestContext);
        GenerationTiming timing = new GenerationTiming();
        java.util.function.Consumer<String> timedOnDelta = onDelta == null ? null : delta -> {
            timing.firstDeltaMs.compareAndSet(-1, elapsedMillis(started));
            onDelta.accept(delta);
        };
        String outcome = "IN_PROGRESS";
        try {
        long phaseStarted = System.nanoTime();
        requireAvailable(runtime, requestContext);
        Access access = requireAccess(encounterId, true);
        requireRecordExpansionInput(input, runtime);
        requireScopedRecommendationInput(input, runtime);
        Instant now = Instant.now();
        var temporalContext = new ClinicalAiModelGateway.TemporalContext(now, access.encounter().registeredAt());
        ServerContext serverContext = contextAssembler.load(access.context(), access.encounter(), true);
        timing.contextLoadMs = elapsedMillis(phaseStarted);

        phaseStarted = System.nanoTime();
        List<ClinicalPlanRetrievalService.Match> recalled = input.recordExpansion() || input.scopedRecommendation() ? List.of()
                : retrievePlans(input, serverContext.plans());
        var candidates = planDirectory.visibleByIds(recalled.stream().map(match -> match.plan().id()).toList())
                .stream().collect(java.util.stream.Collectors.toMap(OutpatientPlanTemplateDirectory.PlanTemplateSnapshot::id, plan -> plan));
        List<ClinicalPlanRetrievalService.Match> planMatches = recalled.stream()
                .filter(match -> candidates.containsKey(match.plan().id()))
                .map(match -> new ClinicalPlanRetrievalService.Match(candidates.get(match.plan().id()),
                        match.score(), match.clinicalScore(), match.evidence())).toList();
        if (input.receptionSceneContext() != null && input.receptionSceneContext().selectedReportIds() != null
                && !serverContext.reports().stream().map(DiagnosticReportResponse::id).toList()
                .containsAll(input.receptionSceneContext().selectedReportIds())) {
            throw conflict("AI_REPORT_CONTEXT_STALE", "选定报告已变化或不属于可用就诊资料，请刷新后重试");
        }
        SuggestionContent priorSuggestion = requirePriorSuggestion(access, input, serverContext, now, runtime);
        String contextHash = contextHash(access, input);
        timing.planRecallMs = elapsedMillis(phaseStarted);
        timing.planMatches = planMatches.size();

        phaseStarted = System.nanoTime();
        Analysis analysis;
        try {
            analysis = runtime.mode() == ClinicalAssistantSettings.Mode.MODEL
                    ? analyzeWithModel(input, serverContext, planMatches, priorSuggestion, runtime, temporalContext,
                    timedOnDelta, onStage, timing)
                    : analyzeLocally(access, input, serverContext, planMatches);
        } finally {
            timing.analysisMs = elapsedMillis(phaseStarted);
        }
        SuggestionContent content = analysis.content();

        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("source", runtime.mode().name());
        evidence.put("promptVersion", runtime.mode() == ClinicalAssistantSettings.Mode.MODEL ? promptVersion(input) : null);
        evidence.put("intent", input.recordExpansion() || input.scopedRecommendation() ? input.intent()
                : GenerationIntent.FULL_ANALYSIS);
        evidence.put("parentSuggestionId", input.parentSuggestionId());
        evidence.put("receptionScene", input.receptionScene());
        evidence.put("receptionSceneContext", input.receptionSceneContext());
        evidence.put("temporalContext", temporalContext);
        evidence.put("clientContextHash", contextHash);
        evidence.put("clinicalDraftHash", clinicalDraftHash(access, input));
        evidence.put("serverContextHash", serverContext.hash());
        evidence.put("presentInputFields", presentInputFields(input));
        evidence.put("planRetrieval", planMatches.stream().map(match -> Map.of(
                "templateId", match.plan().id(), "score", match.score(),
                "clinicalScore", match.clinicalScore(), "reasons", match.evidence())).toList());
        evidence.put("clinicalWriteInvoked", false);

        phaseStarted = System.nanoTime();
        AiSuggestion value;
        try {
            value = transactionTemplate.execute(status -> {
                AiSuggestion saved = suggestions.save(new AiSuggestion(access.context().tenantId(), access.encounter().residentId(),
                        access.encounter().id(), access.encounter().organizationId(), access.encounter().departmentId(),
                        input.clientContextFingerprint().trim(), contextHash, jsonCodec.write(content), jsonCodec.write(evidence),
                        serverContext.hash(), analysis.riskLevel(), runtime.provider(), runtime.model(),
                        runtime.mode() == ClinicalAssistantSettings.Mode.MODEL ? promptVersion(input) : LOCAL_PROMPT_VERSION,
                        access.context().practitionerId(), access.context().subjectId(), now,
                        now.plus(runtime.suggestionTtl())));
                events.save(new AiSuggestionEvent(saved.tenantId(), saved.id(), "GENERATED", null, "GENERATED",
                        access.context().practitionerId(), access.context().subjectId(), null, saved.contextHash(),
                        "GENERATED-" + saved.id(), runtime.mode() == ClinicalAssistantSettings.Mode.MODEL
                                ? "模型辅助建议生成" : "本地辅助建议生成", jsonCodec.write(Map.of(
                        "provider", runtime.provider(), "mode", runtime.mode().name())), now));
                return saved;
            });
        } finally {
            timing.persistenceMs = elapsedMillis(phaseStarted);
        }
        Suggestion result = view(value, content, now);
        outcome = "SUCCESS";
        metrics.recordGeneration(runtime.mode().name(), runtime.provider(), "SUCCESS", System.nanoTime() - started);
        return result;
        } catch (RuntimeException exception) {
            outcome = exception instanceof BusinessException business ? business.code() : "UNEXPECTED_ERROR";
            metrics.recordGeneration(runtime.mode().name(), runtime.provider(), outcome, System.nanoTime() - started);
            throw exception;
        } finally {
            long analysisOtherMs = timing.analysisMs < 0 ? -1
                    : Math.max(0, timing.analysisMs - Math.max(0, timing.primaryModelMs)
                    - Math.max(0, timing.treatmentMs));
            log.info("clinical_ai_generation_timing correlationId={} mode={} provider={} model={} streaming={} "
                            + "outcome={} contextLoadMs={} planRecallMs={} analysisMs={} primaryModelMs={} "
                            + "firstDeltaMs={} treatmentMs={} analysisOtherMs={} persistenceMs={} totalMs={} "
                            + "planMatches={} treatmentIntents={}",
                    requestContext.correlationId(), runtime.mode().name(), runtime.provider(), runtime.model(),
                    onDelta != null, outcome, timing.contextLoadMs, timing.planRecallMs, timing.analysisMs,
                    timing.primaryModelMs, timing.firstDeltaMs.get(), timing.treatmentMs, analysisOtherMs,
                    timing.persistenceMs, elapsedMillis(started), timing.planMatches, timing.treatmentIntents);
        }
    }

    @Transactional(readOnly = true)
    public List<Suggestion> history(Long encounterId) {
        Access access = requireAccess(encounterId, false);
        Instant now = Instant.now();
        return suggestions.findTop50ByTenantIdAndEncounterIdOrderByGeneratedAtDescIdDesc(
                        access.context().tenantId(), access.encounter().id()).stream()
                .map(value -> {
                    requireSuggestionScope(value, access);
                    return view(value, readContent(value), now);
                }).toList();
    }

    @Transactional
    public EventRecordingOutcome recordEvent(Long suggestionId, EventRequest input) {
        ExecutionContext context = requireDoctorContext();
        AiSuggestion value = suggestions.lockByIdAndTenantId(suggestionId, context.tenantId())
                .orElseThrow(() -> notFound("AI_SUGGESTION_NOT_FOUND", "未找到 AI 建议"));
        Access access = requireAccess(value.encounterId(), "ADOPTED".equals(input.eventType()));
        requireSuggestionScope(value, access);

        AiSuggestionEvent replay = events.findByTenantIdAndSuggestionIdAndCommandCode(
                context.tenantId(), value.id(), input.commandCode().trim()).orElse(null);
        if (replay != null) {
            if (!replay.contextHash().equals(input.contextHash())
                    || !(replay.eventType().equals(input.eventType()) || "EXPIRED".equals(replay.eventType()))) {
                throw conflict("AI_EVENT_COMMAND_CONFLICT", "相同命令编号已经用于其他 AI 建议事件");
            }
            EventRecordingOutcome replayOutcome = "ADOPTED".equals(input.eventType()) && "EXPIRED".equals(replay.eventType())
                    ? EventRecordingOutcome.ADOPTION_REJECTED_EXPIRED : EventRecordingOutcome.RECORDED;
            metrics.recordSuggestionEvent(input.eventType(), replayOutcome == EventRecordingOutcome.RECORDED
                    ? "REPLAY" : "REJECTED_EXPIRED");
            return replayOutcome;
        }
        if (!value.contextHash().equals(input.contextHash())) {
            throw conflict("AI_SUGGESTION_CONTEXT_CHANGED", "当前病历上下文与建议生成时不一致，请重新分析");
        }

        Instant now = Instant.now();
        String from = value.status().name();
        String eventType = input.eventType();
        boolean expiredAdoption = false;
        boolean terminal = Set.of(AiSuggestionStatus.ADOPTED, AiSuggestionStatus.IGNORED,
                AiSuggestionStatus.FAILED).contains(value.status());
        if (!now.isBefore(value.expiresAt()) && !terminal) {
            value.expire(now, "建议超过有效期");
            eventType = "EXPIRED";
            expiredAdoption = "ADOPTED".equals(input.eventType());
        } else {
            try {
                if ("ADOPTED".equals(eventType)) value.adopt(Strings.trimToNull(input.sectionCode()));
                if ("IGNORED".equals(eventType)) value.ignore();
            } catch (IllegalStateException exception) {
                throw conflict("AI_SUGGESTION_STATE_INVALID", "当前 AI 建议状态不允许执行该操作");
            }
        }
        events.save(new AiSuggestionEvent(context.tenantId(), value.id(), eventType, from, value.status().name(),
                context.practitionerId(), context.subjectId(), Strings.trimToNull(input.sectionCode()), value.contextHash(),
                input.commandCode().trim(), Strings.trimToNull(input.detail()), jsonCodec.write(input), now));
        metrics.recordSuggestionEvent(eventType, expiredAdoption ? "REJECTED_EXPIRED" : "RECORDED");
        return expiredAdoption ? EventRecordingOutcome.ADOPTION_REJECTED_EXPIRED : EventRecordingOutcome.RECORDED;
    }

    @Transactional(readOnly = true)
    public List<Event> eventHistory(Long suggestionId) {
        ExecutionContext context = requireDoctorContext();
        AiSuggestion value = suggestions.findById(suggestionId)
                .filter(item -> item.tenantId().equals(context.tenantId()))
                .orElseThrow(() -> notFound("AI_SUGGESTION_NOT_FOUND", "未找到 AI 建议"));
        requireSuggestionScope(value, requireAccess(value.encounterId(), false));
        return events.findByTenantIdAndSuggestionIdOrderByOccurredAtAsc(context.tenantId(), suggestionId).stream()
                .map(item -> new Event(item.id(), item.eventType(), item.statusFrom(), item.statusTo(),
                        item.commandCode(), item.sectionCode(), item.contextHash(), item.detail(), item.occurredAt()))
                .toList();
    }

    private Analysis analyzeLocally(Access access, GenerateRequest input, ServerContext serverContext,
                                    List<ClinicalPlanRetrievalService.Match> planMatches) {
        Draft draft = input.draft();
        List<String> missing = missingInformation(draft);
        List<SafetyAlert> alerts = safetyAlerts(draft, serverContext.allergies());
        List<DiagnosisCandidate> candidates = diagnosisCandidates(access.context().tenantId(), draft, alerts);
        List<RecommendedPlan> plans = recommendedPlans(planMatches);
        String summary = "已核对病历完整性、生命体征、过敏风险及 " + draft.diagnoses().size()
                + " 条诊断编码；发现 " + missing.size() + " 项待补充信息、" + alerts.size()
                + " 项优先核对内容，并匹配 " + plans.size() + " 个院内既有方案。";
        SuggestionContent content = new SuggestionContent(summary, enrichRecordDraftFromInput(conservativeRecordDraft(draft), input),
                candidates, List.of(), missing, alerts, plans, DISCLAIMER);
        String risk = alerts.stream().anyMatch(value -> "CRITICAL".equals(value.level())) ? "CRITICAL"
                : alerts.isEmpty() ? "INFO" : "MEDIUM";
        return new Analysis(content, risk);
    }

    private Analysis analyzeWithModel(GenerateRequest input, ServerContext serverContext,
                                      List<ClinicalPlanRetrievalService.Match> planMatches,
                                      SuggestionContent priorSuggestion, ClinicalAssistantSettings runtime,
                                      ClinicalAiModelGateway.TemporalContext temporalContext,
                                      java.util.function.Consumer<String> onDelta,
                                      java.util.function.Consumer<GenerationStage> onStage, GenerationTiming timing) {
        SuggestionContent raw;
        long modelStarted = System.nanoTime();
        try {
            var request = new ClinicalAiModelGateway.ModelRequest(promptVersion(input),
                    Strings.trimToNull(input.question()), Strings.trimToNull(input.voiceTranscript()), input.draft(),
                    serverContext.resident(), serverContext.allergies(),
                    planMatches.stream().map(ClinicalPlanRetrievalService.Match::plan).toList(),
                    serverContext.reports(), serverContext.clinicalHistory(), priorSuggestion,
                    input.receptionScene(), input.receptionSceneContext(),
                    generationStage(input), List.of(), temporalContext);
            raw = onDelta == null ? modelGateway.analyze(request, runtime)
                    : modelGateway.analyzeStreaming(request, runtime, onDelta);
        } catch (RuntimeException exception) {
            ClinicalAiModelException modelException = exception instanceof ClinicalAiModelException value ? value : null;
            // Only diagnostic metadata: exception messages/stacks can contain clinical text or provider secrets.
            log.warn("Clinical AI generation failed, correlationId={}, reason={}, providerStatus={}, exceptionType={}",
                    contextProvider.requireCurrent().correlationId(),
                    modelException == null ? ClinicalAiModelException.Reason.UNKNOWN : modelException.reason(),
                    modelException == null ? null : modelException.providerStatus(), exception.getClass().getSimpleName());
            if (modelException != null && modelException.reason() == ClinicalAiModelException.Reason.QUOTA_EXHAUSTED) {
                throw new BusinessException("AI_MODEL_QUOTA_EXHAUSTED", modelException.userMessage(), HttpStatus.SERVICE_UNAVAILABLE);
            }
            throw new BusinessException("AI_MODEL_UNAVAILABLE",
                    modelException == null ? "模型辅助暂时不可用，请稍后重试；医生站其他功能不受影响。"
                            : modelException.userMessage(), HttpStatus.BAD_GATEWAY);
        } finally {
            timing.primaryModelMs = elapsedMillis(modelStarted);
        }
        if (raw == null) {
            throw new BusinessException("AI_MODEL_RESPONSE_INVALID", "模型未返回有效的结构化建议，请稍后重试。",
                    HttpStatus.BAD_GATEWAY);
        }

        List<SafetyAlert> alerts = safetyAlerts(input.draft(), serverContext.allergies());
        alerts.addAll(validatedBirthDateAlerts(raw.safetyAlerts(), serverContext.resident(), temporalContext.currentDate()));
        alerts = distinctAlerts(alerts, 10);
        if (input.recordExpansion()) return recordExpansionAnalysis(raw, input, alerts);
        if (input.diagnosisRecommendation()) return diagnosisRecommendationAnalysis(raw, alerts);
        if (input.treatmentRecommendation()) {
            return treatmentRecommendationAnalysis(raw, input, serverContext, runtime, temporalContext, alerts,
                    onStage, timing);
        }
        List<String> missing = distinctStrings(merge(missingInformation(input.draft()), raw.missingInformation()), 10, 300);
        List<DiagnosisCandidate> candidates = validatedDiagnosisCandidates(raw.diagnosisCandidates(), 3);
        List<DiagnosisCandidate> differentials = validatedDiagnosisCandidates(raw.differentialDiagnoses(), 5);
        List<RecommendedPlan> plans = validatedPlans(raw.recommendedPlans(),
                planMatches.stream().map(ClinicalPlanRetrievalService.Match::plan).toList());
        List<AnatomyFinding> anatomyFindings = validatedAnatomyFindings(raw.anatomyFindings(), input, serverContext.reports());
        RecordDraft recordDraft = enrichRecordDraftFromInput(validatedRecordDraft(raw.recordDraft()), input);
        String summary = clipped(raw.summary(), 1000);
        if (blank(summary)) {
            summary = "已完成病历草稿、诊断与鉴别方向、风险和院内方案的结构化辅助分析，请逐项核对。";
        }
        SuggestionContent content = new SuggestionContent(summary, recordDraft, candidates, differentials,
                missing, alerts, plans, MODEL_DISCLAIMER, List.of(), List.of(), anatomyFindings);
        if (onStage != null) onStage.accept(new GenerationStage("DIAGNOSES", input.clientContextFingerprint().trim(), content));
        timing.treatmentIntents = raw.treatmentRecommendations().size();
        if (!raw.treatmentRecommendations().isEmpty()) {
            var request = new ClinicalAiModelGateway.ModelRequest(PROMPT_VERSION, Strings.trimToNull(input.question()),
                    Strings.trimToNull(input.voiceTranscript()), input.draft(), serverContext.resident(), serverContext.allergies(),
                    planMatches.stream().map(ClinicalPlanRetrievalService.Match::plan).toList(),
                    serverContext.reports(), serverContext.clinicalHistory(), content,
                    input.receptionScene(), input.receptionSceneContext()).withTemporalContext(temporalContext);
            long treatmentStarted = System.nanoTime();
            ClinicalTreatmentRecommendationService.Result treatment;
            try {
                treatment = treatmentService.recommend(raw.treatmentRecommendations(), request, runtime);
            } finally {
                timing.treatmentMs = elapsedMillis(treatmentStarted);
            }
            List<SafetyAlert> completeAlerts = new ArrayList<>(alerts);
            completeAlerts.addAll(treatment.alerts());
            alerts = distinctAlerts(completeAlerts, 20);
            content = new SuggestionContent(summary, recordDraft, candidates, differentials, missing,
                    alerts, plans, MODEL_DISCLAIMER, treatment.items(), treatment.matches(), anatomyFindings);
        }
        if (onStage != null) onStage.accept(new GenerationStage("TREATMENTS", input.clientContextFingerprint().trim(), content));
        String risk = alerts.stream().anyMatch(value -> "CRITICAL".equals(value.level())) ? "CRITICAL"
                : alerts.isEmpty() ? "INFO" : "MEDIUM";
        return new Analysis(content, risk);
    }

    private void requireRecordExpansionInput(GenerateRequest input, ClinicalAssistantSettings runtime) {
        if (!input.recordExpansion()) return;
        if (runtime.mode() != ClinicalAssistantSettings.Mode.MODEL) {
            throw conflict("AI_RECORD_EXPANSION_MODEL_REQUIRED", "主诉扩写病历仅在模型辅助模式下可用");
        }
        if (input.parentSuggestionId() != null) {
            throw badRequest("AI_RECORD_EXPANSION_FOLLOW_UP_UNSUPPORTED", "主诉扩写病历不支持连续追问");
        }
        if (blank(input.draft().chiefComplaint())) {
            throw badRequest("AI_RECORD_EXPANSION_CHIEF_COMPLAINT_REQUIRED", "请先填写主诉后再扩写病历");
        }
    }

    /** Diagnosis/treatment recommendations are model-only, single-shot and need their own preconditions. */
    private void requireScopedRecommendationInput(GenerateRequest input, ClinicalAssistantSettings runtime) {
        if (!input.scopedRecommendation()) return;
        String code = input.diagnosisRecommendation() ? "AI_DIAGNOSIS_RECOMMENDATION" : "AI_TREATMENT_RECOMMENDATION";
        String label = input.diagnosisRecommendation() ? "AI 推荐诊断" : "AI 推荐医嘱";
        if (runtime.mode() != ClinicalAssistantSettings.Mode.MODEL) {
            throw conflict(code + "_MODEL_REQUIRED", label + "仅在模型辅助模式下可用");
        }
        if (input.parentSuggestionId() != null) {
            throw badRequest(code + "_FOLLOW_UP_UNSUPPORTED", label + "不支持连续追问");
        }
        if (input.treatmentRecommendation() && input.draft().diagnoses().isEmpty()) {
            throw badRequest("AI_TREATMENT_RECOMMENDATION_DIAGNOSIS_REQUIRED", "请先确认诊断后再推荐医嘱");
        }
    }

    private static String generationStage(GenerateRequest input) {
        if (input.recordExpansion()) return RECORD_EXPANSION_STAGE;
        if (input.diagnosisRecommendation()) return DIAGNOSIS_RECOMMENDATION_STAGE;
        if (input.treatmentRecommendation()) return TREATMENT_RECOMMENDATION_STAGE;
        return "RECORD_DIAGNOSIS";
    }

    private String promptVersion(GenerateRequest input) {
        if (input.diagnosisRecommendation()) return DIAGNOSIS_RECOMMENDATION_PROMPT_VERSION;
        if (input.treatmentRecommendation()) return TREATMENT_RECOMMENDATION_PROMPT_VERSION;
        return input.recordExpansion() ? RECORD_EXPANSION_PROMPT_VERSION : PROMPT_VERSION;
    }

    /** Diagnoses only: no record draft, orders or plans, whatever the model returned. */
    private Analysis diagnosisRecommendationAnalysis(SuggestionContent raw, List<SafetyAlert> alerts) {
        List<DiagnosisCandidate> candidates = validatedDiagnosisCandidates(raw.diagnosisCandidates(), 3);
        List<DiagnosisCandidate> validated = validatedDiagnosisCandidates(raw.differentialDiagnoses(), 5);
        List<DiagnosisCandidate> differentials = validated;
        if (candidates.isEmpty() && !validated.isEmpty()) {
            // The model may put every direction under differentials; promote one so the doctor always sees a candidate.
            DiagnosisCandidate promoted = validated.stream().filter(value -> "PRIMARY".equals(value.type())).findFirst()
                    .orElseGet(() -> validated.stream().max(java.util.Comparator.comparingDouble(DiagnosisCandidate::confidence)).orElseThrow());
            candidates = List.of(new DiagnosisCandidate(promoted.code(), promoted.display(), "PRIMARY",
                    promoted.confidence(), promoted.rationale()));
            differentials = validated.stream().filter(value -> value != promoted).toList();
        }
        List<String> missing = distinctStrings(raw.missingInformation(), 5, 300);
        String summary = clipped(raw.summary(), 1000);
        if (blank(summary)) summary = "已依据当前病历给出诊断方向与鉴别诊断，请医生核对后确认。";
        SuggestionContent content = new SuggestionContent(summary, emptyRecordDraft(), candidates, differentials, missing,
                alerts, List.of(), MODEL_DISCLAIMER);
        return new Analysis(content, riskLevel(alerts));
    }

    /** Orders only: catalog-matched from the model's search intents; no record draft, diagnoses or plans. */
    private Analysis treatmentRecommendationAnalysis(SuggestionContent raw, GenerateRequest input,
                                                     ServerContext serverContext, ClinicalAssistantSettings runtime,
                                                     ClinicalAiModelGateway.TemporalContext temporalContext,
                                                     List<SafetyAlert> alerts,
                                                     java.util.function.Consumer<GenerationStage> onStage,
                                                     GenerationTiming timing) {
        List<String> missing = distinctStrings(raw.missingInformation(), 5, 300);
        String summary = clipped(raw.summary(), 1000);
        if (blank(summary)) summary = "已依据当前病历和已确认诊断给出医嘱建议，请逐项核对后开立。";
        var intents = raw.treatmentRecommendations().stream().filter(java.util.Objects::nonNull)
                .limit(TREATMENT_RECOMMENDATION_MAX_ITEMS).toList();
        SuggestionContent content = new SuggestionContent(summary, emptyRecordDraft(), List.of(), List.of(), missing,
                alerts, List.of(), MODEL_DISCLAIMER, intents, List.of());
        timing.treatmentIntents = intents.size();
        if (onStage != null) onStage.accept(new GenerationStage("TREATMENTS", input.clientContextFingerprint().trim(), content));
        if (!intents.isEmpty()) {
            var request = new ClinicalAiModelGateway.ModelRequest(PROMPT_VERSION, Strings.trimToNull(input.question()),
                    Strings.trimToNull(input.voiceTranscript()), input.draft(), serverContext.resident(), serverContext.allergies(),
                    List.of(), serverContext.reports(), serverContext.clinicalHistory(), content,
                    input.receptionScene(), input.receptionSceneContext()).withTemporalContext(temporalContext);
            long treatmentStarted = System.nanoTime();
            ClinicalTreatmentRecommendationService.Result treatment;
            try {
                treatment = treatmentService.recommend(intents, request, runtime);
            } finally {
                timing.treatmentMs = elapsedMillis(treatmentStarted);
            }
            List<SafetyAlert> completeAlerts = new ArrayList<>(alerts);
            completeAlerts.addAll(treatment.alerts());
            alerts = distinctAlerts(completeAlerts, 20);
            content = new SuggestionContent(summary, emptyRecordDraft(), List.of(), List.of(), missing, alerts, List.of(),
                    MODEL_DISCLAIMER, treatment.items(), treatment.matches());
        }
        if (onStage != null) onStage.accept(new GenerationStage("TREATMENTS", input.clientContextFingerprint().trim(), content));
        return new Analysis(content, riskLevel(alerts));
    }

    private static String riskLevel(List<SafetyAlert> alerts) {
        return alerts.stream().anyMatch(value -> "CRITICAL".equals(value.level())) ? "CRITICAL"
                : alerts.isEmpty() ? "INFO" : "MEDIUM";
    }

    /** Keeps only the record sections expansion owns; diagnoses, plans and orders stay with the full analysis. */
    private Analysis recordExpansionAnalysis(SuggestionContent raw, GenerateRequest input, List<SafetyAlert> alerts) {
        RecordDraft validated = validatedRecordDraft(raw.recordDraft());
        RecordDraft scoped = new RecordDraft(validated.chiefComplaint(), validated.presentIllness(),
                validated.medicalHistory(), validated.physicalExam(), null, validated.temperature(),
                validated.pulseRate(), validated.respiratoryRate(), validated.systolic(), validated.diastolic(),
                validated.oxygenSaturation(), validated.heightCm(), validated.weightKg(), validated.allergyHistory(),
                null, null, validated.healthEducation(), validated.followUp(),
                labeledRecommendations(validated.annotations()));
        RecordDraft recordDraft = enrichRecordDraftFromInput(scoped, input);
        List<String> missing = distinctStrings(raw.missingInformation() == null ? List.of() : raw.missingInformation(), 8, 300);
        String summary = clipped(raw.summary(), 1000);
        if (blank(summary)) summary = "已按主诉扩写门诊病历草稿；橙色标记为需重点核实的 AI 推荐内容，请核实后保存。";
        SuggestionContent content = new SuggestionContent(summary, recordDraft, List.of(), List.of(), missing,
                alerts, List.of(), MODEL_DISCLAIMER);
        String risk = alerts.stream().anyMatch(value -> "CRITICAL".equals(value.level())) ? "CRITICAL"
                : alerts.isEmpty() ? "INFO" : "MEDIUM";
        return new Analysis(content, risk);
    }

    /** The expansion prompt omits the fixed label to shorten output; the server restores it for AI recommendations. */
    private static List<com.rhn.outpatient.api.RecordAnnotation> labeledRecommendations(
            List<com.rhn.outpatient.api.RecordAnnotation> values) {
        if (values == null) return null;
        return capRecommendationMarks(values).stream().map(value -> value == null || !blank(value.label()) || !"AI".equals(value.source())
                || !("VARIABLE".equals(value.kind()) || "IMPORTANT".equals(value.kind())) ? value
                : new com.rhn.outpatient.api.RecordAnnotation(value.field(), value.text(), value.start(), value.source(),
                value.kind(), value.binding(), RECORD_EXPANSION_RECOMMENDATION_LABEL, value.sourceQuote(),
                value.reason(), value.confirmed())).toList();
    }

    /**
     * Deterministic guard behind the prompt: AI marks (except CONFLICT) are dropped on healthEducation/followUp and capped
     * per field and in total, in order of appearance. Non-AI sources and CONFLICT marks are neither dropped nor counted.
     */
    static List<com.rhn.outpatient.api.RecordAnnotation> capRecommendationMarks(
            List<com.rhn.outpatient.api.RecordAnnotation> values) {
        if (values == null) return null;
        var perField = new java.util.HashMap<String, Integer>();
        int total = 0;
        var result = new ArrayList<com.rhn.outpatient.api.RecordAnnotation>();
        for (var value : values) {
            if (value == null || !"AI".equals(value.source()) || "CONFLICT".equals(value.kind())) {
                result.add(value);
                continue;
            }
            if (value.field() != null && RECORD_EXPANSION_UNMARKED_FIELDS.contains(value.field())) continue;
            if (total >= RECORD_EXPANSION_MAX_AI_MARKS_TOTAL) continue;
            int used = perField.getOrDefault(value.field(), 0);
            if (used >= RECORD_EXPANSION_MAX_AI_MARKS_PER_FIELD) continue;
            perField.put(value.field(), used + 1);
            total++;
            result.add(value);
        }
        return result;
    }

    private static long elapsedMillis(long startedNanos) {
        return (System.nanoTime() - startedNanos) / 1_000_000;
    }

    private static final class GenerationTiming {
        private final AtomicLong firstDeltaMs = new AtomicLong(-1);
        private long contextLoadMs = -1;
        private long planRecallMs = -1;
        private long analysisMs = -1;
        private long primaryModelMs = -1;
        private long treatmentMs = -1;
        private long persistenceMs = -1;
        private int planMatches;
        private int treatmentIntents;
    }

    private SuggestionContent requirePriorSuggestion(Access access, GenerateRequest input,
                                                     ServerContext serverContext, Instant now,
                                                     ClinicalAssistantSettings runtime) {
        if (input.parentSuggestionId() == null) return null;
        if (runtime.mode() != ClinicalAssistantSettings.Mode.MODEL) {
            throw conflict("AI_FOLLOW_UP_MODEL_REQUIRED", "连续追问仅在模型辅助模式下可用");
        }
        if (blank(input.question())) {
            throw conflict("AI_FOLLOW_UP_QUESTION_REQUIRED", "连续追问必须填写问题");
        }
        AiSuggestion parent = suggestions.findById(input.parentSuggestionId())
                .filter(value -> value.tenantId().equals(access.context().tenantId()))
                .orElseThrow(() -> notFound("AI_PARENT_SUGGESTION_NOT_FOUND", "未找到上一轮 AI 建议"));
        requireSuggestionScope(parent, access);
        if (!parent.encounterId().equals(access.encounter().id())) {
            throw conflict("AI_PARENT_SUGGESTION_ENCOUNTER_CHANGED", "上一轮建议不属于当前就诊");
        }
        if (!parent.clientContextFingerprint().equals(input.clientContextFingerprint().trim())
                || !parent.serverContextHash().equals(serverContext.hash())) {
            throw conflict("AI_PARENT_SUGGESTION_CONTEXT_CHANGED", "当前就诊资料已变化，请重新分析后再追问");
        }
        Object parentDraftHash = jsonCodec.readObject(parent.evidenceJson()).get("clinicalDraftHash");
        if (!(parentDraftHash instanceof String value) || !value.equals(clinicalDraftHash(access, input))) {
            throw conflict("AI_PARENT_SUGGESTION_DRAFT_CHANGED", "当前病历草稿已变化，请重新分析后再追问");
        }
        if (!now.isBefore(parent.expiresAt()) || Set.of(AiSuggestionStatus.IGNORED, AiSuggestionStatus.EXPIRED,
                AiSuggestionStatus.FAILED).contains(parent.status())) {
            throw conflict("AI_PARENT_SUGGESTION_UNAVAILABLE", "上一轮建议已失效，请重新分析");
        }
        return readContent(parent);
    }

    private RecordDraft conservativeRecordDraft(Draft draft) {
        String presentIllness = null;
        if (blank(draft.presentIllness()) && !blank(draft.chiefComplaint())) {
            presentIllness = "患者因“" + draft.chiefComplaint().trim()
                    + "”就诊。";
        }
        String physicalExam = null;
        if (blank(draft.physicalExam())) {
            List<String> vitalFacts = new ArrayList<>();
            if (draft.systolic() != null && draft.diastolic() != null) {
                vitalFacts.add("血压 " + draft.systolic() + "/" + draft.diastolic() + " mmHg");
            }
            if (draft.temperature() != null) vitalFacts.add("体温 " + draft.temperature() + "℃");
            if (draft.pulseRate() != null) vitalFacts.add("脉搏 " + draft.pulseRate() + " 次/分");
            if (draft.respiratoryRate() != null) vitalFacts.add("呼吸 " + draft.respiratoryRate() + " 次/分");
            if (draft.oxygenSaturation() != null) vitalFacts.add("SpO₂ " + draft.oxygenSaturation() + "%");
            if (draft.heightCm() != null) vitalFacts.add("身高 " + draft.heightCm() + " cm");
            if (draft.weightKg() != null) vitalFacts.add("体重 " + draft.weightKg() + " kg");
            if (!vitalFacts.isEmpty()) {
                physicalExam = String.join("，", vitalFacts) + "。";
            }
        }
        return new RecordDraft(null, presentIllness, null, physicalExam, null);
    }

    private List<String> missingInformation(Draft draft) {
        List<String> result = new ArrayList<>();
        if (blank(draft.chiefComplaint())) result.add("补充主诉（主要症状、部位和持续时间）");
        if (blank(draft.presentIllness())) result.add("补充现病史（起病、演变、伴随症状和已采取措施）");
        if (blank(draft.medicalHistory())) result.add("补充既往史及长期用药情况");
        if (blank(draft.physicalExam())) result.add("补充与本次就诊相关的查体所见");
        if (blank(draft.treatmentPlan())) result.add("补充诊疗计划和随访安排");
        if (draft.systolic() == null || draft.diastolic() == null) result.add("补录血压");
        if (draft.diagnoses().isEmpty()) result.add("补充至少一条由医生确认的诊断");
        return result;
    }

    private List<SafetyAlert> safetyAlerts(Draft draft, List<AllergyDirectory.AllergySnapshot> allergies) {
        List<SafetyAlert> result = new ArrayList<>();
        if (draft.systolic() != null && draft.diastolic() != null) {
            if (draft.systolic() >= 180 || draft.diastolic() >= 110) {
                result.add(new SafetyAlert("CRITICAL", "血压达到危急值核对范围",
                        "当前记录为 " + draft.systolic() + "/" + draft.diastolic() + " mmHg，请立即复测并按临床流程评估。"));
            } else if (draft.systolic() >= 140 || draft.diastolic() >= 90
                    || draft.systolic() <= 90 || draft.diastolic() <= 60) {
                result.add(new SafetyAlert("WARNING", "血压需要复核",
                        "当前记录为 " + draft.systolic() + "/" + draft.diastolic() + " mmHg，请结合症状复测。"));
            }
        }
        if (draft.oxygenSaturation() != null && draft.oxygenSaturation() <= 94) {
            String level = draft.oxygenSaturation() <= 92 ? "CRITICAL" : "WARNING";
            result.add(new SafetyAlert(level, "血氧饱和度偏低",
                    "当前记录为 " + draft.oxygenSaturation() + "% ，请核对测量质量并及时评估。"));
        }
        if (draft.temperature() != null && draft.temperature().compareTo(FEVER_TEMPERATURE) >= 0) {
            String level = draft.temperature().compareTo(HIGH_FEVER_TEMPERATURE) >= 0 ? "CRITICAL" : "WARNING";
            result.add(new SafetyAlert(level, "体温升高", "当前记录为 " + draft.temperature() + "℃，请结合病情评估。"));
        }
        if (!allergies.isEmpty()) {
            boolean severe = allergies.stream().anyMatch(value -> "HIGH".equalsIgnoreCase(value.criticalityCode())
                    || "SEVERE".equalsIgnoreCase(value.reactionSeverity()));
            String names = allergies.stream().map(AllergyDirectory.AllergySnapshot::substanceDisplay)
                    .filter(value -> value != null && !value.isBlank()).distinct().limit(5)
                    .reduce((left, right) -> left + "、" + right).orElse("已登记过敏原");
            result.add(new SafetyAlert(severe ? "CRITICAL" : "WARNING", "已登记活动性过敏信息",
                    "开立任何相关医嘱前请核对：" + names + "。"));
        }
        return result;
    }

    private List<DiagnosisCandidate> diagnosisCandidates(Long tenantId, Draft draft, List<SafetyAlert> alerts) {
        List<DiagnosisCandidate> result = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (DiagnosisInput input : draft.diagnoses()) {
            var identity = draftDiagnosisIdentity(tenantId, input);
            if (!identity.complete() || !ICD10_SYSTEM.equals(identity.codeSystem())
                    || !"WESTERN_MEDICINE".equals(identity.diagnosisDomain())) {
                alerts.add(new SafetyAlert("WARNING", "诊断未进入自动候选",
                        input.display() + " 的诊断体系未明确或不在当前 ICD-10 候选校验范围内；原草稿诊断保留，请人工核对。"));
                continue;
            }
            String code = identity.code();
            if (!seen.add(code) || result.size() >= 3) continue;
            terminologyDirectory.findConcept(tenantId, ICD10_SYSTEM, code, BusinessTime.today()).ifPresentOrElse(concept ->
                result.add(new DiagnosisCandidate(concept.code(), concept.display(), input.type(), 1.0,
                        "当前草稿诊断编码已通过院内 ICD-10 术语目录校验；仍须由医生确认。")), () ->
                alerts.add(new SafetyAlert("WARNING", "诊断编码未通过术语目录校验",
                        code + " 未进入候选，请核对编码后重新分析。")));
        }
        return result;
    }

    private List<RecommendedPlan> recommendedPlans(List<ClinicalPlanRetrievalService.Match> matches) {
        return matches.stream().filter(value -> value.clinicalScore() > 0)
                .limit(3)
                .map(value -> new RecommendedPlan(value.plan().id(), value.plan().name(), value.plan().description(),
                        value.evidence().stream().anyMatch(item -> item.startsWith("DIAGNOSIS_CODE:"))
                                ? "与当前草稿的完整诊断标识匹配；带入前需由医生核对方案适用性。"
                                : "与本次病历关键词匹配（" + String.join("、", value.evidence())
                                  + "）；带入前需由医生完整核对。"))
                .toList();
    }

    private List<DiagnosisCandidate> validatedDiagnosisCandidates(List<DiagnosisCandidate> values, int limit) {
        if (values == null) return List.of();
        List<DiagnosisCandidate> result = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        Long tenantId = contextProvider.requireCurrent().tenantId();
        for (DiagnosisCandidate value : values) {
            if (value == null || result.size() >= limit) continue;
            String source = blank(value.code()) ? value.display() : value.code();
            var resolution = diagnosisNormalizer.normalize(tenantId, ICD10_SYSTEM, "WESTERN_MEDICINE",
                    source, BusinessTime.today());
            if (!resolution.matched() && !blank(value.code()) && !blank(value.display())) {
                // 模型给出的编码不可核对时，按标准名或别名精确匹配，避免可核对名称被一并丢弃。
                resolution = diagnosisNormalizer.normalize(tenantId, ICD10_SYSTEM, "WESTERN_MEDICINE",
                        value.display(), BusinessTime.today());
            }
            if (resolution.matched()) {
                var mapped = resolution.concept();
                if (!seen.add(mapped.code())) continue;
                String type = "PRIMARY".equals(value.type()) ? "PRIMARY" : "SECONDARY";
                result.add(new DiagnosisCandidate(mapped.code(), mapped.display(), type,
                        Double.isFinite(value.confidence()) ? Math.max(0, Math.min(value.confidence(), 1)) : 0,
                        clipped(value.rationale(), 500)));
            }
        }
        return List.copyOf(result);
    }

    private List<RecommendedPlan> validatedPlans(List<RecommendedPlan> values,
                                                  List<OutpatientPlanTemplateDirectory.PlanTemplateSnapshot> available) {
        if (values == null) return List.of();
        Map<Long, OutpatientPlanTemplateDirectory.PlanTemplateSnapshot> plansById = new LinkedHashMap<>();
        available.forEach(value -> plansById.put(value.id(), value));
        List<RecommendedPlan> result = new ArrayList<>();
        Set<Long> seen = new LinkedHashSet<>();
        for (RecommendedPlan value : values) {
            if (value == null || value.templateId() == null || !seen.add(value.templateId()) || result.size() >= 3) continue;
            var plan = plansById.get(value.templateId());
            if (plan == null) continue;
            result.add(new RecommendedPlan(plan.id(), plan.name(), plan.description(), clipped(value.rationale(), 500)));
        }
        return List.copyOf(result);
    }

    private static final Set<String> VALID_BODY_PART_IDS = Set.of(
            "brain", "throat", "thyroid", "lungs", "heart", "liver", "gallbladder",
            "stomach", "spleen", "pancreas", "kidneys", "intestines", "uterus", "bladder",
            "head", "face", "neck", "chest", "abdomen", "pelvis",
            "upper_back", "lower_back", "gluteal", "upper_limbs", "lower_limbs");
    private static final java.util.regex.Pattern FDI_TOOTH_ID =
            java.util.regex.Pattern.compile("^([1-4][1-8]|[5-8][1-5])$");

    private List<AnatomyFinding> validatedAnatomyFindings(List<AnatomyFinding> values, GenerateRequest input,
                                                          List<DiagnosticReportResponse> reports) {
        if (values == null || values.isEmpty()) return List.of();
        var sources = new AnatomyFindingEvidence(input, reports);
        Map<AnatomyFindingEvidence.Site, AnatomyFinding> dedup = new LinkedHashMap<>();
        for (AnatomyFinding value : values) {
            if (value == null) continue;
            String rawTargetId = safe(value.targetId());
            if (rawTargetId.isEmpty()) continue;
            String rawType = safe(value.targetType()).toUpperCase(Locale.ROOT);
            String targetType;
            String targetId;
            if ("DENTAL".equals(rawType)) {
                String tooth = rawTargetId.startsWith("#") ? rawTargetId.substring(1).trim() : rawTargetId;
                if (!FDI_TOOTH_ID.matcher(tooth).matches()) continue;
                targetType = "DENTAL";
                targetId = tooth;
            } else if ("BODY".equals(rawType)) {
                String part = rawTargetId.toLowerCase(Locale.ROOT);
                if (!VALID_BODY_PART_IDS.contains(part)) continue;
                targetType = "BODY";
                targetId = part;
            } else if (rawType.isEmpty()) {
                String tooth = rawTargetId.startsWith("#") ? rawTargetId.substring(1).trim() : rawTargetId;
                String part = rawTargetId.toLowerCase(Locale.ROOT);
                if (FDI_TOOTH_ID.matcher(tooth).matches()) {
                    targetType = "DENTAL";
                    targetId = tooth;
                } else if (VALID_BODY_PART_IDS.contains(part)) {
                    targetType = "BODY";
                    targetId = part;
                } else {
                    continue;
                }
            } else {
                continue;
            }
            String polarity = safe(value.polarity()).toUpperCase(Locale.ROOT);
            if (!"POSITIVE".equals(polarity) && !"NEGATIVE".equals(polarity)) continue;
            String rawSeverity = safe(value.severity()).toUpperCase(Locale.ROOT);
            String severity = "NEGATIVE".equals(polarity)
                    ? "INFO"
                    : "PRIMARY".equals(rawSeverity) ? "PRIMARY" : "SECONDARY";
            String label = clipped(value.label(), 40);
            if (blank(label)) continue;
            String detail = clipped(value.detail(), 120);
            AnatomyFinding clean = new AnatomyFinding(targetType, targetId, polarity, severity, label, detail);
            if ("BODY".equals(targetType)) clean = sources.enrich(clean, value);
            var key = AnatomyFindingEvidence.site(clean);
            AnatomyFinding existing = dedup.get(key);
            if (existing == null || anatomyFindingRank(clean) > anatomyFindingRank(existing)) {
                if (existing == null && dedup.size() >= 8) continue;
                dedup.put(key, clean);
            }
        }
        // Preserve the old priority rule for a coarse negative without evidence, but never discard
        // another positive location or a separately documented negative exam of the same organ.
        var positiveTargets = new LinkedHashSet<String>();
        for (AnatomyFinding finding : dedup.values()) {
            if ("POSITIVE".equals(finding.polarity())) positiveTargets.add(finding.targetId());
        }
        return dedup.values().stream().filter(finding -> !("NEGATIVE".equals(finding.polarity())
                && finding.evidence() == null && finding.laterality() == null && finding.subSite() == null
                && positiveTargets.contains(finding.targetId()))).toList();
    }

    private static int anatomyFindingRank(AnatomyFinding finding) {
        if ("NEGATIVE".equals(finding.polarity())) return 1;
        return "PRIMARY".equals(finding.severity()) ? 3 : 2;
    }

    private List<SafetyAlert> validatedAlerts(List<SafetyAlert> values) {
        if (values == null) return List.of();
        return values.stream().filter(java.util.Objects::nonNull)
                .filter(value -> !blank(value.title()) && !blank(value.detail()))
                .limit(8)
                .map(value -> new SafetyAlert(Set.of("INFO", "WARNING", "CRITICAL").contains(value.level())
                                ? value.level() : "WARNING",
                        clipped(value.title(), 200), clipped(value.detail(), 1000)))
                .toList();
    }

    private List<SafetyAlert> validatedBirthDateAlerts(List<SafetyAlert> values,
                                                        ResidentDirectory.ResidentSnapshot resident,
                                                        LocalDate currentDate) {
        List<SafetyAlert> alerts = validatedAlerts(values);
        if (resident.birthDate() == null || resident.birthDate().isAfter(currentDate)) return alerts;
        return alerts.stream().filter(value -> {
            String text = (safe(value.title()) + safe(value.detail())).toLowerCase(Locale.ROOT);
            boolean birthDateConflict = text.contains("出生日期") || text.contains("出生年月") || text.contains("出生时间");
            return !(birthDateConflict && (text.contains("早于") || text.contains("晚于") || text.contains("未来")
                    || text.contains("矛盾") || text.contains("不符") || text.contains("错误")));
        }).toList();
    }

    private List<SafetyAlert> distinctAlerts(List<SafetyAlert> values, int limit) {
        Map<String, SafetyAlert> result = new LinkedHashMap<>();
        for (SafetyAlert value : values) {
            result.putIfAbsent(normalized(value.title()) + "|" + normalized(value.detail()), value);
            if (result.size() >= limit) break;
        }
        return List.copyOf(result.values());
    }

    /** Scoped recommendations carry no record text; clients still read recordDraft as a required object. */
    private static RecordDraft emptyRecordDraft() {
        return new RecordDraft(null, null, null, null, null);
    }

    private RecordDraft validatedRecordDraft(RecordDraft value) {
        if (value == null) return new RecordDraft(null, null, null, null, null);
        return new RecordDraft(clipped(value.chiefComplaint(), 1000), clipped(value.presentIllness(), 4000),
                clipped(value.medicalHistory(), 4000), clipped(value.physicalExam(), 4000),
                null,
                validatedVital(value.temperature(), 20, 45, false),
                validatedVital(value.pulseRate(), 0, 300, true),
                validatedVital(value.respiratoryRate(), 0, 100, true),
                validatedVital(value.systolic(), 20, 300, true),
                validatedVital(value.diastolic(), 10, 200, true),
                validatedVital(value.oxygenSaturation(), 0, 100, true),
                validatedVital(value.heightCm(), 20, 250, false),
                validatedVital(value.weightKg(), 0.1, 500, false), clipped(value.allergyHistory(), 4000), clipped(value.medicationHistory(), 4000), clipped(value.auxiliaryExaminations(), 4000), clipped(value.healthEducation(), 4000), clipped(value.followUp(), 4000), value.annotations());
    }

    private RecordDraft enrichRecordDraftFromInput(RecordDraft value, GenerateRequest input) {
        RecordDraft draft = value == null ? new RecordDraft(null, null, null, null, null) : value;
        String source = (safe(input.question()) + " " + safe(input.voiceTranscript())).trim();
        java.math.BigDecimal extractedTemperature = extractCurrentTemperature(source);
        java.math.BigDecimal extractedWeight = extractWeight(source);
        java.math.BigDecimal temperature = input.draft().temperature() != null ? input.draft().temperature()
                : extractedTemperature != null ? extractedTemperature
                : containsHighestTemperature(source) ? null : draft.temperature();
        java.math.BigDecimal weight = input.draft().weightKg() != null ? input.draft().weightKg()
                : extractedWeight != null ? extractedWeight : draft.weightKg();
        java.math.BigDecimal pulse = input.draft().pulseRate() == null ? draft.pulseRate()
                : java.math.BigDecimal.valueOf(input.draft().pulseRate());
        java.math.BigDecimal respiratoryRate = input.draft().respiratoryRate() == null ? draft.respiratoryRate()
                : java.math.BigDecimal.valueOf(input.draft().respiratoryRate());
        java.math.BigDecimal systolic = input.draft().systolic() == null ? draft.systolic()
                : java.math.BigDecimal.valueOf(input.draft().systolic());
        java.math.BigDecimal diastolic = input.draft().diastolic() == null ? draft.diastolic()
                : java.math.BigDecimal.valueOf(input.draft().diastolic());
        java.math.BigDecimal oxygenSaturation = input.draft().oxygenSaturation() == null ? draft.oxygenSaturation()
                : java.math.BigDecimal.valueOf(input.draft().oxygenSaturation());
        java.math.BigDecimal height = input.draft().heightCm() == null ? draft.heightCm() : input.draft().heightCm();
        return new RecordDraft(draft.chiefComplaint(), draft.presentIllness(), draft.medicalHistory(), draft.physicalExam(),
                draft.treatmentPlan(), temperature, pulse, respiratoryRate, systolic, diastolic, oxygenSaturation,
                height, weight, draft.allergyHistory(), draft.medicationHistory(), draft.auxiliaryExaminations(), draft.healthEducation(), draft.followUp(), groundedAnnotations(draft, input));
    }

    private List<com.rhn.outpatient.api.RecordAnnotation> groundedAnnotations(RecordDraft draft, GenerateRequest input) {
        var fields = new LinkedHashMap<String, String>();
        fields.put("chiefComplaint", draft.chiefComplaint()); fields.put("presentIllness", draft.presentIllness());
        fields.put("medicalHistory", draft.medicalHistory()); fields.put("physicalExam", draft.physicalExam());
        fields.put("allergyHistory", draft.allergyHistory()); fields.put("medicationHistory", draft.medicationHistory());
        fields.put("auxiliaryExaminations", draft.auxiliaryExaminations()); fields.put("healthEducation", draft.healthEducation());
        fields.put("followUp", draft.followUp());
        var result = new ArrayList<com.rhn.outpatient.api.RecordAnnotation>();
        fields.forEach((field, text) -> {
            if (text != null && !text.isBlank()) result.add(new com.rhn.outpatient.api.RecordAnnotation(
                    field, text, 0, "AI", "PRESET", null, null, null, null, false));
        });
        String voice = safe(input.question()) + "\n" + safe(input.voiceTranscript());
        var source = input.draft().evidence();
        String context = String.join("\n", safe(source.chiefComplaint()), safe(source.presentIllness()),
                safe(source.medicalHistory()), safe(source.physicalExam()), safe(source.allergyHistory()),
                safe(source.medicationHistory()), safe(source.auxiliaryExaminations()));
        for (var item : com.rhn.outpatient.api.RecordAnnotation.anchored(draft.annotations(), fields, false)) {
            if ("DOCTOR".equals(item.source()) || "TEMPLATE".equals(item.source())) continue;
            if ("VOICE".equals(item.source()) && (blank(item.sourceQuote()) || !voice.contains(item.sourceQuote()))) continue;
            if ("CONTEXT".equals(item.source()) && (blank(item.sourceQuote()) || !context.contains(item.sourceQuote()))) continue;
            result.add(item);
        }
        return List.copyOf(result);
    }

    private java.math.BigDecimal extractCurrentTemperature(String source) {
        var matcher = java.util.regex.Pattern.compile(
                "(?:今天|今日|本日|当前|目前)\\s*(?:测量|测得|测了|量得)?\\s*(?:的)?\\s*体温\\s*(?:为|是)?\\s*[:：]?\\s*(\\d+(?:\\.\\d+)?)\\s*(?:℃|度|°C|摄氏度)?",
                java.util.regex.Pattern.CASE_INSENSITIVE).matcher(source);
        while (matcher.find()) {
            String before = source.substring(Math.max(0, matcher.start() - 4), matcher.start());
            if (before.contains("最高") || before.contains("最高体温")) continue;
            java.math.BigDecimal value = new java.math.BigDecimal(matcher.group(1));
            if (value.compareTo(java.math.BigDecimal.valueOf(20)) >= 0 && value.compareTo(java.math.BigDecimal.valueOf(45)) <= 0) return value;
        }
        var explicit = java.util.regex.Pattern.compile("(?:今天|今日|当前|目前)(?:(?!最高).){0,8}体温\\s*(?:为|是)?\\s*[:：]?\\s*(\\d+(?:\\.\\d+)?)",
                java.util.regex.Pattern.CASE_INSENSITIVE).matcher(source);
        if (!explicit.find()) return null;
        java.math.BigDecimal value = new java.math.BigDecimal(explicit.group(1));
        return value.compareTo(java.math.BigDecimal.valueOf(20)) >= 0 && value.compareTo(java.math.BigDecimal.valueOf(45)) <= 0 ? value : null;
    }

    private java.math.BigDecimal extractWeight(String source) {
        var matcher = java.util.regex.Pattern.compile("(?:孩子|小孩|患儿|儿童|患者|宝宝)?\\s*的?\\s*体重\\s*(?:为|是|约|约为)?\\s*[:：]?\\s*(\\d+(?:\\.\\d+)?)\\s*(?:kg|千克|公斤)",
                java.util.regex.Pattern.CASE_INSENSITIVE).matcher(source);
        if (!matcher.find()) return null;
        java.math.BigDecimal value = new java.math.BigDecimal(matcher.group(1));
        return value.compareTo(java.math.BigDecimal.valueOf(0.1)) >= 0 && value.compareTo(java.math.BigDecimal.valueOf(500)) <= 0 ? value : null;
    }

    private boolean containsHighestTemperature(String source) {
        return source.contains("最高体温") || source.contains("体温最高") || source.contains("最高温度");
    }

    private java.math.BigDecimal validatedVital(java.math.BigDecimal value, double minimum, double maximum, boolean integer) {
        if (value == null || value.compareTo(java.math.BigDecimal.valueOf(minimum)) < 0
                || value.compareTo(java.math.BigDecimal.valueOf(maximum)) > 0
                || integer && value.stripTrailingZeros().scale() > 0) return null;
        return value;
    }

    private List<String> merge(List<String> left, List<String> right) {
        List<String> result = new ArrayList<>(left);
        if (right != null) result.addAll(right);
        return result;
    }

    private List<String> distinctStrings(List<String> values, int limit, int maxLength) {
        Set<String> result = new LinkedHashSet<>();
        for (String value : values) {
            String clean = clipped(value, maxLength);
            if (!blank(clean)) result.add(clean);
            if (result.size() >= limit) break;
        }
        return List.copyOf(result);
    }

    private String planSearchText(GenerateRequest input) {
        var evidence = input.draft().evidence();
        return String.join(" ", safe(input.question()), safe(input.voiceTranscript()), safe(evidence.chiefComplaint()),
                safe(evidence.presentIllness()), safe(evidence.medicalHistory()),
                evidence.diagnoses().stream().map(DiagnosisInput::display).collect(java.util.stream.Collectors.joining(" "))).trim();
    }

    private List<ClinicalPlanRetrievalService.Match> retrievePlans(GenerateRequest input,
            List<OutpatientPlanTemplateDirectory.PlanTemplateSnapshot> visiblePlans) {
        return retrievePlans(input, visiblePlans, List.of());
    }

    private List<ClinicalPlanRetrievalService.Match> retrievePlans(GenerateRequest input,
            List<OutpatientPlanTemplateDirectory.PlanTemplateSnapshot> visiblePlans, List<String> expansion) {
        String text = planSearchText(input) + " " + String.join(" ", expansion);
        List<ClinicalPlanRetrievalService.DiagnosisIdentity> diagnoses = input.draft().diagnoses().stream()
                .map(value -> draftDiagnosisIdentity(contextProvider.requireCurrent().tenantId(), value)).toList();
        return planRetrieval.retrieve(visiblePlans,
                new ClinicalPlanRetrievalService.Query(text, diagnoses, null),
                ClinicalPlanRetrievalService.MODEL_CANDIDATE_LIMIT);
    }

    private ClinicalPlanRetrievalService.DiagnosisIdentity draftDiagnosisIdentity(Long tenantId, DiagnosisInput input) {
        if (input.conceptId() == null) {
            return new ClinicalPlanRetrievalService.DiagnosisIdentity(input.codeSystem(), input.diagnosisDomain(), input.code());
        }
        var concept = terminologyDirectory.requireDisease(tenantId, input.conceptId(), BusinessTime.today());
        if (!concept.code().equalsIgnoreCase(input.code().trim())
                || !blank(input.codeSystem()) && !concept.systemCode().equals(input.codeSystem().trim())
                || input.diagnosisDomain() != null && !input.diagnosisDomain().equals(concept.diagnosisDomain())) {
            throw badRequest("AI_DIAGNOSIS_IDENTITY_MISMATCH", "草稿诊断编码或体系与所选目录概念不一致，请重新核对");
        }
        return new ClinicalPlanRetrievalService.DiagnosisIdentity(concept.systemCode(), concept.diagnosisDomain(), concept.code());
    }

    private Access requireAccess(Long encounterId, boolean requireActive) {
        ExecutionContext context = requireDoctorContext();
        EncounterDirectory.EncounterSnapshot encounter = encounterDirectory.requireAccessible(encounterId);
        if (!context.tenantId().equals(encounter.tenantId())
                || !context.organizationId().equals(encounter.organizationId())
                || !context.departmentId().equals(encounter.departmentId())) {
            throw forbidden("AI_ENCOUNTER_CONTEXT_FORBIDDEN", "AI 建议只能用于当前机构和科室的就诊");
        }
        if (encounter.clinicianId() == null || !encounter.clinicianId().equals(context.actor())) {
            throw forbidden("AI_ENCOUNTER_DOCTOR_FORBIDDEN", "只有当前接诊医生可以使用该就诊的 AI 建议");
        }
        if (requireActive && !"IN_PROGRESS".equals(encounter.status())) {
            throw conflict("AI_ENCOUNTER_NOT_ACTIVE", "只有接诊中的就诊可以生成 AI 建议");
        }
        return new Access(context, encounter);
    }

    private ExecutionContext requireDoctorContext() {
        ExecutionContext context = contextProvider.requireCurrent();
        if (context.tenantId() == null || context.subjectId() == null || context.practitionerId() == null
                || context.organizationId() == null || context.departmentId() == null) {
            throw forbidden("AI_DOCTOR_WORK_CONTEXT_REQUIRED", "请先选择包含机构、科室和执业人员的工作上下文");
        }
        return context;
    }

    private void requireSuggestionScope(AiSuggestion value, Access access) {
        if (!value.tenantId().equals(access.context().tenantId())
                || !value.organizationId().equals(access.context().organizationId())
                || !value.departmentId().equals(access.context().departmentId())
                || !value.requestedPractitionerId().equals(access.context().practitionerId())
                || !value.residentId().equals(access.encounter().residentId())) {
            throw forbidden("AI_SUGGESTION_SCOPE_FORBIDDEN", "当前工作上下文不能访问该 AI 建议");
        }
    }

    private void requireAvailable(ClinicalAssistantSettings runtime, ExecutionContext context) {
        if (!runtime.availableFor(context)) {
            throw new BusinessException("AI_CLINICAL_ASSISTANT_UNAVAILABLE", runtime.messageFor(context),
                    HttpStatus.SERVICE_UNAVAILABLE);
        }
    }

    private String contextHash(Access access, GenerateRequest input) {
        Map<String, Object> canonical = new LinkedHashMap<>();
        canonical.put("tenantId", access.context().tenantId());
        canonical.put("encounterId", access.encounter().id());
        canonical.put("residentId", access.encounter().residentId());
        canonical.put("organizationId", access.encounter().organizationId());
        canonical.put("departmentId", access.encounter().departmentId());
        canonical.put("clientContextFingerprint", input.clientContextFingerprint().trim());
        canonical.put("question", Strings.trimToNull(input.question()));
        canonical.put("voiceTranscript", Strings.trimToNull(input.voiceTranscript()));
        canonical.put("parentSuggestionId", input.parentSuggestionId());
        canonical.put("receptionScene", input.receptionScene());
        canonical.put("receptionSceneContext", input.receptionSceneContext());
        if (input.recordExpansion() || input.scopedRecommendation()) canonical.put("intent", input.intent());
        canonical.put("draft", input.draft());
        return sha256(canonical);
    }

    private String clinicalDraftHash(Access access, GenerateRequest input) {
        Map<String, Object> canonical = new LinkedHashMap<>();
        canonical.put("tenantId", access.context().tenantId());
        canonical.put("encounterId", access.encounter().id());
        canonical.put("residentId", access.encounter().residentId());
        canonical.put("organizationId", access.encounter().organizationId());
        canonical.put("departmentId", access.encounter().departmentId());
        canonical.put("draft", input.draft());
        canonical.put("voiceTranscript", Strings.trimToNull(input.voiceTranscript()));
        return sha256(canonical);
    }

    private List<String> presentInputFields(GenerateRequest input) {
        List<String> fields = new ArrayList<>();
        if (!blank(input.question())) fields.add("question");
        if (!blank(input.voiceTranscript())) fields.add("voiceTranscript");
        Draft draft = input.draft();
        if (!blank(draft.chiefComplaint())) fields.add("draft.chiefComplaint");
        if (!blank(draft.presentIllness())) fields.add("draft.presentIllness");
        if (!blank(draft.medicalHistory())) fields.add("draft.medicalHistory");
        if (!blank(draft.physicalExam())) fields.add("draft.physicalExam");
        if (!blank(draft.treatmentPlan())) fields.add("draft.treatmentPlan");
        if (draft.systolic() != null) fields.add("draft.systolic");
        if (draft.diastolic() != null) fields.add("draft.diastolic");
        if (draft.temperature() != null) fields.add("draft.temperature");
        if (draft.pulseRate() != null) fields.add("draft.pulseRate");
        if (draft.respiratoryRate() != null) fields.add("draft.respiratoryRate");
        if (draft.oxygenSaturation() != null) fields.add("draft.oxygenSaturation");
        if (draft.heightCm() != null) fields.add("draft.heightCm");
        if (draft.weightKg() != null) fields.add("draft.weightKg");
        if (!draft.diagnoses().isEmpty()) fields.add("draft.diagnoses");
        return List.copyOf(fields);
    }

    private String sha256(Object canonical) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256")
                    .digest(jsonCodec.write(canonical).getBytes(StandardCharsets.UTF_8));
            return "sha256:" + HexFormat.of().formatHex(bytes);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }

    private Suggestion view(AiSuggestion value, SuggestionContent content, Instant now) {
        String status = !now.isBefore(value.expiresAt())
                && !Set.of(AiSuggestionStatus.ADOPTED, AiSuggestionStatus.IGNORED,
                        AiSuggestionStatus.FAILED).contains(value.status())
                ? "EXPIRED" : value.status().name();
        Object parent = jsonCodec.readObject(value.evidenceJson()).get("parentSuggestionId");
        Long parentSuggestionId = parent instanceof Number number ? number.longValue()
                : parent instanceof String text && text.matches("[0-9]+") ? Long.valueOf(text) : null;
        return new Suggestion(value.id(), parentSuggestionId, status, value.contextHash(), value.clientContextFingerprint(),
                value.providerCode(), value.modelCode(), value.promptVersion(), value.generatedAt(), value.expiresAt(), content.summary(),
                content.recordDraft(), content.diagnosisCandidates(), content.differentialDiagnoses(),
                content.missingInformation(), content.safetyAlerts(), content.recommendedPlans(), content.disclaimer(),
                content.treatmentRecommendations(), content.treatmentMatches(), content.anatomyFindings());
    }

    private SuggestionContent readContent(AiSuggestion value) {
        return jsonCodec.read(value.contentJson(), SuggestionContent.class);
    }

    private static String normalized(String value) { return safe(value).toLowerCase(Locale.ROOT); }
    private static String safe(String value) { return value == null ? "" : value.trim(); }
    private static String clipped(String value, int maxLength) {
        String clean = Strings.trimToNull(value);
        return clean == null || clean.length() <= maxLength ? clean : clean.substring(0, maxLength);
    }
    private static boolean blank(String value) { return value == null || value.isBlank(); }

    private record Access(ExecutionContext context, EncounterDirectory.EncounterSnapshot encounter) {}
    private record Analysis(SuggestionContent content, String riskLevel) {}
    public enum EventRecordingOutcome {
        RECORDED, ADOPTION_REJECTED_EXPIRED
    }
}
