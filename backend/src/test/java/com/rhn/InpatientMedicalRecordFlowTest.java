package com.rhn;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class InpatientMedicalRecordFlowTest extends RhnIntegrationTestSupport {
    private static final String RESIDENT = "362387869790213";
    private static final String BED = "362387869898512";

    @Autowired
    JdbcTemplate jdbc;

    @Test
    void canvas_editor_inpatient_document_is_versioned_and_signed_by_shared_clinical_document_foundation()
            throws Exception {
        String encounterId = admit("TEST-INPATIENT-EMR-ADMIT");
        clearDocumentsOfType(encounterId, "INPATIENT_ADMISSION_RECORD");

        String document = mockMvc.perform(post("/api/clinical-documents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s",
                                  "encounterId":"%s",
                                  "organizationId":"%s",
                                  "departmentId":"%s",
                                  "documentType":"INPATIENT_ADMISSION_RECORD",
                                  "title":"住院模板测试居民 入院记录",
                                  "contentSchema":"RHN.CANVAS_EDITOR_DOCUMENT.V1",
                                  "content":{
                                    "editorVersion":"0.9.133",
                                    "templateId":"rhn-inpatient-admission",
                                    "templateVersion":"1.0.0",
                                    "editorData":{"main":[{"value":"主诉：反复咳嗽伴气促"}]},
                                    "plainText":"主诉：反复咳嗽伴气促",
                                    "structuredValues":{}
                                  },
                                  "changeReason":"创建入院记录"
                                }
                                """.formatted(RESIDENT, encounterId, ORGANIZATION, DEPARTMENT)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("DRAFT"))
                .andExpect(jsonPath("$.content.templateId").value("rhn-inpatient-admission"))
                .andExpect(jsonPath("$.history[0].integrityEvidenceId").isNotEmpty())
                .andReturn().getResponse().getContentAsString();
        String documentId = json(document).get("id").asString();

        mockMvc.perform(put("/api/clinical-documents/{documentId}/draft", documentId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "expectedCurrentVersion":1,
                                  "contentSchema":"RHN.CANVAS_EDITOR_DOCUMENT.V1",
                                  "content":{
                                    "editorVersion":"0.9.133",
                                    "templateId":"rhn-inpatient-admission",
                                    "templateVersion":"1.0.0",
                                    "editorData":{"main":[{"value":"主诉：反复咳嗽伴气促3天"}]},
                                    "plainText":"主诉：反复咳嗽伴气促3天",
                                    "structuredValues":{"chiefComplaint":"反复咳嗽伴气促3天"}
                                  },
                                  "changeReason":"完善入院记录"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.currentVersion").value(2));

        mockMvc.perform(post("/api/clinical-documents/{documentId}/sign", documentId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedCurrentVersion\":2,\"signatureMeaning\":\"AUTHOR\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("SIGNED"))
                .andExpect(jsonPath("$.history[0].signatureEvidenceId").isNotEmpty());

        mockMvc.perform(get("/api/clinical-documents").with(rhnWorkContext())
                        .queryParam("encounterId", encounterId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].documentType").value("INPATIENT_ADMISSION_RECORD"))
                .andExpect(jsonPath("$[0].content.plainText").value("主诉：反复咳嗽伴气促3天"))
                .andExpect(jsonPath("$[0].history.length()").value(2));
    }

    @Test
    void inpatient_document_types_are_served_from_the_shared_catalog() throws Exception {
        mockMvc.perform(get("/api/clinical-documents/types").with(rhnWorkContext())
                        .queryParam("careSetting", "INPATIENT"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(18))
                .andExpect(jsonPath("$[0].code").value("INPATIENT_ADMISSION_RECORD"))
                .andExpect(jsonPath("$[0].reviewLevel").value("ATTENDING"))
                .andExpect(jsonPath("$[0].minSignLevel").value("NONE"))
                .andExpect(jsonPath("$[0].selectable").value(true))
                .andExpect(jsonPath("$[0].multiInstance").value(false))
                .andExpect(jsonPath("$[0].sections[0].fields[0].id").value("chiefComplaint"))
                .andExpect(jsonPath("$[?(@.code=='INPATIENT_DAILY_PROGRESS_NOTE')].multiInstance").value(true))
                .andExpect(jsonPath("$[?(@.code=='INPATIENT_SUPERIOR_ROUND_NOTE')].minSignLevel").value("ATTENDING"))
                .andExpect(jsonPath("$[?(@.code=='INPATIENT_DIFFICULT_CASE_DISCUSSION')].reviewLevel").value("CHIEF"))
                .andExpect(jsonPath("$[?(@.code=='INPATIENT_HANDOFF_OUT_NOTE')].multiInstance").value(true))
                .andExpect(jsonPath("$[?(@.code=='INPATIENT_HANDOFF_IN_NOTE')].multiInstance").value(true))
                .andExpect(jsonPath("$[?(@.code=='INPATIENT_TRANSFER_OUT_NOTE')].multiInstance").value(true))
                .andExpect(jsonPath("$[?(@.code=='INPATIENT_TRANSFER_IN_NOTE')].multiInstance").value(true))
                .andExpect(jsonPath("$[?(@.code=='INPATIENT_TRANSFER_NOTE')].selectable").value(false))
                .andExpect(jsonPath("$[?(@.code=='INPATIENT_ADMISSION_DEATH_24H')].multiInstance").value(false))
                .andExpect(jsonPath("$[?(@.code=='INPATIENT_DISCHARGE_RECORD')].requiredForDischarge").value(true))
                .andExpect(jsonPath("$[?(@.code=='INPATIENT_DEATH_DISCUSSION')].reviewLevel").value("CHIEF"));
        mockMvc.perform(get("/api/clinical-documents/types").with(rhnWorkContext())
                        .queryParam("careSetting", "UNKNOWN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void senior_physician_countersigns_a_signed_document_and_the_review_becomes_satisfied() throws Exception {
        clearDoctorQualification();
        String documentId = signedDocument("INPATIENT_ADMISSION_RECORD", "TEST-INPATIENT-EMR-REVIEW");

        mockMvc.perform(get("/api/clinical-documents/{documentId}", documentId).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.review.requiredLevel").value("ATTENDING"))
                .andExpect(jsonPath("$.review.state").value("PENDING"))
                .andExpect(jsonPath("$.signatures.length()").value(1))
                .andExpect(jsonPath("$.signatures[0].meaning").value("AUTHOR"));

        mockMvc.perform(countersign(documentId, 1))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DOCUMENT_COUNTERSIGN_SELF"));

        // The suite has one login, so the author is rewritten to stand in for a junior colleague.
        jdbc.update("update RHN_VIS_CLIN_DOC_VER set ID_USER_SIGNED = 'junior-doctor' where ID_CLIN_DOC = ?",
                Long.valueOf(documentId));
        jdbc.update("update RHN_VIS_CLIN_DOC_SIGN set ID_USER_SIGNED = 'junior-doctor' where ID_CLIN_DOC = ?",
                Long.valueOf(documentId));

        mockMvc.perform(countersign(documentId, 1))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("DOCUMENT_COUNTERSIGN_TITLE_REQUIRED"));

        registerTitle("ATTENDING_PHYSICIAN");
        mockMvc.perform(countersign(documentId, 2))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DOCUMENT_VERSION_CONFLICT"));
        mockMvc.perform(countersign(documentId, 1))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("SIGNED"))
                .andExpect(jsonPath("$.review.state").value("SATISFIED"))
                .andExpect(jsonPath("$.signatures.length()").value(2))
                .andExpect(jsonPath("$.signatures[1].meaning").value("ATTENDING_REVIEW"))
                .andExpect(jsonPath("$.signatures[1].sdProfessionalTitle").value("ATTENDING_PHYSICIAN"))
                .andExpect(jsonPath("$.signatures[1].sdProfessionalTitleText").value("主治医师"))
                .andExpect(jsonPath("$.signatures[1].signatureEvidenceId").isNotEmpty());
        mockMvc.perform(countersign(documentId, 1))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DOCUMENT_ALREADY_COUNTERSIGNED"));
    }

    @Test
    void review_follows_the_document_type_and_the_author_title() throws Exception {
        String encounterId = admit("TEST-INPATIENT-EMR-DRAFT");
        clearDocumentsOfType(encounterId, "INPATIENT_DEATH_DISCUSSION");
        String draft = createDocument(encounterId, "INPATIENT_DEATH_DISCUSSION", "TEST-DRAFT");
        mockMvc.perform(get("/api/clinical-documents/{documentId}", draft).with(rhnWorkContext()))
                .andExpect(jsonPath("$.review.requiredLevel").value("CHIEF"))
                .andExpect(jsonPath("$.review.state").value("AWAITING_SIGNATURE"));
        mockMvc.perform(countersign(draft, 1))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DOCUMENT_NOT_COUNTERSIGNABLE"));

        // An attending physician signing their own admission record already meets the expected review level.
        registerTitle("ATTENDING_PHYSICIAN");
        String admission = signedDocument("INPATIENT_ADMISSION_RECORD", "TEST-INPATIENT-EMR-SENIOR");
        mockMvc.perform(get("/api/clinical-documents/{documentId}", admission).with(rhnWorkContext()))
                .andExpect(jsonPath("$.review.state").value("SATISFIED"))
                .andExpect(jsonPath("$.signatures[0].sdProfessionalTitle").value("ATTENDING_PHYSICIAN"));

        String progress = signedDocument("INPATIENT_FIRST_PROGRESS_NOTE", "TEST-INPATIENT-EMR-PROGRESS");
        mockMvc.perform(get("/api/clinical-documents/{documentId}", progress).with(rhnWorkContext()))
                .andExpect(jsonPath("$.review.requiredLevel").value("NONE"))
                .andExpect(jsonPath("$.review.state").value("NOT_REQUIRED"));
    }

    @Test
    void single_instance_document_rejects_second_creation_even_with_custom_instance_key() throws Exception {
        String encounterId = admit("TEST-INPATIENT-EMR-SINGLE");
        clearDocumentsOfType(encounterId, "INPATIENT_DEATH_RECORD");
        createDocument(encounterId, "INPATIENT_DEATH_RECORD", "DEATH-1");

        mockMvc.perform(post("/api/clinical-documents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s",
                                  "encounterId":"%s",
                                  "organizationId":"%s",
                                  "departmentId":"%s",
                                  "documentType":"INPATIENT_DEATH_RECORD",
                                  "instanceKey":"DEATH-2",
                                  "title":"住院模板测试居民 死亡记录",
                                  "contentSchema":"RHN.CANVAS_EDITOR_DOCUMENT.V1",
                                  "content":{"editorData":{"main":[{"value":"重复创建"}]},"plainText":"重复创建","structuredValues":{}},
                                  "changeReason":"尝试重复创建单实例文书"
                                }
                                """.formatted(RESIDENT, encounterId, ORGANIZATION, DEPARTMENT)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DOCUMENT_SINGLE_INSTANCE_EXISTS"));
    }

    @Test
    void superior_round_note_requires_attending_or_higher_title_to_sign() throws Exception {
        String encounterId = admit("TEST-INPATIENT-EMR-SIGN-TITLE");
        String documentId = createDocument(encounterId, "INPATIENT_SUPERIOR_ROUND_NOTE", "ROUND-TITLE-CHECK");

        clearDoctorQualification();
        mockMvc.perform(post("/api/clinical-documents/{documentId}/sign", documentId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedCurrentVersion\":1,\"signatureMeaning\":\"AUTHOR\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("DOCUMENT_SIGN_TITLE_REQUIRED"));

        registerTitle("RESIDENT_PHYSICIAN");
        mockMvc.perform(post("/api/clinical-documents/{documentId}/sign", documentId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedCurrentVersion\":1,\"signatureMeaning\":\"AUTHOR\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("DOCUMENT_SIGN_TITLE_REQUIRED"));

        registerTitle("ATTENDING_PHYSICIAN");
        mockMvc.perform(post("/api/clinical-documents/{documentId}/sign", documentId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedCurrentVersion\":1,\"signatureMeaning\":\"AUTHOR\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("SIGNED"))
                .andExpect(jsonPath("$.review.state").value("SATISFIED"));
    }

    private org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder countersign(
            String documentId, int version) {
        return post("/api/clinical-documents/{documentId}/countersign", documentId).with(rhnWorkContext())
                .contentType(MediaType.APPLICATION_JSON).content("{\"expectedCurrentVersion\":" + version + "}");
    }

    private void registerTitle(String title) throws Exception {
        Long practitionerId = jdbc.queryForObject(
                "select ID_PRACT from RHN_SYS_USER_ACCT where CD_USRNM = 'doctor'", Long.class);
        // Tests in this class share one database, so the title may already be registered by an earlier test.
        var current = json(mockMvc.perform(get("/api/platform/practitioners/{id}/qualification", practitionerId)
                .with(rhnWorkContext())).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        String revision = current.get("registered").asBoolean() ? current.get("revision").asString() : "null";
        mockMvc.perform(put("/api/platform/practitioners/{id}/qualification", practitionerId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"expectedRevision":%s,"sdProfessionalTitle":"%s","sdPracticeCategory":"CLINICAL",
                                 "prescribing":true,"narcoticPrescribing":false}
                                """.formatted(revision, title)))
                .andExpect(status().isOk());
    }

    private void clearDoctorQualification() {
        Long practitionerId = jdbc.queryForObject(
                "select ID_PRACT from RHN_SYS_USER_ACCT where CD_USRNM = 'doctor'", Long.class);
        jdbc.update("delete from RHN_SYS_PRACT_QUALIF where ID_PRACT = ?", practitionerId);
    }

    private void clearDocumentsOfType(String encounterId, String documentType) {
        var ids = jdbc.queryForList(
                "select ID_CLIN_DOC from RHN_VIS_CLIN_DOC where ID_ENC = ? and SD_DOC_TYPE = ?",
                Long.class, Long.valueOf(encounterId), documentType);
        for (Long id : ids) {
            jdbc.update("delete from RHN_VIS_CLIN_DOC_SIGN where ID_CLIN_DOC = ?", id);
            jdbc.update("delete from RHN_VIS_CLIN_DOC_VER where ID_CLIN_DOC = ?", id);
            jdbc.update("delete from RHN_VIS_CLIN_DOC where ID_CLIN_DOC = ?", id);
        }
    }

    private String signedDocument(String documentType, String commandCode) throws Exception {
        String encounterId = admit(commandCode);
        clearDocumentsOfType(encounterId, documentType);
        String documentId = createDocument(encounterId, documentType, commandCode);
        mockMvc.perform(post("/api/clinical-documents/{documentId}/sign", documentId).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedCurrentVersion\":1,\"signatureMeaning\":\"AUTHOR\"}"))
                .andExpect(status().isOk());
        return documentId;
    }

    /** Tests in this class share one database, and the test bed can only be occupied once. */
    private String admit(String commandCode) throws Exception {
        var existing = jdbc.queryForList(
                "select ID_ENC from RHN_VIS_ENC where ID_PAT = ? and SD_ENC_CLASS = 'INPATIENT' order by DT_REGD desc",
                Long.class, Long.valueOf(RESIDENT));
        if (!existing.isEmpty()) return existing.get(0).toString();
        String episode = mockMvc.perform(post("/api/inpatient/admissions").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s",
                                  "admissionDepartmentId":"362387869899001","wardId":"362387869898510","bedId":"%s",
                                  "admissionTypeCode":"GENERAL",
                                  "admissionSourceCode":"OUTPATIENT",
                                  "admissionReason":"反复咳嗽伴气促",
                                  "nursingLevelCode":"LEVEL_III",
                                  "dietCode":"NORMAL",
                                  "admissionMethodCode":"WALKING","conditionCode":"GENERAL","paymentMethodCode":"SELF_PAY","commandCode":"%s"
                                }
                                """.formatted(RESIDENT, BED, commandCode)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return json(episode).get("encounterId").asString();
    }

    private String createDocument(String encounterId, String documentType, String instanceKey) throws Exception {
        String document = mockMvc.perform(post("/api/clinical-documents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s",
                                  "encounterId":"%s",
                                  "organizationId":"%s",
                                  "departmentId":"%s",
                                  "documentType":"%s",
                                  "instanceKey":"%s",
                                  "title":"住院模板测试居民 文书",
                                  "contentSchema":"RHN.CANVAS_EDITOR_DOCUMENT.V1",
                                  "content":{"editorData":{"main":[{"value":"正文"}]},"plainText":"正文","structuredValues":{}},
                                  "changeReason":"创建文书"
                                }
                                """.formatted(RESIDENT, encounterId, ORGANIZATION, DEPARTMENT, documentType, instanceKey)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return json(document).get("id").asString();
    }
}
