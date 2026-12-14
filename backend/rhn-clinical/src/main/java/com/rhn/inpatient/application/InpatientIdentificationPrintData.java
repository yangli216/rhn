package com.rhn.inpatient.application;

import com.rhn.healthcore.api.AllergyDirectory;
import com.rhn.inpatient.api.InpatientViews.EpisodeView;
import com.rhn.platform.dictionary.api.DictionaryDirectory;
import com.rhn.platform.dictionary.api.SystemEnumDirectory;
import com.rhn.platform.printing.api.PrintDataProvider;
import com.rhn.platform.printing.api.PrintDataRequest;
import com.rhn.platform.printing.api.PrintDataSnapshot;
import com.rhn.platform.printing.api.PrintSourceAccess;
import com.rhn.platform.printing.api.PrintSourceRef;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.json.JsonCodec;
import com.rhn.shared.time.BusinessTime;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Period;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.forbidden;

@Component
public class InpatientIdentificationPrintData implements PrintDataProvider, PrintSourceAccess {
    public static final String SOURCE = "InpatientIdentification";
    public static final String WRISTBAND = "IP.IDENTIFICATION.WRISTBAND.PRINT";
    public static final String BEDSIDE_CARD = "IP.IDENTIFICATION.BEDSIDE_CARD.PRINT";
    private static final Set<String> CURRENT_STATUSES = Set.of("ADMITTED", "ON_LEAVE", "DISCHARGE_PENDING");
    private final InpatientApplicationService admissions;
    private final AllergyDirectory allergies;
    private final DictionaryDirectory dictionaries;
    private final SystemEnumDirectory enums;
    private final ExecutionContextProvider contexts;
    private final JsonCodec json;

    public InpatientIdentificationPrintData(InpatientApplicationService admissions, AllergyDirectory allergies,
                                            DictionaryDirectory dictionaries, SystemEnumDirectory enums,
                                            ExecutionContextProvider contexts, JsonCodec json) {
        this.admissions = admissions;
        this.allergies = allergies;
        this.dictionaries = dictionaries;
        this.enums = enums;
        this.contexts = contexts;
        this.json = json;
    }

    @Override
    public String providerCode() { return "INPATIENT_IDENTIFICATION"; }

    @Override
    public boolean supports(String sourceType) { return SOURCE.equals(sourceType); }

    @Transactional(readOnly = true)
    public IdentificationPreview preview(Long episodeId, String taskCode) {
        title(taskCode);
        EpisodeView episode = requireCurrent(episodeId);
        ExecutionContext context = contexts.requireCurrent();
        var activeAllergies = allergies.activeForResident(episode.residentId());
        boolean drugAllergy = activeAllergies.stream().anyMatch(AllergyDirectory.AllergySnapshot::isDrugAllergy);
        boolean negative = activeAllergies.stream().anyMatch(value ->
                "NO_KNOWN_ALLERGY".equals(value.assertionType()) || "NO_KNOWN_DRUG_ALLERGY".equals(value.assertionType()));
        String allergy = drugAllergy ? "药物过敏" : negative ? "无已知药物过敏" : "药物过敏史未记录";
        var today = BusinessTime.today();
        String age = episode.birthDate() == null || episode.birthDate().isAfter(today)
                ? "未知" : Period.between(episode.birthDate(), today).getYears() + "岁";
        String gender = dictionaries.resolveItemTexts(context.tenantId(), "RESIDENT_GENDER")
                .getOrDefault(Objects.toString(episode.gender(), ""), "未知");
        String nursing = enums.findSystemEnum("VIS_INPATIENT_NURSING_LEVEL").stream()
                .flatMap(definition -> definition.items().stream())
                .filter(item -> item.code().equals(episode.nursingLevelCode()))
                .findFirst().map(item -> item.name()).orElse("未登记");
        var fields = new IdentificationFields(episode.residentName(), gender, age, episode.episodeNo(), allergy, nursing);
        String token = InpatientPrintVersion.digest(json.write(fields), taskCode, episode.id(), episode.encounterId(),
                episode.revision(), episode.departmentId(), episode.wardId(), episode.bedId());
        return new IdentificationPreview(token, fields);
    }

    @Override
    @Transactional(readOnly = true)
    public PrintDataSnapshot load(PrintDataRequest request) {
        PrintSourceRef source = request.source();
        EpisodeView episode = requireCurrent(source.sourceId());
        requireSource(source, episode);
        var preview = preview(episode.id(), request.taskCode());
        if (!preview.token().equals(source.selection().get("token"))) {
            throw conflict("INPATIENT_IDENTIFICATION_PRINT_STALE", "患者身份卡信息已变化，请重新预览");
        }
        IdentificationFields fields = preview.fields();
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("patientName", fields.patientName());
        payload.put("genderText", fields.genderText());
        payload.put("ageText", fields.ageText());
        payload.put("admissionNo", fields.admissionNo());
        payload.put("allergyText", fields.allergyText());
        payload.put("nursingLevelText", fields.nursingLevelText());
        if (WRISTBAND.equals(request.taskCode())) payload.put("identityCode", fields.admissionNo());
        return new PrintDataSnapshot(SOURCE, episode.id(), InpatientPrintVersion.asVersion(preview.token()),
                episode.residentId(), episode.encounterId(), episode.organizationId(), episode.departmentId(),
                title(request.taskCode()) + "-" + episode.episodeNo() + ".pdf", payload);
    }

    @Override
    @Transactional(readOnly = true)
    public void requireAccess(PrintSourceRef source, Long organizationId, Long departmentId) {
        EpisodeView episode = requireCurrent(source.sourceId());
        requireSource(source, episode);
        if (!organizationId.equals(episode.organizationId()) || !departmentId.equals(episode.departmentId())) {
            throw forbidden("INPATIENT_IDENTIFICATION_PRINT_SCOPE_DENIED", "原打印记录已不属于当前病区");
        }
    }

    @Override
    @Transactional(readOnly = true)
    public void requireReprint(String taskCode, PrintSourceRef source, long sourceVersion) {
        if (InpatientPrintVersion.asVersion(preview(source.sourceId(), taskCode).token()) != sourceVersion) {
            throw conflict("INPATIENT_IDENTIFICATION_PRINT_CHANGED", "当前身份信息已变化，请预览后生成新的身份卡");
        }
    }

    @Transactional(readOnly = true)
    public EpisodeView requireCurrent(Long episodeId) {
        ExecutionContext context = contexts.requireCurrent();
        EpisodeView episode = admissions.episode(episodeId);
        if (!InpatientPrintVersion.canPrint(context) || !Objects.equals(context.departmentId(), episode.departmentId())) {
            throw forbidden("INPATIENT_IDENTIFICATION_PRINT_SCOPE_DENIED", "无权打印当前病区之外的患者身份卡");
        }
        if (!CURRENT_STATUSES.contains(episode.status())) {
            throw conflict("INPATIENT_IDENTIFICATION_PRINT_NOT_ADMITTED", "患者已离院或尚未入院，无法生成在院身份卡");
        }
        return episode;
    }

    private void requireSource(PrintSourceRef source, EpisodeView episode) {
        if (!supports(source.sourceType()) || !Objects.equals(source.encounterId(), episode.encounterId())) {
            throw badRequest("INPATIENT_IDENTIFICATION_PRINT_SOURCE_INVALID", "身份卡来源与当前住院接触不匹配");
        }
    }

    private String title(String taskCode) {
        return switch (taskCode) {
            case WRISTBAND -> "住院腕带";
            case BEDSIDE_CARD -> "住院床头卡";
            default -> throw badRequest("INPATIENT_IDENTIFICATION_PRINT_TYPE_INVALID", "身份卡打印类型不支持");
        };
    }

    public record IdentificationPreview(String token, IdentificationFields fields) {}
    public record IdentificationFields(String patientName, String genderText, String ageText, String admissionNo,
                                       String allergyText, String nursingLevelText) {}
}
