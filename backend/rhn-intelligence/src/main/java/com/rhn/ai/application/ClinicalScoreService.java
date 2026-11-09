package com.rhn.ai.application;

import com.rhn.ai.api.ClinicalScoreContracts.*;
import com.rhn.ai.api.DecisionObservationContracts.DecisionRun;
import com.rhn.ai.application.ClinicalScoreRules.*;
import com.rhn.ai.infrastructure.ClinicalScoreStore;
import com.rhn.ai.infrastructure.DecisionObservationStore;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.outpatient.api.EncounterDirectory;
import com.rhn.outpatient.api.OutpatientClinicalHistoryDirectory;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.id.GlobalIds;
import com.rhn.shared.json.JsonCodec;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;
import static com.rhn.ai.application.ClinicalScoreRules.*;
import static com.rhn.shared.api.BusinessErrors.*;

/**
 * Prefills outpatient clinical scores from structured facts and record text, lets the knowledge base score them and
 * keeps the doctor's confirmation. Failures degrade to UNAVAILABLE cards and never block record saving.
 */
@Service
public class ClinicalScoreService {
    private static final org.slf4j.Logger log=org.slf4j.LoggerFactory.getLogger(ClinicalScoreService.class);
    public static final String VERSION="CLINICAL-SCORES-V1";
    static final ZoneId ZONE=ZoneId.of("Asia/Shanghai");
    private static final Set<String> NO_ANTICOAGULATION_REASONS=Set.of("PATIENT_REFUSED","CONTRAINDICATED","SPECIALIST_REFERRAL","OTHER");
    private static final List<String> SECTIONS=List.of("chiefComplaint","presentIllness","medicalHistory","physicalExam");

    private final ClinicalAiRuntimePolicy policy;
    private final ClinicalKnowledgeGateway knowledge;
    private final DecisionObservationRecorder observations;
    private final DecisionObservationStore runs;
    private final ClinicalScoreStore store;
    private final EncounterDirectory encounters;
    private final ResidentDirectory residents;
    private final OutpatientClinicalHistoryDirectory history;
    private final ExecutionContextProvider contexts;
    private final JsonCodec json;

    @Autowired
    public ClinicalScoreService(ClinicalAiRuntimePolicy policy,@Autowired(required=false) ClinicalKnowledgeGateway knowledge,
            DecisionObservationRecorder observations,DecisionObservationStore runs,ClinicalScoreStore store,EncounterDirectory encounters,
            ResidentDirectory residents,OutpatientClinicalHistoryDirectory history,ExecutionContextProvider contexts,JsonCodec json) {
        this.policy=policy;this.knowledge=knowledge;this.observations=observations;this.runs=runs;this.store=store;
        this.encounters=encounters;this.residents=residents;this.history=history;this.contexts=contexts;this.json=json;
    }

    // ================================================================ assess
    public ClinicalScoreAssessResult assess(Long encounterId,ClinicalScoreAssessRequest input) {
        var access=access(encounterId,true);var c=access.context();var encounter=access.encounter();
        if(!policy.booleanValue(c.tenantId(),DecisionScene.CLINICAL_SCORES.settingKey(),DecisionScene.CLINICAL_SCORES.defaultEnabled()))
            return new ClinicalScoreAssessResult(null,List.of());
        long started=System.nanoTime();
        var resident=residents.requireSnapshot(encounter.residentId());
        LocalDate encounterDate=(encounter.registeredAt()==null?Instant.now():encounter.registeredAt()).atZone(ZONE).toLocalDate();
        Integer age=resident.birthDate()==null||resident.birthDate().isAfter(encounterDate)?null:Period.between(resident.birthDate(),encounterDate).getYears();
        var current=diagnoses(input);
        var calculators=triggers(current,age);
        if(calculators.isEmpty()) return new ClinicalScoreAssessResult(null,List.of());

        var facts=new Facts(age,gender(resident.gender()),input==null?null:input.vitals());
        current.forEach(d->facts.diagnoses.add(new DatedFact(d.code(),d.name(),null,"本次诊断")));
        (input==null||input.currentMedications()==null?List.<ClinicalScoreCode>of():input.currentMedications())
                .forEach(m->{if(m.name()!=null&&!m.name().isBlank()) facts.medications.add(new DatedFact(m.code(),m.name().trim(),null,"本次处方"));});
        try {
            for(var visit:history.recentForResident(encounter.residentId(),encounter.id(),Instant.now().minus(Duration.ofDays(90)),10)) {
                visit.diagnoses().forEach(d->facts.diagnoses.add(new DatedFact(d.code(),d.display(),visit.registeredAt(),"就诊诊断")));
                visit.medications().stream().filter(m->m.name()!=null&&!m.name().isBlank()).forEach(m->facts.medications.add(
                        new DatedFact(m.code(),m.name(),m.authoredAt()==null?visit.registeredAt():m.authoredAt(),"处方")));
            }
        } catch(RuntimeException failed) {
            log.warn("clinical_scores_history_unavailable correlationId={} exceptionType={}",c.correlationId(),failed.getClass().getSimpleName());
        }
        var sections=sections(input);
        var stripped=new LinkedHashMap<String,Object>();
        sections.forEach((k,v)->{String s=stripFamilyHistory(v);if(!s.isBlank()) stripped.put(k,s);});

        var settings=knowledgeSettings(c);
        var cards=new ArrayList<ClinicalScoreCard>();String exceptionType=null;
        for(String calculator:calculators) {
            var prefill=prefill(calculator,facts);
            boolean available=settings!=null;
            if(available&&!stripped.isEmpty()) {
                try { mergeText(calculator,prefill,knowledge.hydrateCalculator(calculator,stripped,settings)); }
                catch(RuntimeException failed) {available=false;exceptionType=failed.getClass().getSimpleName();}
            }
            ClinicalKnowledgeGateway.CalculatorResult result=null;
            if(available) {
                try { result=knowledge.calculate(calculator,kbParams(calculator,prefill.values()),settings); }
                catch(RuntimeException failed) {exceptionType=failed.getClass().getSimpleName();}
            }
            cards.add(card(calculator,prefill.values(),prefill.sources(),result,facts.anticoagulated()));
        }
        String outcome=cards.stream().anyMatch(s->"UNAVAILABLE".equals(s.status()))?"UNAVAILABLE"
                :cards.stream().anyMatch(s->"PENDING".equals(s.status()))?"PARTIAL":"COMPUTED";
        var snapshot=new LinkedHashMap<String,Object>();
        snapshot.put("encounterId",encounter.id());snapshot.put("age",age);snapshot.put("gender",facts.gender);
        snapshot.put("diagnoses",current);snapshot.put("historyDiagnoses",facts.diagnoses.stream().filter(d->d.at()!=null).toList());
        snapshot.put("sections",sections);snapshot.put("vitals",input==null?null:input.vitals());
        snapshot.put("medications",facts.medications.stream().map(m->Map.of("name",m.name(),"origin",m.origin(),
                "at",m.at()==null?"":m.at().toString())).toList());
        String inputJson=json.write(snapshot);
        Long runId=observations.record(c,DecisionScene.CLINICAL_SCORES,"RULE",outcome,VERSION,hash(inputJson),started,
                json.readTree(inputJson),json.readTree(json.write(cards)),calculators,exceptionType);
        return new ClinicalScoreAssessResult(runId,List.copyOf(cards));
    }

    // ================================================================ calculate
    public ClinicalScoreCard calculate(Long encounterId,ClinicalScoreCalculateRequest input) {
        access(encounterId,false);var c=contexts.requireCurrent();
        String calculator=supported(input.calculator());
        Map<String,Object> items;
        try { items=normalizeItems(calculator,input.items()); }
        catch(IllegalArgumentException invalid) {throw badRequest("CLINICAL_SCORE_ITEMS_INVALID","评分条目无效");}
        var settings=knowledgeSettings(c);
        ClinicalKnowledgeGateway.CalculatorResult result=null;
        if(settings!=null) {
            try { result=knowledge.calculate(calculator,kbParams(calculator,items),settings); }
            catch(RuntimeException failed) {log.warn("clinical_scores_calculate_unavailable correlationId={} exceptionType={}",c.correlationId(),failed.getClass().getSimpleName());}
        }
        var sources=new HashMap<String,ClinicalScoreSource>();
        return card(calculator,items,sources,result,Boolean.TRUE.equals(input.anticoagulated()));
    }

    // ================================================================ feedback
    @Transactional
    public ClinicalScoreFeedback feedback(Long encounterId,Long runId,ClinicalScoreFeedbackRequest input) {
        var access=access(encounterId,false);var c=access.context();
        String calculator=supported(input.calculator());
        DecisionRun run=runs.find(c,runId).filter(r->DecisionScene.CLINICAL_SCORES.name().equals(r.scene()))
                .filter(r->r.input()!=null&&encounterId.toString().equals(r.input().path("encounterId").asString("")))
                .orElseThrow(()->notFound("CLINICAL_SCORE_RUN_NOT_FOUND","未找到当前就诊的临床评分记录"));
        if(!run.selected().contains(calculator)) throw badRequest("CLINICAL_SCORE_FEEDBACK_INVALID","该量表不属于本次评分记录");
        Map<String,Object> items;
        try { items=normalizeItems(calculator,input.finalItems()); }
        catch(IllegalArgumentException invalid) {throw badRequest("CLINICAL_SCORE_FEEDBACK_INVALID","评分条目无效");}
        var modified=input.modifiedItems()==null?List.<String>of():List.copyOf(new LinkedHashSet<>(input.modifiedItems()));
        if(!items.keySet().containsAll(modified)) throw badRequest("CLINICAL_SCORE_FEEDBACK_INVALID","修改条目无效");
        String reason=input.noAnticoagulationReason()==null||input.noAnticoagulationReason().isBlank()?null:input.noAnticoagulationReason().trim();
        if(reason!=null&&(!CHA2DS2_VA.equals(calculator)||!NO_ANTICOAGULATION_REASONS.contains(reason)))
            throw badRequest("CLINICAL_SCORE_FEEDBACK_INVALID","未抗凝原因无效");
        String note=input.reasonNote()==null||input.reasonNote().isBlank()?null:input.reasonNote().trim();
        String requestHash=hash(json.write(input));
        var replay=store.replay(c,input.commandId());
        if(replay.isPresent()) {
            var stored=replay.get();
            if(!stored.requestHash().equals(requestHash)||!stored.feedback().runId().equals(runId))
                throw conflict("CLINICAL_SCORE_COMMAND_CONFLICT","相同反馈命令已用于其他内容");
            return stored.feedback();
        }
        var feedback=new ClinicalScoreFeedback(GlobalIds.next(),runId,encounterId,calculator,items,modified,input.finalScore(),
                input.writtenToRecord(),reason,note,c.actor(),c.practitionerId(),Instant.now());
        try { store.append(c,input.commandId(),requestHash,feedback); }
        catch(org.springframework.dao.DuplicateKeyException race) {
            throw conflict("CLINICAL_SCORE_COMMAND_CONFLICT","相同反馈命令正在处理，请重试");
        }
        return feedback;
    }

    // ================================================================ prefill
    record DatedFact(String code,String name,Instant at,String origin) {}
    static final class Facts {
        final Integer age; final String gender; final ClinicalScoreVitals vitals;
        final List<DatedFact> diagnoses=new ArrayList<>(); final List<DatedFact> medications=new ArrayList<>();
        Facts(Integer age,String gender,ClinicalScoreVitals vitals){this.age=age;this.gender=gender;this.vitals=vitals;}
        Optional<DatedFact> anticoagulant(){return medications.stream().filter(m->ClinicalScoreRules.anticoagulant(m.name())).findFirst();}
        boolean anticoagulated(){return anticoagulant().isPresent();}
    }
    record Prefill(Map<String,Object> values,Map<String,ClinicalScoreSource> sources) {}

    static Prefill prefill(String calculator,Facts facts) {
        var scale=scale(calculator);var values=new LinkedHashMap<String,Object>();var sources=new LinkedHashMap<String,ClinicalScoreSource>();
        scale.items().forEach(i->values.put(i.key(),null));
        var v=facts.vitals;
        if(values.containsKey("age")&&facts.age!=null) {values.put("age",facts.age);sources.put("age",source("DEMOGRAPHICS","出生日期推算就诊时年龄 "+facts.age+" 岁",null));}
        if(v!=null) {
            if(values.containsKey("sbp")&&v.systolic()!=null) {values.put("sbp",v.systolic());sources.put("sbp",source("VITALS","收缩压 "+v.systolic()+" mmHg",null));}
            if(values.containsKey("dbp")&&v.diastolic()!=null) {values.put("dbp",v.diastolic());sources.put("dbp",source("VITALS","舒张压 "+v.diastolic()+" mmHg",null));}
            if(values.containsKey("rr")&&v.respiratoryRate()!=null) {values.put("rr",v.respiratoryRate());sources.put("rr",source("VITALS","呼吸 "+v.respiratoryRate()+" 次/分",null));}
            if(values.containsKey("fever")&&v.temperature()!=null) {
                values.put("fever",v.temperature()>38.0);sources.put("fever",source("VITALS","体温 "+v.temperature()+" ℃",null));
            }
        }
        for(var d:facts.diagnoses) for(String key:diagnosisItems(calculator,d.code())) setTrue(values,sources,key,
                source("STRUCTURED_DIAGNOSIS",describe(d),d.at()));
        if(HAS_BLED.equals(calculator)) facts.medications.stream().filter(m->antiplateletOrNsaid(m.name())).findFirst()
                .ifPresent(m->setTrue(values,sources,"drugs",source("MEDICATION",describe(m),m.at())));
        return new Prefill(values,sources);
    }
    private static void setTrue(Map<String,Object> values,Map<String,ClinicalScoreSource> sources,String key,ClinicalScoreSource source) {
        if(!values.containsKey(key)||Boolean.TRUE.equals(values.get(key))&&sources.containsKey(key)) return;
        values.put(key,true);sources.put(key,source);
    }
    private static String describe(DatedFact f) {
        String when=f.at()==null?"":f.at().atZone(ZONE).toLocalDate()+" ";
        return when+f.origin()+"："+f.name()+(f.code()==null||f.code().isBlank()?"":"（"+f.code()+"）");
    }

    /** Record text fills only items not already TRUE from structure; a structured TRUE is never turned FALSE. */
    static void mergeText(String calculator,Prefill prefill,ClinicalKnowledgeGateway.CalculatorHydration hydration) {
        if(hydration==null) return;
        for(var e:hydration.fieldEvidence().entrySet()) {
            String key=itemKey(calculator,e.getKey());var ev=e.getValue();
            if(!prefill.values().containsKey(key)||!(ev.value() instanceof Boolean b)) continue;
            if("RECORD_TEXT".equals(sourceType(prefill,key))) continue;
            boolean value=CENTOR.equals(calculator)&&"no_cough".equals(key)?!b:b;
            String snippet=ev.snippet()==null||ev.snippet().isBlank()?ev.matched():ev.snippet();
            String detail="病历文字："+(snippet==null?"":snippet);
            Object current=prefill.values().get(key);var existing=prefill.sources().get(key);
            if(current==null) {prefill.values().put(key,value);prefill.sources().put(key,source("RECORD_TEXT",detail,null));}
            else if(Boolean.TRUE.equals(current)&&!value&&existing!=null)
                prefill.sources().put(key,source(existing.type(),existing.detail()+"；"+detail+"（文字记录为否，按结构化记录取是，请核对）",existing.occurredAt()));
            else if(Boolean.FALSE.equals(current)&&value&&existing!=null) {
                prefill.values().put(key,true);
                prefill.sources().put(key,source("RECORD_TEXT",detail+"；"+existing.detail()+"（取是，请核对）",null));
            }
        }
    }
    private static String sourceType(Prefill p,String key){var s=p.sources().get(key);return s==null?null:s.type();}

    // ================================================================ card
    static ClinicalScoreCard card(String calculator,Map<String,Object> values,Map<String,ClinicalScoreSource> sources,
                                  ClinicalKnowledgeGateway.CalculatorResult result,boolean anticoagulated) {
        var scale=scale(calculator);
        boolean af=CHA2DS2_VA.equals(calculator)||HAS_BLED.equals(calculator);
        boolean anticoag=af&&anticoagulated;
        var pendingKeys=new LinkedHashSet<String>();
        // Special-population items are optional: “not mentioned” is a valid answer, so they never count as pending.
        if(result!=null) result.pendingFields().stream().map(k->itemKey(calculator,k))
                .filter(k->scale.item(k).map(i->!i.optional()).orElse(true)).forEach(pendingKeys::add);
        else scale.items().stream().filter(i->!i.optional()&&values.get(i.key())==null).forEach(i->pendingKeys.add(i.key()));
        var items=new ArrayList<ClinicalScoreItem>();
        for(var spec:scale.items()) items.add(new ClinicalScoreItem(spec.key(),spec.label(),points(calculator,spec,values.get(spec.key()),values),
                values.get(spec.key()),sources.get(spec.key()),pendingKeys.contains(spec.key()),spec.modifiable()));
        var notes=new ArrayList<String>();
        if(HAS_BLED.equals(calculator)) {
            notes.add(HAS_BLED_NOTE);
            var modifiable=scale.items().stream().filter(ItemSpec::modifiable)
                    .filter(i->points(calculator,i,values.get(i.key()),values)>0).map(ItemSpec::label).toList();
            if(!modifiable.isEmpty()) notes.add("可纠正因素："+String.join("、",modifiable));
        }
        if(CRB_65.equals(calculator)) notes.add(CRB_NOTE);
        if(result==null) {
            notes.add("临床知识库评分暂不可用，已保留预填条目，请稍后重试或手工评估");
            return new ClinicalScoreCard(calculator,scale.title(),"UNAVAILABLE",null,pendingKeys.size(),null,null,List.copyOf(notes),
                    List.copyOf(items),anticoag,false,null);
        }
        String status;String conclusion=null;
        if(CHA2DS2_VA.equals(calculator)&&!result.specialPopulationKeys().isEmpty()) {
            status="SPECIAL_POPULATION";conclusion=specialConclusion(result.specialPopulationKeys());
        } else if(!pendingKeys.isEmpty()||!result.complete()&&result.pendingFields().isEmpty()) status="PENDING";
        else {status="COMPLETE";conclusion=ClinicalScoreRules.conclusion(calculator,result.score(),anticoag);}
        // Pending state is carried by status/pendingCount; notes stay the fixed scale notes so the card can show them always.
        String risk="PENDING".equals(status)?null:result.riskLevel();
        return new ClinicalScoreCard(calculator,scale.title(),status,result.score(),"SPECIAL_POPULATION".equals(status)?0:pendingKeys.size(),risk,conclusion,
                List.copyOf(notes),List.copyOf(items),anticoag,autoExpand(calculator,status,result.score(),anticoag),
                recordLine(calculator,status,result.score(),conclusion,values,result.specialPopulationKeys()));
    }

    // ================================================================ helpers
    record Access(ExecutionContext context,EncounterDirectory.EncounterSnapshot encounter) {}
    private Access access(Long encounterId,boolean active) {
        var c=contexts.requireCurrent();
        if(c.tenantId()==null||c.organizationId()==null||c.departmentId()==null)
            throw forbidden("CLINICAL_SCORE_CONTEXT","请使用有门诊接诊权限的医生工作上下文");
        var e=encounters.requireAccessible(encounterId);
        if(!c.tenantId().equals(e.tenantId())||!c.organizationId().equals(e.organizationId())||!c.departmentId().equals(e.departmentId())
                ||!Objects.equals(c.actor(),e.clinicianId()))
            throw forbidden("CLINICAL_SCORE_ENCOUNTER_NOT_ACCESSIBLE","只能评估当前机构科室由本人接诊的就诊");
        if(active&&!"IN_PROGRESS".equals(e.status())) throw conflict("CLINICAL_SCORE_ENCOUNTER_INACTIVE","仅接诊中可进行临床评分");
        return new Access(c,e);
    }
    private ClinicalAssistantSettings knowledgeSettings(ExecutionContext c) {
        if(knowledge==null) return null;
        try { var s=policy.current(c);return s!=null&&s.knowledgeAvailable()?s:null; }
        catch(RuntimeException failed) {return null;}
    }
    private static String supported(String calculator) {
        String value=calculator==null?"":calculator.trim().toLowerCase(Locale.ROOT).replace('-','_');
        if(!CALCULATORS.contains(value)) throw badRequest("CLINICAL_SCORE_CALCULATOR_UNSUPPORTED","不支持的临床评分量表");
        return value;
    }
    private static List<Diagnosis> diagnoses(ClinicalScoreAssessRequest input) {
        if(input==null||input.diagnoses()==null) return List.of();
        return input.diagnoses().stream().filter(d->d.code()!=null&&!d.code().isBlank())
                .map(d->new Diagnosis(d.code().trim(),d.name()==null?"":d.name().trim())).toList();
    }
    private static Map<String,String> sections(ClinicalScoreAssessRequest input) {
        var s=input==null?null:input.sections();var result=new LinkedHashMap<String,String>();
        if(s==null) return result;
        put(result,"chiefComplaint",s.chiefComplaint());put(result,"presentIllness",s.presentIllness());
        put(result,"medicalHistory",s.medicalHistory());put(result,"physicalExam",s.physicalExam());
        return result;
    }
    private static void put(Map<String,String> m,String k,String v){if(v!=null&&!v.isBlank()) m.put(k,v.trim());}
    private static String gender(String code) {
        if(code==null) return null;
        return switch(code.trim()) {case "1","M","MALE","男" -> "男"; case "2","F","FEMALE","女" -> "女"; default -> "未知";};
    }
    static String hash(String input) {
        try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8)));}
        catch(java.security.NoSuchAlgorithmException e){throw new IllegalStateException(e);}
    }
}
