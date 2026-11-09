package com.rhn.ai.application;

import com.rhn.ai.api.ClinicalScoreContracts.*;
import com.rhn.ai.api.DecisionObservationContracts.DecisionRun;
import com.rhn.ai.application.ClinicalKnowledgeGateway.*;
import com.rhn.ai.infrastructure.ClinicalScoreStore;
import com.rhn.ai.infrastructure.DecisionObservationStore;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.outpatient.api.EncounterDirectory;
import com.rhn.outpatient.api.OutpatientClinicalHistoryDirectory;
import com.rhn.outpatient.api.OutpatientClinicalHistoryDirectory.*;
import com.rhn.shared.api.BusinessException;
import com.rhn.shared.context.*;
import com.rhn.shared.json.JsonCodec;
import org.junit.jupiter.api.*;
import tools.jackson.databind.json.JsonMapper;
import java.time.*;
import java.util.*;
import static com.rhn.ai.application.ClinicalScoreRules.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ClinicalScoreServiceTest {
    /** Stub knowledge base: echoes hydration evidence configured per test and scores with the published point rules. */
    static final class StubKnowledge implements ClinicalKnowledgeGateway {
        final Map<String,Map<String,CalculatorEvidence>> evidence=new HashMap<>();
        final List<Map<String,Object>> hydrateRequests=new ArrayList<>();
        final List<Map<String,Object>> calculateRequests=new ArrayList<>();
        boolean fail;
        public List<KnowledgeResult> search(String q,int l,ClinicalAssistantSettings s){return List.of();}
        public EvidenceChainResult evaluateEvidenceChain(EvidenceChainRequest r,ClinicalAssistantSettings s){return null;}
        public PreflightSafetyResult evaluatePreflightSafety(PreflightSafetyRequest r,ClinicalAssistantSettings s){return null;}
        public WikiDocResult lookupWikiDoc(String q,String t,String i,ClinicalAssistantSettings s){return null;}
        @Override public CalculatorHydration hydrateCalculator(String calculator,Map<String,Object> patient,ClinicalAssistantSettings s) {
            if(fail) throw new ClinicalAiModelException("timeout");
            hydrateRequests.add(patient);
            var result=new HashMap<String,CalculatorEvidence>();
            evidence.getOrDefault(calculator,Map.of()).forEach((k,v)->{
                // emulate keyword matching: evidence applies only when the snippet survives family-history stripping
                if(patient.values().stream().anyMatch(t->t.toString().contains(v.matched()))) result.put(k,v);
            });
            return new CalculatorHydration(result);
        }
        @Override public CalculatorResult calculate(String calculator,Map<String,Object> params,ClinicalAssistantSettings s) {
            if(fail) throw new ClinicalAiModelException("timeout");
            calculateRequests.add(params);
            var scale=scale(calculator);var values=new HashMap<String,Object>();
            scale.items().forEach(i->values.put(i.key(),params.get(i.key())));
            var pending=new ArrayList<String>();int score=0;
            for(var i:scale.items()) {
                if(i.optional()) continue;
                if(values.get(i.key())==null) {pending.add(CENTOR.equals(calculator)&&i.key().equals("no_cough")?"cough":i.key());continue;}
                score+=points(calculator,i,values.get(i.key()),values);
            }
            if(CRB_65.equals(calculator)&&values.get("sbp") instanceof Number n&&n.doubleValue()<90) pending.remove("dbp");
            var special=scale.items().stream().filter(ItemSpec::optional).filter(i->Boolean.TRUE.equals(values.get(i.key()))).map(ItemSpec::key).toList();
            if(!special.isEmpty()) pending.clear();
            return new CalculatorResult(score,pending.isEmpty()?"LEVEL":null,pending.isEmpty(),pending,Map.of(),special,!pending.isEmpty());
        }
    }

    final ClinicalAiRuntimePolicy policy=mock(ClinicalAiRuntimePolicy.class);
    final StubKnowledge knowledge=new StubKnowledge();
    final DecisionObservationRecorder observations=mock(DecisionObservationRecorder.class);
    final DecisionObservationStore runs=mock(DecisionObservationStore.class);
    final ClinicalScoreStore store=mock(ClinicalScoreStore.class);
    final EncounterDirectory encounters=mock(EncounterDirectory.class);
    final ResidentDirectory residents=mock(ResidentDirectory.class);
    final OutpatientClinicalHistoryDirectory history=mock(OutpatientClinicalHistoryDirectory.class);
    final ExecutionContextProvider contexts=mock(ExecutionContextProvider.class);
    final JsonMapper mapper=JsonMapper.builder().build();
    final JsonCodec json=new JsonCodec() {
        public String write(Object v){return mapper.writeValueAsString(v);}
        public tools.jackson.databind.JsonNode readTree(String v){return mapper.readTree(v);}
        public <T> T read(String v,Class<T> t){return mapper.readValue(v,t);}
        @SuppressWarnings("unchecked") public Map<String,Object> readObject(String v){return mapper.readValue(v,Map.class);}
    };
    final ExecutionContext c=new ExecutionContext(1L,2L,"doctor","corr",Set.of("OUTPATIENT_RECEPTION.ACCESS"),10L,11L,"DEPARTMENT",Set.of(10L),Set.of(11L),12L);
    final Instant encounterTime=LocalDate.of(2026,11,4).atStartOfDay(ClinicalScoreService.ZONE).toInstant();
    final ClinicalScoreService service=new ClinicalScoreService(policy,knowledge,observations,runs,store,encounters,residents,history,contexts,json);
    LocalDate birth=LocalDate.of(1954,5,1);

    @BeforeEach void setup() {
        when(contexts.requireCurrent()).thenReturn(c);
        when(encounters.requireAccessible(30L)).thenReturn(new EncounterDirectory.EncounterSnapshot(30L,1L,99L,10L,11L,"E30","doctor","IN_PROGRESS",0,"全科",encounterTime));
        when(encounters.requireAccessible(31L)).thenReturn(new EncounterDirectory.EncounterSnapshot(31L,1L,98L,10L,11L,"E31","other-doctor","IN_PROGRESS",0,"全科",encounterTime));
        when(residents.requireSnapshot(99L)).thenAnswer(a->new ResidentDirectory.ResidentSnapshot(99L,"HR-0099","张三样本","2",birth,"13800000000",false));
        when(policy.booleanValue(anyLong(),eq(DecisionScene.CLINICAL_SCORES.settingKey()),anyBoolean())).thenReturn(true);
        var runtime=mock(ClinicalAssistantSettings.class);when(runtime.knowledgeAvailable()).thenReturn(true);when(policy.current(c)).thenReturn(runtime);
        when(history.recentForResident(eq(99L),eq(30L),any(),anyInt())).thenReturn(List.of());
        when(observations.record(any(),any(),anyString(),anyString(),anyString(),anyString(),anyLong(),any(tools.jackson.databind.JsonNode.class),any(),anyList(),any())).thenReturn(70L);
    }

    private ClinicalScoreAssessRequest request(List<ClinicalScoreCode> dx,String history,ClinicalScoreVitals vitals,List<ClinicalScoreCode> meds) {
        return new ClinicalScoreAssessRequest(dx,new ClinicalScoreSections("心悸","",history,""),vitals,meds);
    }
    private static ClinicalScoreCode code(String code,String name){return new ClinicalScoreCode(code,name);}
    private static ClinicalScoreItem item(ClinicalScoreCard card,String key){return card.items().stream().filter(i->i.key().equals(key)).findFirst().orElseThrow();}
    private static ClinicalScoreCard card(ClinicalScoreAssessResult r,String calculator){return r.scores().stream().filter(s->s.calculator().equals(calculator)).findFirst().orElseThrow();}
    private void evidence(String calculator,String key,boolean value,String matched,String snippet) {
        knowledge.evidence.computeIfAbsent(calculator,k->new HashMap<>()).put(key,new CalculatorEvidence(value,value?"KEYWORD":"NEGATION",matched,snippet,"medicalHistory"));
    }

    @Test void nothingTriggeredReturnsEmptyWithoutRunOrKnowledgeCall() {
        var r=service.assess(30L,request(List.of(code("I10","高血压"),code("E11.900","2型糖尿病")),"",null,List.of()));
        assertThat(r.scores()).isEmpty();assertThat(r.runId()).isNull();
        assertThat(knowledge.calculateRequests).isEmpty();verifyNoInteractions(observations);
    }

    @Test void ninetyDayDiabetesIsStructuredTrueWithDateAndFamilyStrokeIsIgnored() {
        var visit=LocalDate.of(2026,9,20).atStartOfDay(ClinicalScoreService.ZONE).toInstant();
        when(history.recentForResident(eq(99L),eq(30L),any(),anyInt())).thenReturn(List.of(new EncounterHistorySnapshot(20L,0,visit,
                List.of(new DiagnosisFact(1L,"E11.900","2型糖尿病","ENCOUNTER")),List.of(),List.of())));
        evidence(CHA2DS2_VA,"stroke",true,"脑梗死","父亲脑梗死");
        evidence(CHA2DS2_VA,"htn",true,"高血压","女，72岁，高血压10年");
        var r=service.assess(30L,request(List.of(code("I48.000","心房颤动")),"女，72岁，高血压10年；父亲脑梗死",null,List.of()));
        var cha=card(r,CHA2DS2_VA);
        assertThat(item(cha,"dm").value()).isEqualTo(true);
        assertThat(item(cha,"dm").source().type()).isEqualTo("STRUCTURED_DIAGNOSIS");
        assertThat(item(cha,"dm").source().occurredAt()).isEqualTo(visit);
        assertThat(item(cha,"dm").source().detail()).contains("2026-09-20").contains("2型糖尿病");
        assertThat(item(cha,"htn").value()).isEqualTo(true);
        assertThat(item(cha,"htn").source().type()).isEqualTo("RECORD_TEXT");
        assertThat(item(cha,"stroke").value()).isNull();
        assertThat(item(cha,"stroke").pending()).isTrue();
        assertThat(knowledge.hydrateRequests).allSatisfy(p->assertThat(p.toString()).doesNotContain("父亲").contains("高血压10年"));
        assertThat(r.runId()).isEqualTo(70L);
        verify(observations).record(eq(c),eq(DecisionScene.CLINICAL_SCORES),eq("RULE"),eq("PARTIAL"),anyString(),anyString(),anyLong(),
                any(tools.jackson.databind.JsonNode.class),any(),eq(List.of(CHA2DS2_VA,HAS_BLED)),isNull());
    }

    @Test void structuredTrueWinsOverTextFalseAndMentionsBothSources() {
        when(history.recentForResident(eq(99L),eq(30L),any(),anyInt())).thenReturn(List.of(new EncounterHistorySnapshot(20L,0,encounterTime.minus(Duration.ofDays(10)),
                List.of(new DiagnosisFact(1L,"E11.900","2型糖尿病","ENCOUNTER")),List.of(),List.of())));
        evidence(CHA2DS2_VA,"dm",false,"糖尿病","否认糖尿病");
        var cha=card(service.assess(30L,request(List.of(code("I48.000","心房颤动")),"否认糖尿病",null,List.of())),CHA2DS2_VA);
        assertThat(item(cha,"dm").value()).isEqualTo(true);
        assertThat(item(cha,"dm").source().detail()).contains("2型糖尿病").contains("否认糖尿病");
    }

    @Test void rivaroxabanMeansAnticoagulatedConclusionAndAspirinPlusHighSbpMarksBothHasBledItems() {
        evidence(CHA2DS2_VA,"chf",false,"心衰","否认心衰");evidence(CHA2DS2_VA,"htn",true,"高血压","高血压");
        evidence(CHA2DS2_VA,"dm",false,"糖尿病","否认糖尿病");evidence(CHA2DS2_VA,"stroke",true,"脑梗","脑梗");
        evidence(CHA2DS2_VA,"vascular",false,"冠心病","否认冠心病");
        var text="高血压，脑梗，否认心衰，否认糖尿病，否认冠心病";
        var r=service.assess(30L,request(List.of(code("I48.000","心房颤动")),text,new ClinicalScoreVitals(170,90,80,18,36.5),
                List.of(code("X1","利伐沙班片"),code("X2","阿司匹林肠溶片"))));
        var cha=card(r,CHA2DS2_VA);
        assertThat(cha.status()).isEqualTo("COMPLETE");assertThat(cha.anticoagulated()).isTrue();
        assertThat(cha.conclusion()).isEqualTo(ANTICOAGULATED_CONCLUSION).doesNotContain("推荐口服抗凝");
        assertThat(cha.autoExpand()).isFalse();
        var bled=card(r,HAS_BLED);
        assertThat(bled.title()).isEqualTo("出血风险因素（HAS-BLED，仅供参考）");
        assertThat(item(bled,"drugs").value()).isEqualTo(true);assertThat(item(bled,"drugs").source().type()).isEqualTo("MEDICATION");
        assertThat(item(bled,"sbp").value()).isEqualTo(170);assertThat(item(bled,"sbp").points()).isEqualTo(1);
        assertThat(item(bled,"sbp").modifiable()).isTrue();assertThat(item(bled,"drugs").modifiable()).isTrue();
        assertThat(bled.notes()).contains(HAS_BLED_NOTE);
        assertThat(bled.notes()).anySatisfy(n->assertThat(n).contains("可纠正因素").contains("收缩压").contains("抗血小板"));
        assertThat(knowledge.calculateRequests).anySatisfy(p->assertThat(p).containsEntry("sbp",170).containsEntry("drugs",true));
    }

    @Test void acceptanceExampleSeventyTwoWithHypertensionAndStrokeScoresFour() {
        birth=LocalDate.of(1954,1,1);
        evidence(CHA2DS2_VA,"chf",false,"心衰","否认心衰");evidence(CHA2DS2_VA,"htn",true,"高血压","高血压10年");
        evidence(CHA2DS2_VA,"dm",false,"糖尿病","否认糖尿病");evidence(CHA2DS2_VA,"stroke",true,"脑梗死","脑梗死病史");
        evidence(CHA2DS2_VA,"vascular",false,"冠心病","否认冠心病");
        var cha=card(service.assess(30L,request(List.of(code("I48.000","心房颤动")),"高血压10年，脑梗死病史，否认心衰、否认糖尿病、否认冠心病",null,List.of())),CHA2DS2_VA);
        assertThat(cha.status()).isEqualTo("COMPLETE");assertThat(cha.score()).isEqualTo(4);
        assertThat(cha.conclusion()).isEqualTo("推荐口服抗凝（Ⅰ类）");assertThat(cha.autoExpand()).isTrue();
        assertThat(cha.recordLine()).isEqualTo("【临床评分】CHA2DS2-VA 4分（高血压1、年龄65–74岁1、卒中/TIA/血栓栓塞2）：推荐口服抗凝（Ⅰ类）");
        assertThat(item(cha,"age").source().type()).isEqualTo("DEMOGRAPHICS");
    }

    @Test void missingVitalsArePendingWithoutConclusionOrRecordLine() {
        evidence(CRB_65,"confusion",false,"神志清楚","神志清楚");
        var r=service.assess(30L,request(List.of(code("J18.900","肺炎")),"神志清楚",null,List.of()));
        var crb=card(r,CRB_65);
        assertThat(crb.status()).isEqualTo("PENDING");assertThat(crb.pendingCount()).isEqualTo(3);
        assertThat(crb.conclusion()).isNull();assertThat(crb.recordLine()).isNull();assertThat(crb.riskLevel()).isNull();
        assertThat(item(crb,"rr").pending()).isTrue();assertThat(item(crb,"sbp").value()).isNull();
        assertThat(crb.notes()).contains(CRB_NOTE);
    }

    @Test void ambiguousSpecialPopulationCodesDoNotEscalate() {
        when(history.recentForResident(eq(99L),eq(30L),any(),anyInt())).thenReturn(List.of(new EncounterHistorySnapshot(20L,0,encounterTime,
                List.of(new DiagnosisFact(1L,"I05.000","二尖瓣狭窄","ENCOUNTER"),new DiagnosisFact(2L,"Z95.200","存在人工心脏瓣膜","ENCOUNTER"),
                        new DiagnosisFact(3L,"E85.900","淀粉样变性","ENCOUNTER")),List.of(),List.of())));
        var cha=card(service.assess(30L,request(List.of(code("I48.000","心房颤动")),"",null,List.of())),CHA2DS2_VA);
        assertThat(cha.status()).isNotEqualTo("SPECIAL_POPULATION");
        assertThat(cha.conclusion()).isNull();
        assertThat(item(cha,"mechanical_valve").value()).isNull();
        assertThat(item(cha,"moderate_severe_mitral_stenosis").value()).isNull();
        assertThat(item(cha,"cardiac_amyloidosis").value()).isNull();
    }

    @Test void unmentionedSpecialPopulationItemsNeverCountAsPending() {
        var values=new LinkedHashMap<String,Object>();
        scale(CHA2DS2_VA).items().forEach(i->values.put(i.key(),i.optional()?null:i.kind()==Kind.NUMBER?70:false));
        values.put("htn",true);
        // Even if the knowledge base lists optional special-population fields as missing, they are “not mentioned”, not pending.
        var result=new CalculatorResult(2,"HIGH",false,List.of("hcm","mechanical_valve"),Map.of(),List.of(),false);
        var cha=ClinicalScoreService.card(CHA2DS2_VA,values,Map.of(),result,false);
        assertThat(cha.status()).isEqualTo("COMPLETE");assertThat(cha.pendingCount()).isZero();
        assertThat(item(cha,"hcm").pending()).isFalse();assertThat(item(cha,"hcm").value()).isNull();
        assertThat(cha.recordLine()).startsWith("【临床评分】CHA2DS2-VA 2分");
    }

    @Test void hasBledAndCrbFixedNotesAreReturnedInEveryStatus() {
        var pending=ClinicalScoreService.card(HAS_BLED,new LinkedHashMap<>(),Map.of(),
                new CalculatorResult(0,null,false,List.of("sbp","age"),Map.of(),List.of(),true),false);
        assertThat(pending.status()).isEqualTo("PENDING");assertThat(pending.notes()).contains(HAS_BLED_NOTE);
        var unavailable=ClinicalScoreService.card(HAS_BLED,new LinkedHashMap<>(),Map.of(),null,false);
        assertThat(unavailable.notes()).contains(HAS_BLED_NOTE);
        var crb=ClinicalScoreService.card(CRB_65,new LinkedHashMap<>(),Map.of(),
                new CalculatorResult(0,null,false,List.of("rr"),Map.of(),List.of(),true),false);
        assertThat(crb.status()).isEqualTo("PENDING");assertThat(crb.notes()).contains(CRB_NOTE);
    }

    @Test void hcmCodeIsSpecialPopulation() {
        when(history.recentForResident(eq(99L),eq(30L),any(),anyInt())).thenReturn(List.of(new EncounterHistorySnapshot(20L,0,encounterTime,
                List.of(new DiagnosisFact(1L,"I42.100","梗阻性肥厚型心肌病","ENCOUNTER")),List.of(),List.of())));
        var cha=card(service.assess(30L,request(List.of(code("I48.000","心房颤动")),"",null,List.of())),CHA2DS2_VA);
        assertThat(cha.status()).isEqualTo("SPECIAL_POPULATION");assertThat(cha.conclusion()).isEqualTo("无需评分，应常规抗凝");
        assertThat(item(cha,"hcm").source().type()).isEqualTo("STRUCTURED_DIAGNOSIS");
    }

    @Test void specialPopulationAndUnavailableKnowledgeBase() {
        evidence(CHA2DS2_VA,"mechanical_valve",true,"机械瓣","二尖瓣机械瓣置换术后");
        var r=service.assess(30L,request(List.of(code("I48.000","心房颤动")),"二尖瓣机械瓣置换术后",null,List.of()));
        var cha=card(r,CHA2DS2_VA);
        assertThat(item(cha,"mechanical_valve").source().type()).isEqualTo("RECORD_TEXT");
        assertThat(cha.status()).isEqualTo("SPECIAL_POPULATION");assertThat(cha.conclusion()).isEqualTo("应使用华法林，不适用 DOAC");
        assertThat(cha.recordLine()).contains("特殊人群").contains("机械瓣膜");
        knowledge.fail=true;
        var unavailable=service.assess(30L,request(List.of(code("I48.000","心房颤动")),"高血压",null,List.of()));
        assertThat(unavailable.scores()).hasSize(2).allSatisfy(s->{
            assertThat(s.status()).isEqualTo("UNAVAILABLE");assertThat(s.conclusion()).isNull();assertThat(s.recordLine()).isNull();});
        verify(observations).record(eq(c),eq(DecisionScene.CLINICAL_SCORES),eq("RULE"),eq("UNAVAILABLE"),anyString(),anyString(),anyLong(),
                any(tools.jackson.databind.JsonNode.class),any(),anyList(),eq("ClinicalAiModelException"));
        var runtime=mock(ClinicalAssistantSettings.class);when(policy.current(c)).thenReturn(runtime);knowledge.fail=false;
        assertThat(service.assess(30L,request(List.of(code("I48.000","心房颤动")),"",null,List.of())).scores())
                .allSatisfy(s->assertThat(s.status()).isEqualTo("UNAVAILABLE"));
    }

    @Test void knowledgeRequestsCarryNoResidentIdentity() {
        evidence(CHA2DS2_VA,"htn",true,"高血压","高血压");
        service.assess(30L,request(List.of(code("I48.000","心房颤动")),"高血压",new ClinicalScoreVitals(130,80,70,16,36.6),List.of()));
        var sent=json.write(List.of(knowledge.hydrateRequests,knowledge.calculateRequests));
        assertThat(sent).doesNotContain("张三样本").doesNotContain("13800000000").doesNotContain("HR-0099").doesNotContain("E30");
    }

    @Test void crossEncounterAndUnsupportedCalculatorAreRejected() {
        assertThatThrownBy(()->service.assess(31L,request(List.of(code("I48.000","心房颤动")),"",null,List.of())))
                .isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.code()).isEqualTo("CLINICAL_SCORE_ENCOUNTER_NOT_ACCESSIBLE"));
        assertThatThrownBy(()->service.calculate(30L,new ClinicalScoreCalculateRequest("wells_pe",Map.of(),null)))
                .isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.code()).isEqualTo("CLINICAL_SCORE_CALCULATOR_UNSUPPORTED"));
        assertThatThrownBy(()->service.calculate(30L,new ClinicalScoreCalculateRequest(CENTOR,Map.of("unknown",true),null)))
                .isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.code()).isEqualTo("CLINICAL_SCORE_ITEMS_INVALID"));
    }

    @Test void calculatePassesBoundaryValuesThroughAndMapsConclusions() {
        var items=new HashMap<String,Object>(Map.of("age",65,"sbp",160,"renal_disease",false,"liver_disease",false,"stroke_history",false,
                "bleeding_history",false,"labile_inr",false,"drugs",false,"alcohol",false));
        var bled=service.calculate(30L,new ClinicalScoreCalculateRequest(HAS_BLED,items,true));
        assertThat(knowledge.calculateRequests.getLast()).containsEntry("age",65).containsEntry("sbp",160);
        assertThat(bled.status()).isEqualTo("COMPLETE");assertThat(bled.anticoagulated()).isTrue();
        var centor=service.calculate(30L,new ClinicalScoreCalculateRequest(CENTOR,Map.of("tonsil_exudate",true,"tender_cervical_nodes",true,
                "fever",true,"no_cough",false,"age",30),null));
        assertThat(centor.score()).isEqualTo(3);assertThat(centor.conclusion()).startsWith("建议咽拭子 A 族链球菌快速抗原检测");
        assertThat(knowledge.calculateRequests.getLast()).containsEntry("no_cough",false);
        var crb=service.calculate(30L,new ClinicalScoreCalculateRequest(CRB_65,Map.of("confusion",false,"rr",22,"sbp",120,"dbp",80,"age",70),null));
        assertThat(crb.score()).isEqualTo(1);assertThat(crb.conclusion()).isEqualTo("中危：建议住院或严格随访下院外治疗");assertThat(crb.autoExpand()).isTrue();
    }

    @Test void feedbackIsIdempotentPerCommandAndBoundToTheEncounterRun() {
        var input=mapper.readTree("{\"encounterId\":\"30\"}");
        var run=new DecisionRun(70L,"CLINICAL_SCORES","RULE","COMPUTED",Instant.now(),"c",null,null,"v","h",1,null,false,false,false,
                "MANUAL_REVIEW",null,input,null,List.of(CHA2DS2_VA,HAS_BLED),List.of(),null);
        when(runs.find(c,70L)).thenReturn(Optional.of(run));
        var request=new ClinicalScoreFeedbackRequest("cmd-1",CHA2DS2_VA,Map.of("age",72,"htn",true),List.of("htn"),3,true,"PATIENT_REFUSED",null);
        when(store.replay(c,"cmd-1")).thenReturn(Optional.empty());
        var saved=service.feedback(30L,70L,request);
        verify(store).append(eq(c),eq("cmd-1"),anyString(),eq(saved));
        assertThat(saved.noAnticoagulationReason()).isEqualTo("PATIENT_REFUSED");assertThat(saved.modifiedItems()).containsExactly("htn");
        String hash=ClinicalScoreService.hash(json.write(request));
        when(store.replay(c,"cmd-1")).thenReturn(Optional.of(new ClinicalScoreStore.StoredFeedback(hash,saved)));
        assertThat(service.feedback(30L,70L,request)).isEqualTo(saved);
        verify(store,times(1)).append(any(),any(),any(),any());
        var changed=new ClinicalScoreFeedbackRequest("cmd-1",CHA2DS2_VA,Map.of("age",72),List.of(),2,true,null,null);
        assertThatThrownBy(()->service.feedback(30L,70L,changed))
                .isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.code()).isEqualTo("CLINICAL_SCORE_COMMAND_CONFLICT"));
        assertThatThrownBy(()->service.feedback(30L,71L,request))
                .isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.code()).isEqualTo("CLINICAL_SCORE_RUN_NOT_FOUND"));
        when(encounters.requireAccessible(32L)).thenReturn(new EncounterDirectory.EncounterSnapshot(32L,1L,99L,10L,11L,"E32","doctor","IN_PROGRESS",0,"全科",encounterTime));
        assertThatThrownBy(()->service.feedback(32L,70L,new ClinicalScoreFeedbackRequest("cmd-2",CHA2DS2_VA,Map.of(),List.of(),null,false,null,null)))
                .isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.code()).isEqualTo("CLINICAL_SCORE_RUN_NOT_FOUND"));
        assertThatThrownBy(()->service.feedback(30L,70L,new ClinicalScoreFeedbackRequest("cmd-3",HAS_BLED,Map.of(),List.of(),null,false,"PATIENT_REFUSED",null)))
                .isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.code()).isEqualTo("CLINICAL_SCORE_FEEDBACK_INVALID"));
    }
}
