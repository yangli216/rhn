package com.rhn;

import com.rhn.ai.application.*;
import org.junit.jupiter.api.*;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import tools.jackson.databind.JsonNode;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ClinicalScoreDecisionTest extends RhnIntegrationTestSupport {
    @MockitoBean ClinicalKnowledgeGateway knowledge;
    @MockitoBean ClinicalAiRuntimePolicy policy;
    @Autowired JdbcTemplate jdbc;

    @BeforeEach void setup() {
        when(policy.text(anyLong(),anyString(),anyString())).thenAnswer(a->a.getArgument(2));
        when(policy.number(anyLong(),anyString(),anyLong())).thenAnswer(a->a.getArgument(2));
        when(policy.booleanValue(anyLong(),anyString(),anyBoolean())).thenAnswer(a->a.getArgument(2));
        var runtime=mock(ClinicalAssistantSettings.class);
        when(runtime.knowledgeAvailable()).thenReturn(true);when(runtime.availableFor(any())).thenReturn(true);
        when(runtime.mode()).thenReturn(ClinicalAssistantSettings.Mode.LOCAL_ASSIST);
        when(policy.current(any())).thenReturn(runtime);
        when(knowledge.hydrateCalculator(anyString(),anyMap(),any())).thenReturn(new ClinicalKnowledgeGateway.CalculatorHydration(Map.of(
                "htn",new ClinicalKnowledgeGateway.CalculatorEvidence(true,"KEYWORD","高血压","高血压10年","medicalHistory"))));
        when(knowledge.calculate(anyString(),anyMap(),any())).thenReturn(new ClinicalKnowledgeGateway.CalculatorResult(
                2,"HIGH",true,List.of(),Map.of(),List.of(),false));
    }

    @Test void assessesPersistsDeidentifiedRunAndRecordsIdempotentFeedbackVisibleInObservation() throws Exception {
        String encounter=encounter();
        var result=assess(encounter);
        assertThat(result.path("scores")).hasSize(2);
        var cha=result.path("scores").path(0);
        assertThat(cha.path("calculator").asString()).isEqualTo("cha2ds2_va");
        assertThat(cha.path("status").asString()).isEqualTo("COMPLETE");
        assertThat(cha.path("conclusion").asString()).isEqualTo("推荐口服抗凝（Ⅰ类）");
        assertThat(cha.path("autoExpand").asBoolean()).isTrue();
        assertThat(cha.path("recordLine").asString()).startsWith("【临床评分】CHA2DS2-VA 2分");
        assertThat(cha.path("items").findValues("key").stream().map(JsonNode::asString)).contains("htn","age","stroke");
        String run=result.path("runId").asString();
        String snapshot=jdbc.queryForObject("select JSON_RUN from RHN_AUD_AI_DCSN_RUN where ID_RUN=?",String.class,Long.valueOf(run));
        assertThat(snapshot).contains("CLINICAL_SCORES").contains("高血压10年").doesNotContain("合成评分样本").doesNotContain("13900000000");
        assertThat(jdbc.queryForObject("select SD_MODE from RHN_AUD_AI_DCSN_RUN where ID_RUN=?",String.class,Long.valueOf(run))).isEqualTo("RULE");
        // Rule calculation: no model, no baseline, so it is not comparable and never waits in the review queue.
        assertThat(jdbc.queryForObject("select SD_COMPARE from RHN_AUD_AI_DCSN_RUN where ID_RUN=?",String.class,Long.valueOf(run))).isEqualTo("NOT_APPLICABLE");

        @SuppressWarnings("unchecked") ArgumentCaptor<Map<String,Object>> patient=ArgumentCaptor.forClass(Map.class);
        verify(knowledge,atLeastOnce()).hydrateCalculator(anyString(),patient.capture(),any());
        @SuppressWarnings("unchecked") ArgumentCaptor<Map<String,Object>> params=ArgumentCaptor.forClass(Map.class);
        verify(knowledge,atLeastOnce()).calculate(anyString(),params.capture(),any());
        String sent=objectMapper.writeValueAsString(List.of(patient.getAllValues(),params.getAllValues()));
        assertThat(sent).doesNotContain("合成评分样本").doesNotContain("13900000000").doesNotContain("父亲").contains("高血压10年");

        String body="""
                {"commandId":"score-cmd-1","calculator":"cha2ds2_va","finalItems":{"age":72,"htn":true,"chf":false},
                 "modifiedItems":["chf"],"finalScore":2,"writtenToRecord":true,"noAnticoagulationReason":"PATIENT_REFUSED","reasonNote":"患者拒绝"}
                """;
        var saved=feedback(encounter,run,body,200);
        assertThat(saved.path("writtenToRecord").asBoolean()).isTrue();
        feedback(encounter,run,body,200);
        assertThat(jdbc.queryForObject("select count(*) from RHN_AUD_AI_SCORE_FB where ID_RUN=?",Integer.class,Long.valueOf(run))).isEqualTo(1);
        var conflict=feedback(encounter,run,body.replace("\"finalScore\":2","\"finalScore\":3"),409);
        assertThat(conflict.path("code").asString()).isEqualTo("CLINICAL_SCORE_COMMAND_CONFLICT");

        var detail=json(mockMvc.perform(get("/api/ai/administration/decision-observations/{id}",run).with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(detail.path("run").path("scene").asString()).isEqualTo("CLINICAL_SCORES");
        assertThat(detail.path("run").path("answers").path(0).path("items").isArray()).isTrue();
        assertThat(detail.path("clinicalScoreFeedback")).hasSize(1);
        assertThat(detail.path("clinicalScoreFeedback").path(0).path("modifiedItems").path(0).asString()).isEqualTo("chf");
        assertThat(detail.path("clinicalScoreFeedback").path(0).path("noAnticoagulationReason").asString()).isEqualTo("PATIENT_REFUSED");
        mockMvc.perform(get("/api/ai/administration/decision-observations").param("scene","CLINICAL_SCORES").param("mode","RULE")
                .param("outcome","COMPUTED").with(rhnWorkContext())).andExpect(status().isOk())
                .andExpect(jsonPath("$.records.content[0].scene").value("CLINICAL_SCORES"))
                .andExpect(jsonPath("$.records.content[0].comparison").value("NOT_APPLICABLE"))
                .andExpect(jsonPath("$.statistics.reviewPending").value(0));

        String other=encounter();
        var crossRun=feedback(other,run,body.replace("score-cmd-1","score-cmd-2"),404);
        assertThat(crossRun.path("code").asString()).isEqualTo("CLINICAL_SCORE_RUN_NOT_FOUND");
    }

    @Test void knowledgeFailureStillAnswersWithUnavailableCardsAndUnsupportedCalculatorIsRejected() throws Exception {
        String encounter=encounter();
        when(knowledge.hydrateCalculator(anyString(),anyMap(),any())).thenThrow(new ClinicalAiModelException("timeout"));
        var result=assess(encounter);
        assertThat(result.path("scores")).allSatisfy(s->{
            assertThat(s.path("status").asString()).isEqualTo("UNAVAILABLE");assertThat(s.path("recordLine").isNull()).isTrue();});
        mockMvc.perform(post(root(encounter)+"/calculate").with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"calculator\":\"wells_pe\",\"items\":{}}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("CLINICAL_SCORE_CALCULATOR_UNSUPPORTED"));
        mockMvc.perform(post(root(encounter)+"/calculate").with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"calculator\":\"crb_65\",\"items\":{\"confusion\":false,\"rr\":20,\"sbp\":120,\"dbp\":80,\"age\":40}}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.calculator").value("crb_65")).andExpect(jsonPath("$.status").value("COMPLETE"));
        var none=json(mockMvc.perform(post(root(encounter)).with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"diagnoses\":[{\"code\":\"I10\",\"name\":\"高血压\"}]}")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(none.path("scores")).isEmpty();assertThat(none.path("runId").isNull()).isTrue();
    }

    @Test void runtimeContractExposesClinicalScoreSchemas() throws Exception {
        String document=mockMvc.perform(get("/v3/api-docs")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var schemas=json(document).path("components").path("schemas");
        assertThat(schemas.has("ClinicalScoreCard")).isTrue();
        assertThat(schemas.has("ClinicalScoreFeedbackRequest")).isTrue();
        assertThat(schemas.path("DecisionDetail").path("properties").has("clinicalScoreFeedback")).isTrue();
    }

    private JsonNode assess(String id) throws Exception {
        return json(mockMvc.perform(post(root(id)).with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                {"diagnoses":[{"code":"I48.000","name":"心房颤动"}],
                 "sections":{"chiefComplaint":"心悸","medicalHistory":"高血压10年，父亲脑梗死"},
                 "vitals":{"systolic":150,"diastolic":90,"heartRate":96},
                 "currentMedications":[]}
                """)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }
    private JsonNode feedback(String id,String run,String body,int status) throws Exception {
        return json(mockMvc.perform(post(root(id)+"/"+run+"/feedback").with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().is(status)).andReturn().getResponse().getContentAsString());
    }
    private String root(String id) {return "/api/ai/clinical-assistant/encounters/"+id+"/clinical-scores";}
    private String encounter() throws Exception {
        String resident=json(mockMvc.perform(post("/api/residents").with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"fullName\":\"合成评分样本\",\"gender\":\"2\",\"birthDate\":\"1954-01-01\",\"phone\":\"13900000000\",\"identifiers\":[{\"system\":\"9\",\"value\":\""+UUID.randomUUID()+"\",\"useType\":\"SECONDARY\"}]}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("id").asString();
        String id=json(mockMvc.perform(post("/api/encounters").with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"residentId\":\""+resident+"\",\"organizationId\":\""+ORGANIZATION+"\",\"departmentId\":\""+DEPARTMENT+"\",\"idempotencyCode\":\""+UUID.randomUUID()+"\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("id").asString();
        mockMvc.perform(verifiedEncounterStart(id)).andExpect(status().isOk());return id;
    }
}
