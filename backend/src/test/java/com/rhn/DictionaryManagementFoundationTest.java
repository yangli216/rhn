package com.rhn;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.context.annotation.Import;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Import(DictionaryManagementFoundationTest.DictionaryTranslationTestController.class)
class DictionaryManagementFoundationTest extends RhnIntegrationTestSupport {
    private static final String OTHER_TENANT = "362387869790210";
    private static final String PLATFORM_CATEGORY = "9223372036854775807";
    private static final String TENANT_CATEGORY = "9223009648984985598";

    @Test
    void dictionary_self_enums_are_read_only_complete_and_reserved_from_ordinary_dictionaries() throws Exception {
        mockMvc.perform(get("/api/platform/dictionaries/system-enums").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(138))
                .andExpect(jsonPath("$[0].code").value("DICT_SCOPE_TYPE"))
                .andExpect(jsonPath("$[0].items[0].code").value("PLATFORM"))
                .andExpect(jsonPath("$[0].items[1].code").value("TENANT"))
                .andExpect(jsonPath("$[1].code").value("DICT_STATUS"))
                .andExpect(jsonPath("$[2].code").value("DICT_CATEGORY_STATUS"))
                .andExpect(jsonPath("$[3].code").value("DICT_ITEM_STATUS"))
                .andExpect(jsonPath("$[4].code").value("DICT_CHANGE_TYPE"))
                .andExpect(jsonPath("$[4].items.length()").value(20))
                .andExpect(jsonPath("$[5].code").value("DICT_CHANGE_TARGET_TYPE"))
                .andExpect(jsonPath("$[6].code").value("DICT_ATTR_DATA_TYPE"))
                .andExpect(jsonPath("$[10].code").value("PARAM_SCOPE_TYPE"))
                .andExpect(jsonPath("$[17].code").value("PARAM_VALUE_MODE"))
                .andExpect(jsonPath("$[19].code").value("PARAM_CHANGE_TARGET_TYPE"))
                .andExpect(jsonPath("$[28].code").value("SC_SCHEDULE_MANAGEMENT_MODE"))
                .andExpect(jsonPath("$[29].code").value("SC_REGISTRATION_SCOPE"))
                .andExpect(jsonPath("$[30].code").value("SC_PRESCRIPTION_REVIEW_MODE"))
                .andExpect(jsonPath("$[35].code").value("SC_QUOTA_MODE"))
                .andExpect(jsonPath("$[36].code").value("SC_VISIT_TYPE"))
                .andExpect(jsonPath("$[37].code").value("SC_REGISTRATION_SOURCE"))
                .andExpect(jsonPath("$[38].code").value("SC_RECEPTION_STATUS"))
                .andExpect(jsonPath("$[39].code").value("SC_APPOINTMENT_STATUS"))
                .andExpect(jsonPath("$[40].code").value("SC_APPOINTMENT_SOURCE"))
                .andExpect(jsonPath("$[41].code").value("SC_CLINIC_LEVEL"))
                .andExpect(jsonPath("$[42].code").value("MASTER_DATA_SEARCH_INPUT_MODE"))
                .andExpect(jsonPath("$[43].code").value("MASTER_DATA_SEARCH_MATCH_MODE"))
                .andExpect(jsonPath("$[46].code").value("RESIDENT_GENDER"))
                .andExpect(jsonPath("$[47].code").value("BED_DISPLAY_STATUS"))
                .andExpect(jsonPath("$[?(@.code == 'MED_SAFETY_DECISION')].items.length()").value(5))
                .andExpect(jsonPath("$[?(@.code == 'SUP_DISPENSE_TASK_STATUS')].items.length()").value(11))
                .andExpect(jsonPath("$[?(@.code == 'BIL_INPATIENT_COST_LINE_STATUS')].items.length()").value(4))
                .andExpect(jsonPath("$[?(@.code == 'SUP_WARD_DELIVERY_DISCREPANCY')].items.length()").value(4))
                .andExpect(jsonPath("$[?(@.code == 'BIL_TENDER_TYPE')].items.length()").value(11))
                .andExpect(jsonPath("$[?(@.code == 'BIL_RECON_TASK_STATUS')].items.length()").value(8))
                .andExpect(jsonPath("$[?(@.code == 'BIL_RECON_CHANNEL_STATUS')].items.length()").value(4));

        mockMvc.perform(get("/api/platform/dictionaries/system-enums/DICT_CHANGE_TYPE").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("字典变更类型"))
                .andExpect(jsonPath("$.items[0].name").value("创建分类"))
                .andExpect(jsonPath("$.items[13].code").value("DISABLE_ITEM"))
                .andExpect(jsonPath("$.items[19].code").value("CLEAR_ITEM_ATTRIBUTE"));

        mockMvc.perform(get("/api/platform/dictionaries/system-enums/UNKNOWN_ENUM").with(rhn()))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("SYSTEM_ENUM_NOT_FOUND"));

        mockMvc.perform(get("/api/platform/dictionaries?query=ORG_TYPE").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].code").value("ORG_TYPE"))
                .andExpect(jsonPath("$[0].systemManaged").value(true))
                .andExpect(jsonPath("$[0].itemCount").value(9));

        mockMvc.perform(get("/api/platform/dictionaries?query=PARAM_SCOPE_TYPE").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].systemManaged").value(true))
                .andExpect(jsonPath("$[0].itemCount").value(8));

        mockMvc.perform(put("/api/platform/dictionaries/{id}", "362387869791012")
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"0","categoryId":"%s","name":"不可修改",
                                 "requestCode":"%s"}
                                """.formatted(PLATFORM_CATEGORY, requestCode())))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("SYSTEM_DICTIONARY_READ_ONLY"));

        mockMvc.perform(post("/api/platform/dictionaries")
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"scopeType":"PLATFORM","categoryId":"%s","code":"DICT_STATUS","name":"冲突字典",
                                 "requestCode":"%s"}
                                """.formatted(PLATFORM_CATEGORY, requestCode())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("DICTIONARY_CODE_RESERVED"));
    }

    @Test
    void tenant_dictionary_enforces_revision_idempotency_isolation_and_append_only_changes() throws Exception {
        String code = "TEST_VISIT_TYPE_" + UUID.randomUUID().toString().substring(0, 6).toUpperCase();
        String createRequest = requestCode();
        JsonNode created = json(mockMvc.perform(post("/api/platform/dictionaries")
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "scopeType":"TENANT",
                                  "categoryId":"%s",
                                  "code":"%s",
                                  "name":"就诊类型",
                                  "description":"普通枚举字典",
                                  "reason":"建立字典基线",
                                  "requestCode":"%s"
                                }
                                """.formatted(TENANT_CATEGORY, code, createRequest)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.revision").value(0))
                .andExpect(jsonPath("$.scopeCode").value("TENANT:" + TENANT))
                .andExpect(jsonPath("$.sdDictScopeType").value("TENANT"))
                .andExpect(jsonPath("$.sdDictScopeTypeText").value("租户私有"))
                .andExpect(jsonPath("$.sdDictStatus").value("ACTIVE"))
                .andExpect(jsonPath("$.sdDictStatusText").value("已启用"))
                .andReturn().getResponse().getContentAsString());
        String dictionaryId = created.get("id").asString();

        mockMvc.perform(post("/api/platform/dictionaries")
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"scopeType":"TENANT","categoryId":"%s","code":"%s","name":"重复字典",
                                 "requestCode":"%s"}
                                """.formatted(TENANT_CATEGORY, code, requestCode())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DICTIONARY_CODE_DUPLICATE"));

        String addItemRequest = requestCode();
        mockMvc.perform(post("/api/platform/dictionaries/{id}/items", dictionaryId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"0","code":"INITIAL","name":"初诊",
                                 "description":"首次就诊","sortOrder":10,"reason":"新增业务代码",
                                 "requestCode":"%s"}
                                """.formatted(addItemRequest)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.revision").value(1))
                .andExpect(jsonPath("$.items[0].code").value("INITIAL"));

        mockMvc.perform(post("/api/platform/dictionaries/{id}/items", dictionaryId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"0","code":"FOLLOW_UP","name":"复诊",
                                 "sortOrder":20,"requestCode":"%s"}
                                """.formatted(requestCode())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DICTIONARY_REVISION_CONFLICT"));

        mockMvc.perform(post("/api/platform/dictionaries/{id}/items", dictionaryId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"0","code":"IGNORED_ON_REPLAY","name":"重放",
                                 "sortOrder":99,"requestCode":"%s"}
                                """.formatted(addItemRequest)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.revision").value(1))
                .andExpect(jsonPath("$.items.length()").value(1));

        String itemId = json(mockMvc.perform(get("/api/platform/dictionaries/{id}", dictionaryId).with(rhn()))
                .andReturn().getResponse().getContentAsString()).get("items").get(0).get("id").asString();
        mockMvc.perform(post("/api/platform/dictionaries/{id}/items/{itemId}/disable", dictionaryId, itemId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"1","reason":"停止用于新业务",
                                 "requestCode":"%s"}
                                """.formatted(requestCode())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.revision").value(2))
                .andExpect(jsonPath("$.items[0].sdDictItemStatus").value("INACTIVE"))
                .andExpect(jsonPath("$.items[0].sdDictItemStatusText").value("已停用"));

        mockMvc.perform(get("/api/platform/dictionaries/{id}/changes", dictionaryId).with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$[0].sdDictChangeType").value("DISABLE_ITEM"))
                .andExpect(jsonPath("$[0].sdDictChangeTypeText").value("停用字典项"))
                .andExpect(jsonPath("$[0].sdDictChangeTargetType").value("ITEM"))
                .andExpect(jsonPath("$[0].sdDictChangeTargetTypeText").value("字典项"))
                .andExpect(jsonPath("$[0].before.status").value("ACTIVE"))
                .andExpect(jsonPath("$[0].after.status").value("INACTIVE"))
                .andExpect(jsonPath("$[1].sdDictChangeType").value("ADD_ITEM"))
                .andExpect(jsonPath("$[2].sdDictChangeType").value("CREATE_DICT"));

        mockMvc.perform(get("/api/platform/dictionaries/{id}", dictionaryId).with(rhn(OTHER_TENANT)))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("DICTIONARY_NOT_FOUND"));
    }

    @Test
    void platform_dictionary_is_visible_to_all_tenants_and_resolution_returns_only_active_items() throws Exception {
        String code = "TEST_PLATFORM_LEVEL_" + UUID.randomUUID().toString().substring(0, 6).toUpperCase();
        JsonNode created = json(mockMvc.perform(post("/api/platform/dictionaries")
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"scopeType":"PLATFORM","categoryId":"%s","code":"%s","name":"平台等级",
                                 "requestCode":"%s"}
                                """.formatted(PLATFORM_CATEGORY, code, requestCode())))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String dictionaryId = created.get("id").asString();

        mockMvc.perform(post("/api/platform/dictionaries/{id}/items", dictionaryId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"0","code":"NORMAL","name":"普通",
                                 "sortOrder":10,"requestCode":"%s"}
                                """.formatted(requestCode())))
                .andExpect(status().isCreated());

        mockMvc.perform(get("/api/platform/dictionaries/resolve/{code}", code).with(rhn(OTHER_TENANT)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].code").value("NORMAL"))
                .andExpect(jsonPath("$[0].name").value("普通"));
    }

    @Test
    void dictionary_items_support_parent_child_hierarchy_and_reject_cycles() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 6).toUpperCase();
        JsonNode created = json(mockMvc.perform(post("/api/platform/dictionaries")
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"scopeType":"TENANT","categoryId":"%s","code":"TEST_TREE_%s",
                                 "name":"树形测试字典","requestCode":"%s"}
                                """.formatted(TENANT_CATEGORY, suffix, requestCode())))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String dictionaryId = created.get("id").asString();

        JsonNode withRoot = json(mockMvc.perform(post("/api/platform/dictionaries/{id}/items", dictionaryId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"0","code":"ROOT","name":"根节点",
                                 "sortOrder":10,"requestCode":"%s"}
                                """.formatted(requestCode())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.items[0].parentItemId").doesNotExist())
                .andReturn().getResponse().getContentAsString());
        String rootId = withRoot.get("items").get(0).get("id").asString();

        JsonNode withChild = json(mockMvc.perform(post("/api/platform/dictionaries/{id}/items", dictionaryId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"1","parentItemId":"%s","code":"CHILD","name":"子节点",
                                 "sortOrder":20,"requestCode":"%s"}
                                """.formatted(rootId, requestCode())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.items[1].parentItemId").value(Long.parseLong(rootId)))
                .andExpect(jsonPath("$.items[1].parentItemCode").value("ROOT"))
                .andReturn().getResponse().getContentAsString());
        String childId = withChild.get("items").get(1).get("id").asString();

        mockMvc.perform(get("/api/platform/dictionaries/resolve/TEST_TREE_" + suffix).with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[1].code").value("CHILD"))
                .andExpect(jsonPath("$[1].parentCode").value("ROOT"));

        mockMvc.perform(put("/api/platform/dictionaries/{id}/items/{itemId}", dictionaryId, rootId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"2","parentItemId":"%s","name":"根节点",
                                 "sortOrder":10,"requestCode":"%s"}
                                """.formatted(childId, requestCode())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("DICTIONARY_ITEM_PARENT_CYCLE"));

        JsonNode withInactiveRoot = json(mockMvc.perform(post("/api/platform/dictionaries/{id}/items", dictionaryId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"2","code":"INACTIVE_ROOT","name":"停用根节点",
                                 "sortOrder":30,"requestCode":"%s"}
                                """.formatted(requestCode())))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String inactiveRootId = withInactiveRoot.get("items").get(2).get("id").asString();

        mockMvc.perform(post("/api/platform/dictionaries/{id}/items/{itemId}/disable", dictionaryId, inactiveRootId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"3","requestCode":"%s"}
                                """.formatted(requestCode())))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/platform/dictionaries/{id}/items", dictionaryId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"4","parentItemId":"%s","code":"ORPHAN","name":"不可达子项",
                                 "sortOrder":40,"requestCode":"%s"}
                                """.formatted(inactiveRootId, requestCode())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DICTIONARY_ITEM_PARENT_INACTIVE"));

        mockMvc.perform(put("/api/platform/dictionaries/{id}/items/{itemId}", dictionaryId, childId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"4","parentItemId":"%s","name":"子节点",
                                 "sortOrder":20,"requestCode":"%s"}
                                """.formatted(inactiveRootId, requestCode())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DICTIONARY_ITEM_PARENT_INACTIVE"));
    }

    @Test
    void dictionary_categories_support_tree_governance_dictionary_move_and_audit() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 6).toUpperCase();
        JsonNode root = json(mockMvc.perform(post("/api/platform/dictionaries/categories")
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"scopeType":"TENANT","code":"TEST_ROOT_%s","name":"业务分类",
                                 "description":"分类根节点","sortOrder":10,"reason":"建立分类",
                                 "requestCode":"%s"}
                                """.formatted(suffix, requestCode())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.revision").value(0))
                .andExpect(jsonPath("$.scopeCode").value("TENANT:" + TENANT))
                .andExpect(jsonPath("$.sdDictCategoryStatus").value("ACTIVE"))
                .andReturn().getResponse().getContentAsString());
        String rootId = root.get("id").asString();

        JsonNode child = json(mockMvc.perform(post("/api/platform/dictionaries/categories")
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"scopeType":"TENANT","parentId":"%s","code":"TEST_CHILD_%s",
                                 "name":"诊疗业务","sortOrder":20,"requestCode":"%s"}
                                """.formatted(rootId, suffix, requestCode())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.parentId").value(Long.parseLong(rootId)))
                .andReturn().getResponse().getContentAsString());
        String childId = child.get("id").asString();

        JsonNode dictionary = json(mockMvc.perform(post("/api/platform/dictionaries")
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"scopeType":"TENANT","categoryId":"%s","code":"TEST_CAT_DICT_%s",
                                 "name":"分类测试字典","requestCode":"%s"}
                                """.formatted(childId, suffix, requestCode())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.categoryId").value(Long.parseLong(childId)))
                .andExpect(jsonPath("$.categoryName").value("诊疗业务"))
                .andReturn().getResponse().getContentAsString());
        String dictionaryId = dictionary.get("id").asString();

        mockMvc.perform(get("/api/platform/dictionaries")
                        .param("categoryId", rootId).with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(dictionaryId))
                .andExpect(jsonPath("$[0].categoryId").value(childId));

        mockMvc.perform(put("/api/platform/dictionaries/{id}", dictionaryId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"0","categoryId":"%s","name":"分类测试字典",
                                 "reason":"调整归属分类","requestCode":"%s"}
                                """.formatted(rootId, requestCode())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.revision").value(1))
                .andExpect(jsonPath("$.categoryId").value(Long.parseLong(rootId)));

        mockMvc.perform(get("/api/platform/dictionaries/{id}/changes", dictionaryId).with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].sdDictChangeType").value("MOVE_DICT"))
                .andExpect(jsonPath("$[0].categoryId").value(Long.parseLong(rootId)))
                .andExpect(jsonPath("$[0].sdDictChangeTargetType").value("DICT"));

        mockMvc.perform(put("/api/platform/dictionaries/categories/{id}", rootId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"0","parentId":"%s","name":"业务分类",
                                 "sortOrder":10,"requestCode":"%s"}
                                """.formatted(childId, requestCode())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("DICTIONARY_CATEGORY_CYCLE"));

        mockMvc.perform(post("/api/platform/dictionaries/categories/{id}/disable", rootId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"0","reason":"校验占用约束","requestCode":"%s"}
                                """.formatted(requestCode())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DICTIONARY_CATEGORY_IN_USE"));

        mockMvc.perform(get("/api/platform/dictionaries/categories/{id}/changes", rootId).with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].sdDictChangeType").value("CREATE_CATEGORY"))
                .andExpect(jsonPath("$[0].sdDictChangeTargetType").value("CATEGORY"));
    }

    @Test
    void planned_dictionary_taxonomy_groups_the_platform_baseline_by_business_domain() throws Exception {
        mockMvc.perform(get("/api/platform/dictionaries/categories").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.code == 'PLATFORM_GOVERNANCE')].name").value("平台治理"))
                .andExpect(jsonPath("$[?(@.code == 'COMMON_DICTIONARIES')].dictionaryCount").value(4))
                .andExpect(jsonPath("$[?(@.code == 'PARAMETER_GOVERNANCE')].dictionaryCount").value(10))
                .andExpect(jsonPath("$[?(@.code == 'ORGANIZATION_GOVERNANCE')].dictionaryCount").value(13))
                .andExpect(jsonPath("$[?(@.code == 'DEPARTMENT_GOVERNANCE')].dictionaryCount").value(6))
                .andExpect(jsonPath("$[?(@.code == 'PERSONNEL_GOVERNANCE')].dictionaryCount").value(7))
                .andExpect(jsonPath("$[?(@.code == 'MASTER_DATA_GOVERNANCE')].dictionaryCount").value(6))
                .andExpect(jsonPath("$[?(@.code == 'CLINICAL_SERVICE')].dictionaryCount").value(6))
                .andExpect(jsonPath("$[?(@.code == 'MEDICATION')].dictionaryCount").value(6))
                .andExpect(jsonPath("$[?(@.code == 'PRODUCT_SUPPLY')].dictionaryCount").value(8))
                .andExpect(jsonPath("$[?(@.code == 'DIAGNOSTICS')].dictionaryCount").value(5));

        mockMvc.perform(get("/api/platform/dictionaries").param("query", "ORG_TYPE").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].categoryCode").value("ORGANIZATION_GOVERNANCE"));
        mockMvc.perform(get("/api/platform/dictionaries").param("query", "ORG_DEPARTMENT_TYPE").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].categoryCode").value("DEPARTMENT_GOVERNANCE"));
        mockMvc.perform(get("/api/platform/dictionaries").param("query", "PARAM_SCOPE_TYPE").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].categoryCode").value("PARAMETER_GOVERNANCE"));
        mockMvc.perform(get("/api/platform/dictionaries").param("query", "COMMON_YES_NO").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].categoryCode").value("COMMON_DICTIONARIES"))
                .andExpect(jsonPath("$[0].systemManaged").value(true))
                .andExpect(jsonPath("$[0].itemCount").value(2));
        mockMvc.perform(get("/api/platform/dictionaries").param("query", "BD_DOSE_FORM").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].categoryCode").value("MEDICATION"));

        mockMvc.perform(get("/api/platform/dictionaries")
                        .param("categoryId", "362387869840000").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(43));
        mockMvc.perform(get("/api/platform/dictionaries")
                        .param("categoryId", "362387869796000").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(31));

        mockMvc.perform(get("/api/platform/dictionaries/resolve/{code}", "BD_SHELF_LIFE_UNIT").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].code").value("DAY"))
                .andExpect(jsonPath("$[0].name").value("天"))
                .andExpect(jsonPath("$[1].code").value("MONTH"))
                .andExpect(jsonPath("$[1].name").value("月"));
    }

    @Test
    void ordinary_dictionary_text_is_inferred_cached_invalidated_and_kept_for_inactive_items() throws Exception {
        JsonNode created = json(mockMvc.perform(post("/api/platform/dictionaries")
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"scopeType":"TENANT","categoryId":"%s","code":"TEST_TRANSLATION","name":"翻译测试",
                                 "requestCode":"%s"}
                                """.formatted(TENANT_CATEGORY, requestCode())))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String dictionaryId = created.get("id").asString();

        JsonNode withItem = json(mockMvc.perform(post("/api/platform/dictionaries/{id}/items", dictionaryId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"0","code":"VALUE","name":"初始文本",
                                 "sortOrder":10,"requestCode":"%s"}
                                """.formatted(requestCode())))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        String itemId = withItem.get("items").get(0).get("id").asString();

        mockMvc.perform(get("/api/test/dictionary-translation").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sdTestTranslation").value("VALUE"))
                .andExpect(jsonPath("$.sdTestTranslationText").value("初始文本"));

        mockMvc.perform(put("/api/platform/dictionaries/{id}/items/{itemId}", dictionaryId, itemId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"1","name":"更新文本","sortOrder":10,
                                 "requestCode":"%s"}
                                """.formatted(requestCode())))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/platform/dictionaries/{id}/items/{itemId}/disable", dictionaryId, itemId)
                        .with(rhn())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"expectedRevision":"2","requestCode":"%s"}
                                """.formatted(requestCode())))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/test/dictionary-translation").with(rhn()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sdTestTranslationText").value("更新文本"));
    }

    @RestController
    static class DictionaryTranslationTestController {
        @GetMapping("/api/test/dictionary-translation")
        DictionaryTranslationTestResponse response() {
            return new DictionaryTranslationTestResponse("VALUE");
        }
    }

    record DictionaryTranslationTestResponse(String sdTestTranslation) {
    }

    private String requestCode() {
        return UUID.randomUUID().toString();
    }
}
