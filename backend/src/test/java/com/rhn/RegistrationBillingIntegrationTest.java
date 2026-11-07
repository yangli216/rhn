package com.rhn;

import com.rhn.billing.api.FiscalReceiptAdapter;
import com.rhn.billing.api.InsuranceSettlementAdapter;
import com.rhn.billing.api.PaymentChannelAdapter;
import com.rhn.shared.id.GlobalIds;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;

import java.time.LocalDate;
import java.time.Instant;
import java.math.BigDecimal;
import java.util.UUID;
import java.util.List;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@org.springframework.test.context.TestPropertySource(properties="rhn.billing.reconciliation.external-handoff-enabled=true")
@ResetDatabaseBeforeEachTestMethod
@Import({RegistrationBillingIntegrationTest.ReceiptAdapterConfiguration.class, RegistrationBillingIntegrationTest.InsuranceCallbackTestController.class})
@Tag("outpatient-main-flow")
class RegistrationBillingIntegrationTest extends RhnIntegrationTestSupport {
    private static final String REGISTRATION_SERVICE = "362387869795104";
    private static final String INTERNAL_MEDICINE_DEPARTMENT = "362387869899001";
    @Autowired JdbcTemplate jdbc;
    @Autowired com.rhn.platform.configuration.infrastructure.ConfigurationValueCache configurationCache;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
    com.rhn.platform.integration.application.ExternalMessageApplicationService externalMessages;

    @Test
    void priced_schedule_is_held_then_cash_payment_idempotently_creates_registration_and_queue() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        String scheduleId = createTodaySchedule(suffix, 1);
        String intentCode = "REG-INTENT-" + suffix;

        JsonNode intent = createIntent(residentId, scheduleId, intentCode);
        assertEquals("PAYMENT_PENDING", intent.get("status").asString());
        assertEquals("SELF_PAY", intent.get("settlementMode").asString());
        assertEquals(0, new java.math.BigDecimal("10.00").compareTo(intent.get("feeAmount").decimalValue()));
        String holdId = intent.get("slotHoldId").asString();
        assertEquals(1, jdbc.queryForObject("select QTY_HELD from RHN_SC_SCHED_SLOT_POOL where ID_SVC_SCHED = ?",
                Integer.class, Long.valueOf(scheduleId)));
        assertEquals("ACTIVE", jdbc.queryForObject("select SD_STATUS as status from RHN_SC_SCHED_SLOT_HOLD where ID_SCHED_SLOT_HOLD = ?",
                String.class, Long.valueOf(holdId)));

        JsonNode replay = createIntent(residentId, scheduleId, intentCode);
        assertEquals(intent.get("id").asString(), replay.get("id").asString());
        assertEquals(true, replay.get("duplicate").asBoolean());
        JsonNode settlement = json(mockMvc.perform(get("/api/billing/settlements/{id}", intent.path("settlementId").asString())
                .with(rhnWorkContext())).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        org.junit.jupiter.api.Assertions.assertTrue(settlement.path("settlementNo").asString().matches("INV[0-9]{11}"));


        JsonNode order = json(mockMvc.perform(post("/api/billing/settlements/{settlementId}/payment-orders",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "idempotencyKey":"REG-PAY-%s","businessScene":"REGISTRATION",
                                  "paymentSceneCode":"CASHIER","paymentMethodCode":"CASH","amount":10.00,
                                  "terminalCode":"REGISTRATION-TEST"
                                }
                                """.formatted(suffix)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("SUCCEEDED"))
                .andReturn().getResponse().getContentAsString());

        JsonNode completed = json(mockMvc.perform(get("/api/billing/registration-intents/{intentId}",
                                intent.get("id").asString()).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED"))
                .andExpect(jsonPath("$.paymentOrderId").value(order.get("id").asLong()))
                .andExpect(jsonPath("$.encounterId").isNotEmpty())
                .andReturn().getResponse().getContentAsString());

        assertEquals(0, jdbc.queryForObject("select QTY_HELD from RHN_SC_SCHED_SLOT_POOL where ID_SVC_SCHED = ?",
                Integer.class, Long.valueOf(scheduleId)));
        assertEquals(1, jdbc.queryForObject("select QTY_OCCPD from RHN_SC_SCHED_SLOT_POOL where ID_SVC_SCHED = ?",
                Integer.class, Long.valueOf(scheduleId)));
        assertEquals("CONSUMED", jdbc.queryForObject("select SD_STATUS as status from RHN_SC_SCHED_SLOT_HOLD where ID_SCHED_SLOT_HOLD = ?",
                String.class, Long.valueOf(holdId)));
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_SC_PAT_REG where ID_ENC = ?",
                Integer.class, completed.get("encounterId").asLong()));

        String externalTransactionNo = jdbc.queryForObject(
                "select CD_EXT_TXN_NO as external_transaction_no from RHN_BIL_PAY where ID_PAY_ORDER = ?", String.class,
                order.get("id").asLong());
        // This legacy standardized-channel test explicitly provisions trusted import and handling permissions.
        for(String roleCode:java.util.List.of("PAYMENT_RECON_IMPORT","PAYMENT_RECON_ADMIN")) {
            Long roleId=jdbc.queryForObject("select ID_ACC_ROLE from RHN_SYS_ACC_ROLE where ID_TNT=? and CD_ACC_ROLE=?",Long.class,Long.valueOf(TENANT),roleCode);
            jdbc.update("insert into RHN_SYS_USER_ROLE_ASSIGN (ID_USER_ROLE_ASSIGN,ID_TNT,ID_USER,ID_ACC_ROLE,ID_ORG,ID_DEPT,SD_DATA_SCOPE_TYPE,DT_VALID_FROM,DT_CREATED) values (?,?,?,?,?,null,'ORGANIZATION',current_timestamp,current_timestamp)",GlobalIds.next(),Long.valueOf(TENANT),362387869790222L,roleId,Long.valueOf(ORGANIZATION));
        }
        JsonNode reconciliation = json(mockMvc.perform(post("/api/billing/reconciliation-batches")
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"commandCode":"RECON-%s","reconciliationType":"PAYMENT_CHANNEL",
                                 "sourceCode":"TEST_CASH_CHANNEL","paymentMethodCode":"CASH",
                                 "businessDate":"%s","currencyCode":"CNY"}
                                """.formatted(suffix, LocalDate.now())))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("IMPORTED"))
                .andReturn().getResponse().getContentAsString());
        JsonNode reconciled = json(mockMvc.perform(post("/api/billing/reconciliation-batches/{id}/statement",
                        reconciliation.get("id").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"externalBatchNo":"EXT-BATCH-%s","transactions":[
                                  {"externalTransactionNo":"%s","transactionType":"PAYMENT",
                                   "status":"SUCCESS","amount":10.00,"currencyCode":"CNY"},
                                  {"externalTransactionNo":"CHANNEL-ONLY-%s","transactionType":"PAYMENT",
                                   "status":"SUCCESS","amount":2.00,"currencyCode":"CNY"}
                                ]}
                                """.formatted(suffix, externalTransactionNo, suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("DIFFERENCE"))
                .andExpect(jsonPath("$.localCount").value(1)).andExpect(jsonPath("$.externalCount").value(2))
                .andExpect(jsonPath("$.differenceCount").value(1))
                .andExpect(jsonPath("$.differenceAmount").value(2.0))
                .andReturn().getResponse().getContentAsString());
        JsonNode differenceItem = null;
        for (JsonNode item : reconciled.get("items")) {
            if ("EXTERNAL_ONLY".equals(item.get("matchType").asString())) differenceItem = item;
        }
        if (differenceItem == null) throw new AssertionError("未生成渠道单边对账差异");
        mockMvc.perform(post("/api/billing/reconciliation-items/{id}/resolve", differenceItem.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"RESOLVE-RECON-%s\",\"reason\":\"渠道测试流水，不入院内账\",\"ignore\":true}"
                                .formatted(suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("RESOLVED"));
        mockMvc.perform(get("/api/billing/reconciliation-batches").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.id == '%s')].items.length()".formatted(
                        reconciliation.get("id").asString())).value(2))
                .andExpect(jsonPath("$[?(@.id == '%s')].status".formatted(
                        reconciliation.get("id").asString())).value("RESOLVED"));

        Long receiptChargeId = jdbc.queryForObject("select ID_CHARGE_ITEM from RHN_BIL_STL_LINE where ID_STL=?", Long.class, intent.get("settlementId").asLong());
        String originalCategory = jdbc.queryForObject("select SD_ACCTG_CAT from RHN_BIL_CHARGE_ITEM where ID_CHARGE_ITEM=?", String.class, receiptChargeId);
        jdbc.update("update RHN_BIL_CHARGE_ITEM set SD_ACCTG_CAT=null where ID_CHARGE_ITEM=?", receiptChargeId);
        try {
            mockMvc.perform(post("/api/billing/settlements/{settlementId}/receipts", intent.get("settlementId").asString())
                            .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                            .content("{\"idempotencyKey\":\"NO-CATEGORY-" + suffix + "\",\"receiptType\":\"RECEIPT\",\"issueChannel\":\"CASHIER\"}"))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("RECEIPT_LINES_UNVERIFIED"));
            assertEquals(0, jdbc.queryForObject("select count(*) from RHN_BIL_RCPT where CD_COMMAND=?", Integer.class, "NO-CATEGORY-"+suffix));
        } finally { jdbc.update("update RHN_BIL_CHARGE_ITEM set SD_ACCTG_CAT=? where ID_CHARGE_ITEM=?", originalCategory, receiptChargeId); }

        JsonNode receipt = json(mockMvc.perform(post("/api/billing/settlements/{settlementId}/receipts",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"idempotencyKey":"RC-%s","receiptType":"RECEIPT","issueChannel":"CASHIER",
                                 "payerName":"挂号收费验收患者"}
                                """.formatted(suffix)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("ISSUED"))
                .andExpect(jsonPath("$.externalReceiptNo").isNotEmpty())
                .andExpect(jsonPath("$.controlledObjectReference").doesNotExist())
                .andReturn().getResponse().getContentAsString());
        mockMvc.perform(post("/api/billing/receipts/{receiptId}/prints", receipt.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"PRINT-%s\"}".formatted(suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.events[1].eventType").value("ISSUE"))
                .andExpect(jsonPath("$.events[2].eventType").value("PRINT"));
        mockMvc.perform(post("/api/billing/settlements/{settlementId}/receipts",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"idempotencyKey":"RC-%s","receiptType":"RECEIPT","issueChannel":"CASHIER",
                                 "payerName":"挂号收费验收患者"}
                                """.formatted(suffix)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.id").value(receipt.get("id").asLong()))
                .andExpect(jsonPath("$.duplicate").value(true));
        mockMvc.perform(post("/api/billing/receipts/{receiptId}/void", receipt.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"VOID-%s\",\"reason\":\"测试作废\"}".formatted(suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("VOIDED"));

        JsonNode pendingReceipt = json(mockMvc.perform(post("/api/billing/settlements/{settlementId}/receipts",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"idempotencyKey":"ASYNC-RC-%s","receiptType":"MEDICAL_E_INVOICE",
                                 "issueChannel":"CASHIER","fiscalAuthorityCode":"TEST_PENDING"}
                                """.formatted(suffix)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("REQUESTED"))
                .andExpect(jsonPath("$.externalReceiptNo").isNotEmpty())
                .andReturn().getResponse().getContentAsString());
        mockMvc.perform(get("/api/billing/receipts/recovery-worklist").with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value(pendingReceipt.get("id").asLong()))
                .andExpect(jsonPath("$[0].events[0].eventType").value("REQUEST"));
        mockMvc.perform(post("/api/billing/receipts/recovery").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"batchCode\":\"RC-RECOVERY-%s\",\"limit\":20}".formatted(suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].receiptId").value(pendingReceipt.get("id").asLong()))
                .andExpect(jsonPath("$[0].status").value("ISSUED"))
                .andExpect(jsonPath("$[0].accepted").value(true));
        JsonNode redReceipt = json(mockMvc.perform(post("/api/billing/receipts/{receiptId}/red-flush",
                                pendingReceipt.get("id").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"RED-%s\",\"reason\":\"测试全额红冲\"}".formatted(suffix)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("RED_FLUSHED"))
                .andExpect(jsonPath("$.reversesReceiptId").value(pendingReceipt.get("id").asLong()))
                .andExpect(jsonPath("$.amount").value(-10.0))
                .andReturn().getResponse().getContentAsString());
        mockMvc.perform(post("/api/billing/receipts/{receiptId}/red-flush", pendingReceipt.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"RED-%s\",\"reason\":\"测试全额红冲\"}".formatted(suffix)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.id").value(redReceipt.get("id").asLong()))
                .andExpect(jsonPath("$.duplicate").value(true));
        mockMvc.perform(get("/api/billing/receipts/{receiptId}", pendingReceipt.get("id").asString())
                        .with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("ISSUED"));
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_SC_QUEUE_TICKET qt join RHN_SC_PAT_REG pr " +
                        "on pr.ID_TNT = qt.ID_TNT and qt.SD_SOURCE_TYPE = 'PAT_REG' " +
                        "and pr.ID_PAT_REG = qt.ID_SOURCE where pr.ID_ENC = ?",
                Integer.class, completed.get("encounterId").asLong()));

        mockMvc.perform(post("/api/billing/payment-orders/{paymentOrderId}/business-completion/retry",
                        order.get("id").asString()).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("SUCCEEDED"));
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_SC_PAT_REG where ID_ENC = ?",
                Integer.class, completed.get("encounterId").asLong()));

        Instant closeFrom = Instant.now().minusSeconds(3600);
        Instant closeTo = Instant.now().plusSeconds(3600);
        mockMvc.perform(get("/api/billing/cashier-closes/preview").with(rhnWorkContext())
                        .queryParam("terminalCode", "REGISTRATION-TEST")
                        .queryParam("rangeFrom", closeFrom.toString()).queryParam("rangeTo", closeTo.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.transactionCount").value(1))
                .andExpect(jsonPath("$.lines[0].paymentMethodCode").value("CASH"))
                .andExpect(jsonPath("$.lines[0].expectedAmount").value(10.0))
                .andExpect(jsonPath("$.lines[0].actualAmount").doesNotExist());
        JsonNode cashierClose = json(mockMvc.perform(post("/api/billing/cashier-closes").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "commandCode":"CLOSE-%s","terminalCode":"REGISTRATION-TEST",
                                  "rangeFrom":"%s","rangeTo":"%s",
                                  "actualAmounts":[{"paymentMethodCode":"CASH","paymentType":"PAYMENT","amount":9.00}]
                                }
                                """.formatted(suffix, closeFrom, closeTo)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("CALCULATED"))
                .andExpect(jsonPath("$.transactionCount").value(1))
                .andExpect(jsonPath("$.expectedAmount").value(10.0))
                .andExpect(jsonPath("$.actualAmount").value(9.0))
                .andExpect(jsonPath("$.differenceAmount").value(-1.0))
                .andReturn().getResponse().getContentAsString());
        assertEquals(Long.valueOf(DEPARTMENT), jdbc.queryForObject(
                "select ID_DEPT from RHN_BIL_CASHIER_CLOSE where ID_CASHIER_CLOSE = ?",
                Long.class, Long.valueOf(cashierClose.get("id").asString())));
        mockMvc.perform(post("/api/billing/cashier-closes/{closeId}/confirm", cashierClose.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"CONFIRM-%s\"}".formatted(suffix)))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/billing/cashier-closes/{closeId}/confirm", cashierClose.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"CONFIRM-%s\",\"differenceReason\":\"现金盘点短款1元\"}"
                                .formatted(suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CONFIRMED"))
                .andExpect(jsonPath("$.differenceReason").value("现金盘点短款1元"));
        mockMvc.perform(post("/api/billing/cashier-closes/{closeId}/reverse", cashierClose.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"REVERSE-CLOSE-%s\",\"reason\":\"测试撤销交班\"}"
                                .formatted(suffix)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("CONFIRMED"))
                .andExpect(jsonPath("$.reversesCloseId").value(cashierClose.get("id").asLong()))
                .andExpect(jsonPath("$.expectedAmount").value(-10.0));
        mockMvc.perform(get("/api/billing/cashier-closes/{closeId}", cashierClose.get("id").asString())
                        .with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("REVERSED"));
        // 列表端点批量装配后，日结明细行仍需完整带出
        mockMvc.perform(get("/api/billing/cashier-closes").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.id == '" + cashierClose.get("id").asString() + "')].lines").isNotEmpty());
    }

    @Test
    void central_registration_and_billing_can_process_another_department_without_changing_clinical_context() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        String scheduleId = createTodaySchedule(suffix, 2);
        jdbc.update("update RHN_SC_SVC_SCHED set ID_DEPT = ? where ID_SVC_SCHED = ?",
                Long.valueOf(INTERNAL_MEDICINE_DEPARTMENT), Long.valueOf(scheduleId));

        JsonNode intent = createIntent(residentId, scheduleId, INTERNAL_MEDICINE_DEPARTMENT,
                "REG-CROSS-DEPT-" + suffix);
        assertEquals(INTERNAL_MEDICINE_DEPARTMENT, intent.get("departmentId").asString());

        json(mockMvc.perform(post("/api/billing/settlements/{settlementId}/payment-orders",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "idempotencyKey":"REG-CROSS-PAY-%s","businessScene":"REGISTRATION",
                                  "paymentSceneCode":"CASHIER","paymentMethodCode":"CASH","amount":10.00,
                                  "terminalCode":"CENTRAL-REGISTRATION"
                                }
                                """.formatted(suffix)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("SUCCEEDED"))
                .andReturn().getResponse().getContentAsString());

        JsonNode completed = json(mockMvc.perform(get("/api/billing/registration-intents/{intentId}",
                                intent.get("id").asString()).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED"))
                .andReturn().getResponse().getContentAsString());
        String encounterId = completed.get("encounterId").asString();
        assertEquals(Long.valueOf(INTERNAL_MEDICINE_DEPARTMENT), jdbc.queryForObject(
                "select ID_DEPT from RHN_VIS_ENC where ID_ENC = ?", Long.class, Long.valueOf(encounterId)));

        mockMvc.perform(get("/api/outpatient/reception/queue").with(rhnWorkContext())
                        .queryParam("date", LocalDate.now().toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.encounterId == '%s')]".formatted(encounterId)).doesNotExist());
        mockMvc.perform(get("/api/outpatient/reception/queue").with(rhnWorkContext())
                        .queryParam("date", LocalDate.now().toString())
                        .queryParam("scope", "ORGANIZATION"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.encounterId == '%s')]".formatted(encounterId)).exists());

        mockMvc.perform(get("/api/billing/worklist").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.encounterId == '%s')]".formatted(encounterId)).exists());
        mockMvc.perform(get("/api/billing/encounters/{encounterId}/statement", encounterId)
                        .with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.departmentId").value(Long.valueOf(INTERNAL_MEDICINE_DEPARTMENT)));
    }

    @Test
    void settled_encounters_page_returns_only_settled_with_keyword_filter_and_stable_date_errors() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        String scheduleId = createTodaySchedule(suffix, 2);
        jdbc.update("update RHN_SC_SVC_SCHED set ID_DEPT = ? where ID_SVC_SCHED = ?",
                Long.valueOf(INTERNAL_MEDICINE_DEPARTMENT), Long.valueOf(scheduleId));
        JsonNode intent = createIntent(residentId, scheduleId, INTERNAL_MEDICINE_DEPARTMENT, "REG-SETTLED-" + suffix);
        mockMvc.perform(post("/api/billing/settlements/{settlementId}/payment-orders",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "idempotencyKey":"REG-SETTLED-PAY-%s","businessScene":"REGISTRATION",
                                  "paymentSceneCode":"CASHIER","paymentMethodCode":"CASH","amount":10.00,
                                  "terminalCode":"CENTRAL-REGISTRATION"
                                }
                                """.formatted(suffix)))
                .andExpect(status().isCreated());
        JsonNode completed = json(mockMvc.perform(get("/api/billing/registration-intents/{intentId}",
                        intent.get("id").asString()).with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        String encounterId = completed.get("encounterId").asString();
        JsonNode worklist = json(mockMvc.perform(get("/api/billing/worklist").with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        String status = null;
        String encounterNo = null;
        for (JsonNode item : worklist) {
            if (encounterId.equals(item.get("encounterId").asString())) {
                status = item.get("status").asString();
                encounterNo = item.get("encounterNo").asString();
            }
        }
        // Only SETTLED rows may appear on the settled page; everything else must be excluded.
        JsonNode page = json(mockMvc.perform(get("/api/billing/settled-encounters").with(rhnWorkContext())
                        .queryParam("size", "5"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.size").value(5))
                .andExpect(jsonPath("$.page").value(0))
                .andExpect(jsonPath("$.first").value(true))
                .andReturn().getResponse().getContentAsString());
        for (JsonNode item : page.get("content")) assertEquals("SETTLED", item.get("status").asString());
        assertEquals("SETTLED", status);
        mockMvc.perform(get("/api/billing/settled-encounters").with(rhnWorkContext())
                        .queryParam("query", encounterNo.toLowerCase()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.totalPages").value(1))
                .andExpect(jsonPath("$.last").value(true))
                .andExpect(jsonPath("$.content[0].encounterId").value(Long.valueOf(encounterId)));
        mockMvc.perform(get("/api/billing/settled-encounters").with(rhnWorkContext())
                        .queryParam("encounterId", encounterId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(1));
        mockMvc.perform(get("/api/billing/settled-encounters").with(rhnWorkContext())
                        .queryParam("query", encounterNo).queryParam("size", "1").queryParam("page", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.content.length()").value(0));
        mockMvc.perform(get("/api/billing/settled-encounters").with(rhnWorkContext())
                        .queryParam("dateFrom", LocalDate.now().minusDays(30).toString())
                        .queryParam("dateTo", LocalDate.now().minusDays(10).toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(0));
        mockMvc.perform(get("/api/billing/settled-encounters").with(rhnWorkContext())
                        .queryParam("query", "no-such-keyword-" + suffix))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(0))
                .andExpect(jsonPath("$.totalPages").value(0));
        mockMvc.perform(get("/api/billing/settled-encounters").with(rhnWorkContext())
                        .queryParam("dateFrom", LocalDate.now().toString())
                        .queryParam("dateTo", LocalDate.now().minusDays(1).toString()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BILLING_DATE_RANGE_INVALID"));
        mockMvc.perform(get("/api/billing/settled-encounters").with(rhnWorkContext())
                        .queryParam("dateFrom", LocalDate.now().minusDays(120).toString())
                        .queryParam("dateTo", LocalDate.now().toString()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BILLING_DATE_RANGE_TOO_LONG"));
    }

    @Test
    void settled_encounters_database_page_paginates_filters_keyword_and_excludes_unsettled() throws Exception {
        String tag = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        String nameKey = "分页" + tag;
        // 同一医生同一时段只能生成一个排班，三位居民共用容量为 3 的排班。
        String scheduleId = createTodaySchedule(tag, 3);
        jdbc.update("update RHN_SC_SVC_SCHED set ID_DEPT = ? where ID_SVC_SCHED = ?",
                Long.valueOf(INTERNAL_MEDICINE_DEPARTMENT), Long.valueOf(scheduleId));
        String firstEncounter = settleRegistration(tag + "a", nameKey + "甲", scheduleId);
        String secondEncounter = settleRegistration(tag + "b", nameKey + "乙", scheduleId);
        String unsettledEncounter = settleRegistration(tag + "c", nameKey + "丙", scheduleId);
        // 给丙追加一笔未清借方，使其回到待收款，不应再出现在已结算分页。
        Long accountId = jdbc.queryForObject("select ID_PAT_ACCT from RHN_BIL_PAT_ACCT where ID_ENC = ?",
                Long.class, Long.valueOf(unsettledEncounter));
        jdbc.update("""
                insert into RHN_BIL_LEDGER_ENTRY (ID_LEDGER_ENTRY, ID_TNT, ID_PAT_ACCT, SD_ENTRY_TYPE, SD_DIR,
                    AMT_ENTRY, CD_CCY, DT_OCCRD, DT_RECDD, ID_USER_RECDD)
                values (?, ?, ?, 'CHARGE', 'DEBIT', 5, 'CNY', current_timestamp, current_timestamp, 1)
                """, GlobalIds.next(), Long.valueOf(TENANT), accountId);

        JsonNode firstPage = json(mockMvc.perform(get("/api/billing/settled-encounters").with(rhnWorkContext())
                        .queryParam("query", nameKey).queryParam("size", "1").queryParam("page", "0"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(2))
                .andExpect(jsonPath("$.totalPages").value(2))
                .andExpect(jsonPath("$.first").value(true))
                .andExpect(jsonPath("$.last").value(false))
                .andReturn().getResponse().getContentAsString());
        JsonNode secondPage = json(mockMvc.perform(get("/api/billing/settled-encounters").with(rhnWorkContext())
                        .queryParam("query", nameKey).queryParam("size", "1").queryParam("page", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(2))
                .andExpect(jsonPath("$.first").value(false))
                .andExpect(jsonPath("$.last").value(true))
                .andReturn().getResponse().getContentAsString());
        // 按开户时间倒序：后结算的乙在第一页，甲在第二页；未结算的丙不出现。
        assertEquals(secondEncounter, firstPage.at("/content/0/encounterId").asString());
        assertEquals(firstEncounter, secondPage.at("/content/0/encounterId").asString());
        mockMvc.perform(get("/api/billing/settled-encounters").with(rhnWorkContext())
                        .queryParam("query", nameKey + "丙"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(0));
        mockMvc.perform(get("/api/billing/settled-encounters").with(rhnWorkContext())
                        .queryParam("query", nameKey + "甲"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].encounterId").value(Long.valueOf(firstEncounter)));
    }

    /** 创建居民并完成挂号收费（现金缴费），返回就诊 id；账户随之结清。 */
    private String settleRegistration(String suffix, String residentName, String scheduleId) throws Exception {
        String residentId = createResident(suffix, residentName);
        JsonNode intent = createIntent(residentId, scheduleId, INTERNAL_MEDICINE_DEPARTMENT, "REG-PAGE-" + suffix);
        mockMvc.perform(post("/api/billing/settlements/{settlementId}/payment-orders",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "idempotencyKey":"REG-PAGE-PAY-%s","businessScene":"REGISTRATION",
                                  "paymentSceneCode":"CASHIER","paymentMethodCode":"CASH","amount":10.00,
                                  "terminalCode":"CENTRAL-REGISTRATION"
                                }
                                """.formatted(suffix)))
                .andExpect(status().isCreated());
        return json(mockMvc.perform(get("/api/billing/registration-intents/{intentId}",
                        intent.get("id").asString()).with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString())
                .get("encounterId").asString();
    }

    @Test
    void department_schedule_completes_paid_registration_without_a_practitioner_snapshot() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        String scheduleId = createTodayDepartmentSchedule(suffix, 2);
        JsonNode intent = createIntent(residentId, scheduleId, "DEPT-INTENT-" + suffix);

        mockMvc.perform(post("/api/billing/settlements/{settlementId}/payment-orders",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "idempotencyKey":"DEPT-PAY-%s","businessScene":"REGISTRATION",
                                  "paymentSceneCode":"CASHIER","paymentMethodCode":"CASH","amount":10.00,
                                  "terminalCode":"REGISTRATION-TEST"
                                }
                                """.formatted(suffix)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("SUCCEEDED"));

        JsonNode completed = json(mockMvc.perform(get("/api/billing/registration-intents/{intentId}",
                                intent.get("id").asString()).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED"))
                .andExpect(jsonPath("$.encounterId").isNotEmpty())
                .andReturn().getResponse().getContentAsString());

        assertEquals("DEPARTMENT", jdbc.queryForObject(
                "select SD_REG_SCOPE from RHN_SC_SVC_SCHED where ID_SVC_SCHED = ?", String.class, Long.valueOf(scheduleId)));
        assertEquals(1, jdbc.queryForObject(
                "select count(*) from RHN_SC_APPT where ID_SVC_SCHED = ? and ID_PRACT is null " +
                        "and NA_PRACT_SNAP is null", Integer.class, Long.valueOf(scheduleId)));
        assertEquals(1, jdbc.queryForObject(
                "select count(*) from RHN_SC_PAT_REG where ID_SVC_SCHED = ? and ID_ENC = ?",
                Integer.class, Long.valueOf(scheduleId), completed.get("encounterId").asLong()));
    }

    @Test
    void direct_zero_fee_registration_bypasses_payment_but_still_uses_durable_intent() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        JsonNode value = json(mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"DIRECT-%s","registrationSource":"DIRECT","visitType":"GENERAL"
                                }
                                """.formatted(residentId, ORGANIZATION, DEPARTMENT, suffix)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.feeAmount").value(0))
                .andExpect(jsonPath("$.status").value("COMPLETED"))
                .andExpect(jsonPath("$.settlementId").doesNotExist())
                .andExpect(jsonPath("$.encounterId").isNotEmpty())
                .andReturn().getResponse().getContentAsString());
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_SC_PAT_REG where ID_ENC = ?",
                Integer.class, value.get("encounterId").asLong()));
    }

    @Test
    void direct_zero_fee_registration_with_medical_insurance() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        long coverageId = GlobalIds.next();
        jdbc.update("insert into RHN_INS_PAT_COVER (ID_PAT_COVER, REVISION, ID_TNT, ID_PAT, CD_COVER_TYPE, " +
                        "NA_PAYER, CD_MEMBER_NO, FG_PRIMARY_FLAG, DA_VALID_FROM, SD_STATUS, " +
                        "DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED) " +
                        "values (?, 0, ?, ?, '01', '测试医保基金', 'MASKED', true, ?, 'ACTIVE', ?, 'test', ?, 'test')",
                coverageId, Long.valueOf(TENANT), Long.valueOf(residentId), LocalDate.now(), Instant.now(), Instant.now());
        mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"DIRECT-INS-%s","registrationSource":"DIRECT","visitType":"GENERAL",
                                  "settlementMode":"MEDICAL_INSURANCE","coverageId":"%s"
                                }
                                """.formatted(residentId, ORGANIZATION, DEPARTMENT, suffix, coverageId)))
                .andExpect(status().isCreated());
    }

    @Test
    void register_demo_zhang_jianguo() throws Exception {
        mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"362387869900101",
                                  "organizationId":"362387869790211",
                                  "departmentId":"362387869790212",
                                  "idempotencyCode":"REG-INTENT-DEMO-TEST-1",
                                  "registrationSource":"DIRECT",
                                  "visitType":"GENERAL",
                                  "settlementMode":"MEDICAL_INSURANCE",
                                  "coverageId":"362387869900301"
                                }
                                """))
                .andExpect(status().isCreated());
    }

    @Test
    void active_encounter_is_rejected_before_slot_hold_and_financial_facts_are_created() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        String scheduleId = createTodaySchedule(suffix, 1);
        mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"ACTIVE-DIRECT-%s","registrationSource":"DIRECT","visitType":"GENERAL"
                                }
                                """.formatted(residentId, ORGANIZATION, DEPARTMENT, suffix)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("COMPLETED"));

        int accountCount = jdbc.queryForObject("select count(*) from RHN_BIL_PAT_ACCT", Integer.class);
        int chargeCount = jdbc.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM", Integer.class);
        int settlementCount = jdbc.queryForObject("select count(*) from RHN_BIL_STL", Integer.class);
        int intentCount = jdbc.queryForObject("select count(*) from RHN_BIL_REG_BIL_INTENT", Integer.class);

        mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "scheduleId":"%s","idempotencyCode":"ACTIVE-PRICED-%s",
                                  "registrationSource":"WINDOW","visitType":"GENERAL"
                                }
                                """.formatted(residentId, ORGANIZATION, DEPARTMENT, scheduleId, suffix)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ENCOUNTER_ACTIVE_DUPLICATE"));

        assertEquals(accountCount, jdbc.queryForObject("select count(*) from RHN_BIL_PAT_ACCT", Integer.class));
        assertEquals(chargeCount, jdbc.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM", Integer.class));
        assertEquals(settlementCount, jdbc.queryForObject("select count(*) from RHN_BIL_STL", Integer.class));
        assertEquals(intentCount, jdbc.queryForObject("select count(*) from RHN_BIL_REG_BIL_INTENT", Integer.class));
        assertEquals(0, jdbc.queryForObject("select QTY_HELD from RHN_SC_SCHED_SLOT_POOL where ID_SVC_SCHED = ?",
                Integer.class, Long.valueOf(scheduleId)));
    }

    @Test
    void unserved_paid_registration_is_atomically_refunded_cancelled_and_returns_the_slot() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        String scheduleId = createTodaySchedule(suffix, 1);
        JsonNode intent = createIntent(residentId, scheduleId, "CANCEL-INTENT-" + suffix);
        json(mockMvc.perform(post("/api/billing/settlements/{settlementId}/payment-orders",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "idempotencyKey":"CANCEL-PAY-%s","businessScene":"REGISTRATION",
                                  "paymentSceneCode":"CASHIER","paymentMethodCode":"CASH","amount":10.00,
                                  "terminalCode":"REGISTRATION-TEST"
                                }
                                """.formatted(suffix)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("SUCCEEDED"))
                .andReturn().getResponse().getContentAsString());
        JsonNode completed = json(mockMvc.perform(get("/api/billing/registration-intents/{intentId}",
                                intent.get("id").asString()).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED"))
                .andReturn().getResponse().getContentAsString());
        String encounterId = completed.get("encounterId").asString();
        String command = "WITHDRAW-" + suffix;
        String body = """
                {"commandCode":"%s","reason":"患者主动取消就诊","terminalCode":"REGISTRATION-TEST"}
                """.formatted(command);

        mockMvc.perform(post("/api/encounters/{encounterId}/cancel", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.completed").value(true))
                .andExpect(jsonPath("$.encounterStatus").value("CANCELLED"))
                .andExpect(jsonPath("$.registrationStatus").value("CANCELLED"))
                .andExpect(jsonPath("$.queueStatus").value("CANCELLED"))
                .andExpect(jsonPath("$.appointmentStatus").value("CANCELLED"))
                .andExpect(jsonPath("$.billingStatus").value("CANCELLED"))
                .andExpect(jsonPath("$.refundStatus").value("REFUNDED"));
        mockMvc.perform(post("/api/encounters/{encounterId}/cancel", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.completed").value(true))
                .andExpect(jsonPath("$.refundStatus").value("REFUNDED"));
        String replayWithNewCommand = """
                {"commandCode":"WITHDRAW-REPLAY-%s","reason":"前台重复确认退号","terminalCode":"REGISTRATION-TEST"}
                """.formatted(suffix);
        mockMvc.perform(post("/api/encounters/{encounterId}/cancel", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(replayWithNewCommand))
                .andExpect(status().isOk()).andExpect(jsonPath("$.completed").value(true))
                .andExpect(jsonPath("$.billingStatus").value("CANCELLED"))
                .andExpect(jsonPath("$.refundStatus").value("REFUNDED"));

        assertEquals("CANCELLED", jdbc.queryForObject(
                "select SD_STATUS as status from RHN_BIL_REG_BIL_INTENT where ID_REG_BIL_INTENT = ?", String.class, intent.get("id").asLong()));
        assertEquals("CANCELLED", jdbc.queryForObject(
                "select SD_STATUS as status from RHN_SC_PAT_REG where ID_ENC = ?", String.class, Long.valueOf(encounterId)));
        assertEquals(1, jdbc.queryForObject("""
                select count(*) from RHN_SYS_WORK_TASK
                 where SD_TASK_TYPE = 'OUTPATIENT_ENCOUNTER' and ID_ENC = ?
                   and SD_STATUS = 'CANCELLED' and DT_CMPLD is null and ID_USER_CMPLD is null
                """, Integer.class, Long.valueOf(encounterId)));
        mockMvc.perform(get("/api/tasks").with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.encounterId == '%s')]".formatted(encounterId)).isEmpty());

        assertEquals("CANCELLED", jdbc.queryForObject(
                "select q.SD_STATUS as status from RHN_SC_QUEUE_TICKET q join RHN_SC_PAT_REG r " +
                        "on r.ID_TNT = q.ID_TNT and q.SD_SOURCE_TYPE = 'PAT_REG' and r.ID_PAT_REG = q.ID_SOURCE " +
                        "where r.ID_ENC = ?", String.class, Long.valueOf(encounterId)));
        assertEquals(0, jdbc.queryForObject("select QTY_OCCPD from RHN_SC_SCHED_SLOT_POOL where ID_SVC_SCHED = ?",
                Integer.class, Long.valueOf(scheduleId)));
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM " +
                        "where SD_SRC_TYPE = 'REGISTRATION_REVERSAL' and ID_SRC = ?",
                Integer.class, intent.get("id").asLong()));
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_BIL_PAY_ORDER " +
                        "where ID_PAT_ACCT = ? and SD_ORDER_TYPE = 'REFUND'",
                Integer.class, completed.get("patientAccountId").asLong()));
        BigDecimal balance = jdbc.queryForObject("select coalesce(sum(case when SD_DIR = 'DEBIT' then AMT_ENTRY " +
                        "else -AMT_ENTRY end), 0) from RHN_BIL_LEDGER_ENTRY where ID_PAT_ACCT = ?",
                BigDecimal.class, completed.get("patientAccountId").asLong());
        assertEquals(0, balance.compareTo(BigDecimal.ZERO));
    }

    @Test
    void started_encounter_cannot_be_withdrawn() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        JsonNode intent = json(mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "idempotencyCode":"STARTED-%s","registrationSource":"DIRECT","visitType":"GENERAL"
                                }
                                """.formatted(residentId, ORGANIZATION, DEPARTMENT, suffix)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("COMPLETED"))
                .andReturn().getResponse().getContentAsString());
        String encounterId = intent.get("encounterId").asString();
        mockMvc.perform(verifiedEncounterStart(encounterId))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("IN_PROGRESS"));
        mockMvc.perform(post("/api/encounters/{encounterId}/cancel", encounterId)
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"STARTED-CANCEL-%s\",\"reason\":\"测试错误退号\"}"
                                .formatted(suffix)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ENCOUNTER_ALREADY_IN_SERVICE"));
        assertEquals("REGISTERED", jdbc.queryForObject(
                "select SD_STATUS as status from RHN_SC_PAT_REG where ID_ENC = ?", String.class, Long.valueOf(encounterId)));
    }

    @Test
    void concurrent_last_slot_has_exactly_one_durable_hold() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String scheduleId = createTodaySchedule(suffix, 1);
        String residentA = createResident("A" + suffix);
        String residentB = createResident("B" + suffix);
        CompletableFuture<MvcResult> first = createIntentAsync(residentA, scheduleId, "RACE-A-" + suffix);
        CompletableFuture<MvcResult> second = createIntentAsync(residentB, scheduleId, "RACE-B-" + suffix);
        List<MvcResult> results = List.of(first.join(), second.join());
        assertEquals(1, results.stream().filter(value -> value.getResponse().getStatus() == 201).count());
        assertEquals(1, results.stream().filter(value -> value.getResponse().getStatus() == 409).count());
        assertEquals(1, jdbc.queryForObject("select QTY_HELD from RHN_SC_SCHED_SLOT_POOL where ID_SVC_SCHED = ?",
                Integer.class, Long.valueOf(scheduleId)));
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_SC_SCHED_SLOT_HOLD " +
                        "where ID_SVC_SCHED = ? and SD_STATUS = 'ACTIVE'", Integer.class, Long.valueOf(scheduleId)));
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_BIL_REG_BIL_INTENT where ID_SVC_SCHED = ?",
                Integer.class, Long.valueOf(scheduleId)));
        JsonNode winningIntent = json(results.stream().filter(value -> value.getResponse().getStatus() == 201)
                .findFirst().orElseThrow().getResponse().getContentAsString());
        mockMvc.perform(post("/api/billing/registration-intents/{intentId}/cancel", winningIntent.get("id").asString())
                        .with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CANCELLED"));
        assertEquals(0, jdbc.queryForObject("select QTY_HELD from RHN_SC_SCHED_SLOT_POOL where ID_SVC_SCHED = ?",
                Integer.class, Long.valueOf(scheduleId)));
        assertEquals("RELEASED", jdbc.queryForObject("select SD_STATUS as status from RHN_SC_SCHED_SLOT_HOLD where ID_SCHED_SLOT_HOLD = ?",
                String.class, winningIntent.get("slotHoldId").asLong()));
    }

    @Test
    void asynchronous_registration_payment_keeps_hold_and_does_not_create_encounter_before_callback() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        JsonNode intent = createIntent(residentId, createTodaySchedule(suffix, 1), "ASYNC-" + suffix);
        JsonNode pendingOrder = json(mockMvc.perform(post("/api/billing/settlements/{settlementId}/payment-orders",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "idempotencyKey":"ASYNC-PAY-%s","businessScene":"REGISTRATION",
                                  "paymentSceneCode":"CASHIER","paymentMethodCode":"WECHAT","amount":10.00
                                }
                                """.formatted(suffix)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("PENDING"))
                .andReturn().getResponse().getContentAsString());
        mockMvc.perform(get("/api/billing/registration-intents/{intentId}", intent.get("id").asString())
                        .with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PAYMENT_PENDING"))
                .andExpect(jsonPath("$.paymentOrderId").value(pendingOrder.get("id").asLong()))
                .andExpect(jsonPath("$.encounterId").doesNotExist());
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_SC_SCHED_SLOT_HOLD " +
                        "where ID_SCHED_SLOT_HOLD = ? and SD_STATUS = 'ACTIVE'", Integer.class,
                intent.get("slotHoldId").asLong()));
        assertEquals(0, jdbc.queryForObject("select count(*) from RHN_SC_PAT_REG where ID_PAT = ?",
                Integer.class, Long.valueOf(residentId)));

        mockMvc.perform(get("/api/billing/payment-orders/recovery-worklist").with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value(pendingOrder.get("id").asLong()))
                .andExpect(jsonPath("$[0].events[0].eventType").value("CREATE"));
        mockMvc.perform(post("/api/billing/payment-orders/recovery").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"batchCode\":\"PAY-RECOVERY-%s\",\"limit\":20}".formatted(suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].paymentOrderId")
                        .value(pendingOrder.get("id").asLong()))
                .andExpect(jsonPath("$[0].status").value("SUCCEEDED"))
                .andExpect(jsonPath("$[0].accepted").value(true));
        mockMvc.perform(get("/api/billing/registration-intents/{intentId}", intent.get("id").asString())
                        .with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED"))
                .andExpect(jsonPath("$.encounterId").isNotEmpty());
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_SC_PAT_REG where ID_PAT = ?",
                Integer.class, Long.valueOf(residentId)));
    }

    @Test
    void intent_bound_to_failed_payment_order_can_be_cancelled_and_releases_the_hold() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        String scheduleId = createTodaySchedule(suffix, 1);
        JsonNode intent = createIntent(residentId, scheduleId, "FAILED-CANCEL-" + suffix);
        JsonNode order = createWechatOrder(intent, "FAILED-CANCEL-PAY-" + suffix);
        mockMvc.perform(post("/api/billing/registration-intents/{intentId}/cancel", intent.get("id").asString())
                        .with(rhnWorkContext()))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("REGISTRATION_INTENT_NOT_CANCELLABLE"));

        markOrder(order, "FAILED");
        mockMvc.perform(post("/api/billing/registration-intents/{intentId}/cancel", intent.get("id").asString())
                        .with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CANCELLED"));
        assertEquals("RELEASED", jdbc.queryForObject("select SD_STATUS as status from RHN_SC_SCHED_SLOT_HOLD where ID_SCHED_SLOT_HOLD = ?",
                String.class, intent.get("slotHoldId").asLong()));
        assertEquals(0, jdbc.queryForObject("select QTY_HELD from RHN_SC_SCHED_SLOT_POOL where ID_SVC_SCHED = ?",
                Integer.class, Long.valueOf(scheduleId)));
    }

    @Test
    void intent_bound_to_failed_payment_order_accepts_a_new_payment_order() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        JsonNode intent = createIntent(createResident(suffix), createTodaySchedule(suffix, 1), "RELINK-" + suffix);
        JsonNode first = createWechatOrder(intent, "RELINK-PAY-1-" + suffix);
        markOrder(first, "FAILED");
        JsonNode second = createWechatOrder(intent, "RELINK-PAY-2-" + suffix);
        assertEquals(second.get("id").asLong(), jdbc.queryForObject(
                "select ID_PAY_ORDER from RHN_BIL_REG_BIL_INTENT where ID_REG_BIL_INTENT = ?", Long.class,
                intent.get("id").asLong()));
        // 新指令仍在途：不能再被第三个指令替换。
        mockMvc.perform(post("/api/billing/settlements/{settlementId}/payment-orders", intent.get("settlementId").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"idempotencyKey":"RELINK-PAY-3-%s","businessScene":"REGISTRATION",
                                 "paymentSceneCode":"CASHIER","paymentMethodCode":"WECHAT","amount":10.00}
                                """.formatted(suffix)))
                .andExpect(status().is4xxClientError());
    }

    @Test
    void hold_of_an_intent_with_a_pending_payment_order_survives_another_patients_reserve_after_expiry() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String scheduleId = createTodaySchedule(suffix, 2);
        JsonNode intent = createIntent(createResident("A" + suffix), scheduleId, "PIN-A-" + suffix);
        long holdId = intent.get("slotHoldId").asLong();
        // 模拟 15 分钟暂占窗口已过，但清理尚未发生；随后发起的支付指令必须钉住暂占。
        jdbc.update("update RHN_SC_SCHED_SLOT_HOLD set DT_CREATED = ?, DT_EXPIRES = ? where ID_SCHED_SLOT_HOLD = ?",
                java.sql.Timestamp.from(Instant.now().minusSeconds(1200)), java.sql.Timestamp.from(Instant.now().minusSeconds(60)), holdId);
        JsonNode order = createWechatOrder(intent, "PIN-PAY-" + suffix);

        createIntent(createResident("B" + suffix), scheduleId, "PIN-B-" + suffix);
        assertEquals("ACTIVE", jdbc.queryForObject("select SD_STATUS as status from RHN_SC_SCHED_SLOT_HOLD where ID_SCHED_SLOT_HOLD = ?",
                String.class, holdId));
        assertEquals(2, jdbc.queryForObject("select QTY_HELD from RHN_SC_SCHED_SLOT_POOL where ID_SVC_SCHED = ?",
                Integer.class, Long.valueOf(scheduleId)));

        mockMvc.perform(post("/api/billing/payment-orders/recovery").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"batchCode\":\"PIN-RECOVERY-%s\",\"limit\":20}".formatted(suffix)))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/billing/registration-intents/{intentId}", intent.get("id").asString())
                        .with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMPLETED"));
        assertEquals(order.get("id").asLong(), jdbc.queryForObject(
                "select ID_PAY_ORDER from RHN_BIL_REG_BIL_INTENT where ID_REG_BIL_INTENT = ?", Long.class,
                intent.get("id").asLong()));
    }

    @Test
    void failed_payment_order_unpins_the_hold_so_another_patient_can_take_the_slot_after_the_grace_period() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String scheduleId = createTodaySchedule(suffix, 1);
        JsonNode intent = createIntent(createResident("A" + suffix), scheduleId, "UNPIN-A-" + suffix);
        long holdId = intent.get("slotHoldId").asLong();
        JsonNode order = createWechatOrder(intent, "UNPIN-PAY-" + suffix);
        java.sql.Timestamp pinned = jdbc.queryForObject("select DT_EXPIRES from RHN_SC_SCHED_SLOT_HOLD where ID_SCHED_SLOT_HOLD = ?",
                java.sql.Timestamp.class, holdId);

        ReceiptAdapterConfiguration.FAILING_ORDER_NOS.add(order.get("orderNo").asString());
        try {
            mockMvc.perform(post("/api/billing/payment-orders/{id}/query", order.get("id").asLong()).with(rhnWorkContext()))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("FAILED"));
        } finally {
            ReceiptAdapterConfiguration.FAILING_ORDER_NOS.clear();
        }
        java.sql.Timestamp restored = jdbc.queryForObject("select DT_EXPIRES from RHN_SC_SCHED_SLOT_HOLD where ID_SCHED_SLOT_HOLD = ?",
                java.sql.Timestamp.class, holdId);
        org.junit.jupiter.api.Assertions.assertTrue(restored.before(pinned) || restored.equals(pinned),
                "失败后暂占不应继续钉在排班结束");
        org.junit.jupiter.api.Assertions.assertTrue(restored.toInstant().isBefore(Instant.now().plusSeconds(16 * 60)));

        // 宽限期过后：另一患者预占时常规清理释放原暂占，号源可被占用。
        jdbc.update("update RHN_SC_SCHED_SLOT_HOLD set DT_CREATED = ?, DT_EXPIRES = ? where ID_SCHED_SLOT_HOLD = ?",
                java.sql.Timestamp.from(Instant.now().minusSeconds(1200)), java.sql.Timestamp.from(Instant.now().minusSeconds(60)), holdId);
        createIntent(createResident("B" + suffix), scheduleId, "UNPIN-B-" + suffix);
        assertEquals("EXPIRED", jdbc.queryForObject("select SD_STATUS as status from RHN_SC_SCHED_SLOT_HOLD where ID_SCHED_SLOT_HOLD = ?",
                String.class, holdId));
        assertEquals(1, jdbc.queryForObject("select QTY_HELD from RHN_SC_SCHED_SLOT_POOL where ID_SVC_SCHED = ?",
                Integer.class, Long.valueOf(scheduleId)));
    }

    private JsonNode createWechatOrder(JsonNode intent, String idempotencyKey) throws Exception {
        return json(mockMvc.perform(post("/api/billing/settlements/{settlementId}/payment-orders",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"idempotencyKey":"%s","businessScene":"REGISTRATION",
                                 "paymentSceneCode":"CASHIER","paymentMethodCode":"WECHAT","amount":10.00}
                                """.formatted(idempotencyKey)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
    }

    private void markOrder(JsonNode order, String status) {
        jdbc.update("update RHN_BIL_PAY_ORDER set SD_STATUS = ? where ID_PAY_ORDER = ?", status, order.get("id").asLong());
    }

    /** 在租户级覆盖“挂号医保结算时机”参数；测试方法结束后由数据库重置清除，缓存在此刷新。 */
    private void useInsuranceTiming(String timing) {
        jdbc.update("""
                insert into RHN_SYS_PARAM_VAL (
                    ID_PARAM_VAL, ID_PARAM_DEF, ID_TNT, SD_SCOPE_TYPE, ID_SCOPE, SCOPE_REF, CD_SCOPE,
                    SD_VAL_MODE, JSON_VAL, SECRET_REF, FG_ACTIVE, REVISION,
                    DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED
                ) values (?, 362387869796401, ?, 'TENANT', ?, null, ?,
                    'OVERRIDE', ?, null, true, 0,
                    current_timestamp, 362387869790222, current_timestamp, 362387869790222)
                """, GlobalIds.next(), Long.valueOf(TENANT), Long.valueOf(TENANT), "TENANT:" + TENANT,
                "{\"timing\":\"" + timing + "\"}");
        configurationCache.invalidateAll();
    }

    private long insertCoverage(String residentId) {
        long coverageId = GlobalIds.next();
        jdbc.update("insert into RHN_INS_PAT_COVER (ID_PAT_COVER, REVISION, ID_TNT, ID_PAT, CD_COVER_TYPE, " +
                        "NA_PAYER, CD_MEMBER_NO, FG_PRIMARY_FLAG, DA_VALID_FROM, SD_STATUS, " +
                        "DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED) " +
                        "values (?, 0, ?, ?, '01', '测试医保基金', 'PSN-TEST', true, ?, 'ACTIVE', ?, 'test', ?, 'test')",
                coverageId, Long.valueOf(TENANT), Long.valueOf(residentId), LocalDate.now(), Instant.now(), Instant.now());
        return coverageId;
    }

    @Test
    void insurance_registration_defaults_to_visit_unified_and_defers_fee_to_the_encounter_account() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        long coverageId = insertCoverage(residentId);
        String scheduleId = createTodaySchedule(suffix, 1);
        mockMvc.perform(get("/api/billing/registration-intents/insurance-timing")
                        .param("organizationId", ORGANIZATION).param("departmentId", DEPARTMENT).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.timing").value("VISIT_UNIFIED"));
        JsonNode intent = json(mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "scheduleId":"%s","idempotencyCode":"DEFER-%s",
                                  "registrationSource":"WINDOW","visitType":"GENERAL",
                                  "settlementMode":"MEDICAL_INSURANCE","coverageId":"%s"
                                }
                                """.formatted(residentId, ORGANIZATION, DEPARTMENT, scheduleId, suffix, coverageId)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("COMPLETED"))
                .andExpect(jsonPath("$.insuranceTiming").value("VISIT_UNIFIED"))
                .andExpect(jsonPath("$.settlementId").doesNotExist())
                .andExpect(jsonPath("$.paymentOrderId").doesNotExist())
                .andExpect(jsonPath("$.encounterId").isNotEmpty())
                .andReturn().getResponse().getContentAsString());
        String encounterId = intent.get("encounterId").asText();
        mockMvc.perform(get("/api/billing/registration-intents/insurance-timings")
                        .param("encounterIds", encounterId).with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$['" + encounterId + "']").value("VISIT_UNIFIED"));
        long accountId = intent.get("patientAccountId").asLong();
        assertEquals("OUTPATIENT", jdbc.queryForObject("select SD_ACCT_TYPE from RHN_BIL_PAT_ACCT where ID_PAT_ACCT = ?",
                String.class, accountId));
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM where ID_PAT_ACCT = ? " +
                "and SD_SRC_TYPE = 'REGISTRATION' and ID_ENC = ?", Integer.class, accountId, intent.get("encounterId").asLong()));
        assertEquals(0, jdbc.queryForObject("select count(*) from RHN_BIL_INVOICE where ID_PAT_ACCT = ?", Integer.class, accountId));
        assertEquals(0, jdbc.queryForObject("select count(*) from RHN_BIL_STL where ID_PAT_ACCT = ?", Integer.class, accountId));
        // 重放同一幂等编码不重复建就诊
        mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "scheduleId":"%s","idempotencyCode":"DEFER-%s",
                                  "registrationSource":"WINDOW","visitType":"GENERAL",
                                  "settlementMode":"MEDICAL_INSURANCE","coverageId":"%s"
                                }
                                """.formatted(residentId, ORGANIZATION, DEPARTMENT, scheduleId, suffix, coverageId)))
                .andExpect(jsonPath("$.duplicate").value(true))
                .andExpect(jsonPath("$.encounterId").value(intent.get("encounterId").asLong()));

        // 费用尚未并入任何结算单时可直接退号：冲销费用、无需退款
        mockMvc.perform(post("/api/encounters/{encounterId}/cancel", intent.get("encounterId").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"DEFER-WD-%s\",\"reason\":\"患者取消\",\"terminalCode\":\"T\"}".formatted(suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.completed").value(true))
                .andExpect(jsonPath("$.billingStatus").value("CANCELLED"));
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM " +
                "where SD_SRC_TYPE = 'REGISTRATION_REVERSAL' and ID_SRC = ?", Integer.class, intent.get("id").asLong()));
        BigDecimal balance = jdbc.queryForObject("select coalesce(sum(case when SD_DIR = 'DEBIT' then AMT_ENTRY " +
                "else -AMT_ENTRY end), 0) from RHN_BIL_LEDGER_ENTRY where ID_PAT_ACCT = ?", BigDecimal.class, accountId);
        assertEquals(0, balance.compareTo(BigDecimal.ZERO));
    }

    @Test
    void deferred_registration_fee_already_invoiced_cannot_be_withdrawn_without_refund() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        long coverageId = insertCoverage(residentId);
        String scheduleId = createTodaySchedule(suffix, 1);
        JsonNode intent = json(mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "scheduleId":"%s","idempotencyCode":"DEFER-INV-%s",
                                  "registrationSource":"WINDOW","visitType":"GENERAL",
                                  "settlementMode":"MEDICAL_INSURANCE","coverageId":"%s"
                                }
                                """.formatted(residentId, ORGANIZATION, DEPARTMENT, scheduleId, suffix, coverageId)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        // 模拟诊间统一结算已把挂号费开票
        long chargeId = jdbc.queryForObject("select ID_CHARGE_ITEM from RHN_BIL_CHARGE_ITEM where ID_PAT_ACCT = ? " +
                "and SD_SRC_TYPE = 'REGISTRATION'", Long.class, intent.get("patientAccountId").asLong());
        mockMvc.perform(post("/api/billing/accounts/{accountId}/invoices", intent.get("patientAccountId").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"invoiceNo\":\"DEFER-INV-NO-%s\",\"settlementScene\":\"OUTPATIENT\",\"terminalScene\":\"CASHIER\"}"
                                .formatted(suffix)))
                .andExpect(status().is2xxSuccessful());
        mockMvc.perform(post("/api/encounters/{encounterId}/cancel", intent.get("encounterId").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"DEFER-INV-WD-%s\",\"reason\":\"患者取消\",\"terminalCode\":\"T\"}".formatted(suffix)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("REGISTRATION_FEE_ALREADY_SETTLED"));
        assertEquals(0, jdbc.queryForObject("select count(*) from RHN_BIL_CHARGE_ITEM " +
                "where SD_SRC_TYPE = 'REGISTRATION_REVERSAL' and ID_SRC = ? and ID_CHARGE_ITEM <> ?", Integer.class,
                intent.get("id").asLong(), chargeId));
    }

    @Test
    void insurance_registration_at_registration_time_keeps_settlement_and_waits_for_insurance_and_payment() throws Exception {
        useInsuranceTiming("REGISTRATION");
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        long coverageId = insertCoverage(residentId);
        String scheduleId = createTodaySchedule(suffix, 1);
        mockMvc.perform(get("/api/billing/registration-intents/insurance-timing")
                        .param("organizationId", ORGANIZATION).param("departmentId", DEPARTMENT).with(rhnWorkContext()))
                .andExpect(jsonPath("$.timing").value("REGISTRATION"));
        mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "scheduleId":"%s","idempotencyCode":"AT-REG-%s",
                                  "registrationSource":"WINDOW","visitType":"GENERAL",
                                  "settlementMode":"MEDICAL_INSURANCE","coverageId":"%s"
                                }
                                """.formatted(residentId, ORGANIZATION, DEPARTMENT, scheduleId, suffix, coverageId)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("PAYMENT_PENDING"))
                .andExpect(jsonPath("$.insuranceTiming").value("REGISTRATION"))
                .andExpect(jsonPath("$.settlementId").isNotEmpty())
                .andExpect(jsonPath("$.encounterId").doesNotExist());
    }

    @Test
    void quick_insurance_requires_explicit_command_and_does_not_provision_patient_facts() throws Exception {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        String scheduleId = createTodaySchedule(suffix, 1);
        JsonNode intent = createIntent(residentId, scheduleId, "QUICK-" + suffix);
        String path = "/api/billing/settlements/" + intent.get("settlementId").asString() + "/insurance/quick-pre-settle";
        mockMvc.perform(post(path).with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post(path).with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"idempotencyKey\":\"PRE-QUICK-" + suffix + "\"}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("COVERAGE_REQUIRED"));
        assertEquals(0, jdbc.queryForObject("select count(*) from RHN_INS_PAT_COVER where ID_PAT = ?", Integer.class, Long.valueOf(residentId)));
        assertEquals(0, jdbc.queryForObject("select count(*) from RHN_INS_CLAIM where ID_STL = ?", Integer.class,
                intent.get("settlementId").asLong()));
    }

    @Test
    void insurance_funds_reduce_patient_payment_and_mixed_tenders_finalize_the_same_settlement() throws Exception {
        useInsuranceTiming("REGISTRATION");
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String residentId = createResident(suffix);
        long coverageId = GlobalIds.next();
        jdbc.update("insert into RHN_INS_PAT_COVER (ID_PAT_COVER, REVISION, ID_TNT, ID_PAT, CD_COVER_TYPE, " +
                        "NA_PAYER, CD_MEMBER_NO, FG_PRIMARY_FLAG, DA_VALID_FROM, SD_STATUS, " +
                        "DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED) " +
                        "values (?, 0, ?, ?, '01', '测试医保基金', 'MASKED', true, ?, 'ACTIVE', ?, 'test', ?, 'test')",
                coverageId, Long.valueOf(TENANT), Long.valueOf(residentId), LocalDate.now(), Instant.now(), Instant.now());
        String scheduleId = createTodaySchedule(suffix, 1);
        JsonNode intent = json(mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "scheduleId":"%s","idempotencyCode":"INS-%s",
                                  "registrationSource":"WINDOW","visitType":"GENERAL",
                                  "settlementMode":"MEDICAL_INSURANCE","coverageId":"%s"
                                }
                                """.formatted(residentId, ORGANIZATION, DEPARTMENT, scheduleId, suffix, coverageId)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.settlementMode").value("MEDICAL_INSURANCE"))
                .andExpect(jsonPath("$.coverageId").value(coverageId))
                .andExpect(jsonPath("$.coverageTypeCode").value("01"))
                .andExpect(jsonPath("$.coveragePayerName").value("测试医保基金"))
                .andReturn().getResponse().getContentAsString());
        JsonNode settlement = json(mockMvc.perform(get("/api/billing/settlements/{settlementId}",
                                intent.get("settlementId").asString()).with(rhnWorkContext()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertEquals("SELF_PAY", settlement.get("settlementMode").asString());
        long settlementLineId = settlement.at("/lines/0/id").asLong();
        String preSettleBody = """
                {
                  "coverageId":"%s","idempotencyKey":"INS-PRE-%s","regionCode":"TEST_REGION",
                  "insuranceTypeCode":"310","organizationCode":"HOSP-001",
                  "departmentCode":"DEPT-001","practitionerCode":"DOC-001",
                  "diagnosisPayloadDigest":"SHA256-TEST-%s",
                  "serviceStartedAt":"%s",
                  "lines":[{"settlementLineId":"%s","insuranceItemCode":"INS-REG-001"}]
                }
                """.formatted(coverageId, suffix, suffix, Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS), settlementLineId);
        String preSettleUrl = "/api/billing/settlements/" + intent.get("settlementId").asString() + "/insurance/pre-settlements";
        mockMvc.perform(post(preSettleUrl).with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(preSettleBody.replaceFirst("\"serviceStartedAt\":\"[^\"]+\",", "")))
                .andExpect(status().isBadRequest());
        assertEquals(0, jdbc.queryForObject("select count(*) from RHN_INS_CLAIM where ID_STL = ?",
                Integer.class, intent.get("settlementId").asLong()));
        jdbc.update("update RHN_SYS_ORG set CD_TZ = null where ID_ORG = ?", Long.valueOf(ORGANIZATION));
        mockMvc.perform(post(preSettleUrl).with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(preSettleBody))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("INSURANCE_TIMEZONE_REQUIRED"));
        assertEquals(0, jdbc.queryForObject("select count(*) from RHN_INS_CLAIM where ID_STL = ?",
                Integer.class, intent.get("settlementId").asLong()));
        jdbc.update("update RHN_SYS_ORG set CD_TZ = ? where ID_ORG = ?", "Asia/Shanghai", Long.valueOf(ORGANIZATION));
        JsonNode claim = json(mockMvc.perform(post(preSettleUrl).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content(preSettleBody))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("PRE_SETTLEMENT_PENDING"))
                .andReturn().getResponse().getContentAsString());
        mockMvc.perform(get("/api/billing/insurance-claims/recovery-worklist").with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].claimId").value(claim.get("claimId").asLong()))
                .andExpect(jsonPath("$[0].lines[0].insuranceItemCode").value("INS-REG-001"))
                .andExpect(jsonPath("$[0].responses").isNotEmpty());
        mockMvc.perform(post("/api/billing/insurance-claims/recovery").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"batchCode\":\"INS-RECOVERY-%s\",\"limit\":20}".formatted(suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].claimId").value(claim.get("claimId").asLong()))
                .andExpect(jsonPath("$[0].status").value("PRE_SETTLED"))
                .andExpect(jsonPath("$[0].accepted").value(true));
        mockMvc.perform(post("/api/billing/insurance-claims/{claimId}/settle", claim.get("claimId").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"INS-SETTLE-%s\"}".formatted(suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("SETTLEMENT_PENDING"))
                .andExpect(jsonPath("$.responses[2].amountSource").value("REPORTED"))
                .andExpect(jsonPath("$.responses[2].insuranceFundAmount").doesNotExist())
                .andExpect(jsonPath("$.responses[2].personalAccountAmount").doesNotExist())
                .andExpect(jsonPath("$.responses[2].patientCashAmount").doesNotExist())
                .andExpect(jsonPath("$.responses[2].otherFundAmount").doesNotExist());
        assertEquals(1,jdbc.queryForObject("select count(*) from RHN_INS_CLAIM_RESP where ID_INS_CLAIM=? and SD_OPER='SETTLE' and SD_STATUS='PENDING' " +
                "and SD_AMT_SRC='REPORTED' and AMT_INS_FUND is null and AMT_PERS_ACCT is null and AMT_PAT_CASH is null and AMT_OTHER_FUND is null",Integer.class,claim.get("claimId").asLong()));
        String callbackBody = """
                {"regionCode":"TEST_REGION","externalMessageBusinessId":"CB-%s","commandCode":"CB-COMMAND-%s",
                 "settlementNo":"%s","operation":"SETTLE","externalSettlementNo":"SET-%s","status":"SUCCEEDED",
                 "insuranceFundAmount":6,"personalAccountAmount":1,"patientCashAmount":3,"otherFundAmount":0,
                 "currencyCode":"CNY","sanitizedPayload":{"verified":true}}
                """.formatted(suffix,suffix,settlement.get("settlementNo").asString(),settlement.get("settlementNo").asString());
        // Failure after the financial write must roll back the message, response and ledger together.
        org.mockito.Mockito.doThrow(com.rhn.shared.api.BusinessErrors.conflict("TEST_MARK_FAILURE","模拟处理标记写入失败"))
                .when(externalMessages).markProcessed(org.mockito.ArgumentMatchers.anyLong(),org.mockito.ArgumentMatchers.eq("InsuranceClaim"),
                        org.mockito.ArgumentMatchers.eq(claim.get("claimId").asLong()),org.mockito.ArgumentMatchers.anyLong());
        try {
            mockMvc.perform(post("/api/test/insurance-callback").with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(callbackBody))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("TEST_MARK_FAILURE"));
        } finally {
            org.mockito.Mockito.doCallRealMethod().when(externalMessages).markProcessed(org.mockito.ArgumentMatchers.anyLong(),org.mockito.ArgumentMatchers.eq("InsuranceClaim"),
                    org.mockito.ArgumentMatchers.eq(claim.get("claimId").asLong()),org.mockito.ArgumentMatchers.anyLong());
        }
        assertEquals(0,jdbc.queryForObject("select count(*) from RHN_INT_EXT_MSG where ID_BIZ_MSG = ?",Integer.class,"CB-"+suffix));
        assertEquals(0,jdbc.queryForObject("select count(*) from RHN_BIL_LEDGER_ENTRY where ID_PAT_ACCT = ? and ID_CLAIM_RESP is not null",
                Integer.class,intent.get("patientAccountId").asLong()));
        assertEquals("SETTLEMENT_PENDING",jdbc.queryForObject("select SD_STATUS from RHN_INS_CLAIM where ID_INS_CLAIM = ?",String.class,claim.get("claimId").asLong()));
        var firstQuery = insuranceQueryAsync(claim.get("claimId").asString(), "INS-SET-QUERY-" + suffix);
        var secondQuery = insuranceQueryAsync(claim.get("claimId").asString(), "INS-SET-QUERY-AGAIN-" + suffix);
        JsonNode firstQueryResult = json(firstQuery.get().getResponse().getContentAsString());
        JsonNode secondQueryResult = json(secondQuery.get().getResponse().getContentAsString());
        assertEquals("SETTLED", firstQueryResult.get("status").asString());
        assertEquals("SETTLED", secondQueryResult.get("status").asString());
        assertEquals(1, (firstQueryResult.get("duplicate").asBoolean() ? 1 : 0)
                + (secondQueryResult.get("duplicate").asBoolean() ? 1 : 0));
        assertEquals(2, jdbc.queryForObject("select count(*) from RHN_BIL_LEDGER_ENTRY where ID_PAT_ACCT = ? " +
                "and ID_CLAIM_RESP is not null", Integer.class, intent.get("patientAccountId").asLong()));
        assertEquals(1, jdbc.queryForObject("select count(*) from RHN_INS_CLAIM_RESP where ID_INS_CLAIM = ? " +
                "and SD_OPER = 'SETTLE' and SD_STATUS = 'SUCCEEDED'", Integer.class, claim.get("claimId").asLong()));

        mockMvc.perform(post("/api/test/insurance-callback").with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(callbackBody.replace("\"currencyCode\":\"CNY\",", "")))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INSURANCE_CALLBACK_CURRENCY_REQUIRED"));
        mockMvc.perform(post("/api/test/insurance-callback").with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(callbackBody.replace("CNY","USD")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("INSURANCE_CALLBACK_CURRENCY_MISMATCH"));
        mockMvc.perform(post("/api/test/insurance-callback").with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(callbackBody))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("SETTLED")).andExpect(jsonPath("$.duplicate").value(true));
        Long processedVersion=jdbc.queryForObject("select SN_RELATED_RSRC_VER from RHN_INT_EXT_MSG where ID_BIZ_MSG = ?",Long.class,"CB-"+suffix);
        String processedAt=jdbc.queryForObject("select cast(DT_PROCSD as varchar) from RHN_INT_EXT_MSG where ID_BIZ_MSG = ?",String.class,"CB-"+suffix);
        mockMvc.perform(post("/api/test/insurance-callback").with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(callbackBody.replace("\"insuranceFundAmount\":6","\"insuranceFundAmount\":7").replace("\"patientCashAmount\":3","\"patientCashAmount\":2")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("EXTERNAL_MESSAGE_IDEMPOTENCY_CONFLICT"));

        // Once confirmed, only the original business request may replay this success.
        mockMvc.perform(post(preSettleUrl).with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(preSettleBody))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.duplicate").value(true))
                .andExpect(jsonPath("$.status").value("SETTLED"))
                .andExpect(jsonPath("$.claimId").value(claim.get("claimId").asLong()));
        for (String changed : List.of(preSettleBody.replace("SHA256-TEST-", "SHA256-CHANGED-"),
                preSettleBody.replace("DOC-001", "DOC-002"), preSettleBody.replace("INS-REG-001", "INS-REG-002"))) {
            mockMvc.perform(post(preSettleUrl).with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(changed))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("INSURANCE_IDEMPOTENCY_MISMATCH"));
        }

        mockMvc.perform(post("/api/billing/settlements/{settlementId}/payment-orders",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"idempotencyKey":"INS-OVERPAY-%s","businessScene":"REGISTRATION",
                                 "paymentSceneCode":"CASHIER","paymentMethodCode":"CASH","amount":10.00}
                                """.formatted(suffix)))
                .andExpect(status().isConflict());
        mockMvc.perform(post("/api/billing/settlements/{settlementId}/payment-orders",
                                intent.get("settlementId").asString()).with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"idempotencyKey":"INS-CASH-%s","businessScene":"REGISTRATION",
                                 "paymentSceneCode":"CASHIER","paymentMethodCode":"CASH","amount":3.00}
                                """.formatted(suffix)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("SUCCEEDED"));
        mockMvc.perform(get("/api/billing/settlements/{settlementId}", intent.get("settlementId").asString())
                        .with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("SETTLED"))
                .andExpect(jsonPath("$.tenderedAmount").value(10.0))
                .andExpect(jsonPath("$.outstandingAmount").value(0.0))
                .andExpect(jsonPath("$.tenders.length()").value(3));
        assertEquals("MEDICAL_INSURANCE", jdbc.queryForObject("select SD_STL_MODE from RHN_BIL_STL where ID_STL = ?",
                String.class, intent.get("settlementId").asLong()));
        JsonNode fundingReceipt = json(mockMvc.perform(post("/api/billing/settlements/{settlementId}/receipts", intent.get("settlementId").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {"idempotencyKey":"FUNDING-%s","receiptType":"PAPER_INVOICE","issueChannel":"CASHIER",
                                 "fiscalAuthorityCode":"TEST_FUNDING_QUEUE","payerName":"资金来源测试"}
                                """.formatted(suffix)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("REQUESTED"))
                .andReturn().getResponse().getContentAsString());
        JsonNode fundingPayload = json(jdbc.queryForObject("select JSON_PAYLOAD from RHN_INT_EXT_MSG where ID_RELATED_RSRC=? and SD_MSG_TYPE='RECEIPT_ISSUE'",
                String.class, fundingReceipt.get("id").asLong()));
        assertEquals(0, new BigDecimal("6").compareTo(fundingPayload.get("insuranceAmount").decimalValue()));
        assertEquals(0, new BigDecimal("1").compareTo(fundingPayload.get("personalAccountAmount").decimalValue()));
        assertEquals(0, new BigDecimal("3").compareTo(fundingPayload.get("patientAmount").decimalValue()));
        assertEquals(0, BigDecimal.ZERO.compareTo(fundingPayload.get("otherFundAmount").decimalValue()));
        assertEquals("REGISTRATION", fundingPayload.get("lines").get(0).get("categoryCode").asString());
        assertEquals(0, BigDecimal.ZERO.compareTo(fundingPayload.get("roundingAmount").decimalValue()));
        BigDecimal balance = jdbc.queryForObject("select coalesce(sum(case when SD_DIR = 'DEBIT' then AMT_ENTRY " +
                        "else -AMT_ENTRY end), 0) from RHN_BIL_LEDGER_ENTRY where ID_PAT_ACCT = ?", BigDecimal.class,
                intent.get("patientAccountId").asLong());
        assertEquals(0, balance.compareTo(BigDecimal.ZERO));
        assertEquals(2, jdbc.queryForObject("select count(*) from RHN_BIL_LEDGER_ENTRY where ID_PAT_ACCT = ? " +
                        "and ID_CLAIM_RESP is not null", Integer.class, intent.get("patientAccountId").asLong()));

        mockMvc.perform(post("/api/billing/insurance-claims/{claimId}/reverse", claim.get("claimId").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"INS-REVERSE-%s\",\"reason\":\"整单退费前撤销医保结算\"}"
                                .formatted(suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("REVERSED"))
                .andExpect(jsonPath("$.currentOperation").value("REVERSE"))
                .andExpect(jsonPath("$.reversalReason").value("整单退费前撤销医保结算"))
                .andExpect(jsonPath("$.reversedAt").exists());
        mockMvc.perform(post("/api/billing/insurance-claims/{claimId}/query", claim.get("claimId").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"INS-REVERSE-QUERY-%s\"}".formatted(suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("REVERSED"))
                .andExpect(jsonPath("$.duplicate").value(true));
        mockMvc.perform(post("/api/billing/insurance-claims/{claimId}/reverse", claim.get("claimId").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"INS-REVERSE-%s\",\"reason\":\"整单退费前撤销医保结算\"}"
                                .formatted(suffix)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.duplicate").value(true));
        mockMvc.perform(post("/api/billing/insurance-claims/{claimId}/reverse", claim.get("claimId").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"INS-REVERSE-%s\",\"reason\":\"不一致原因\"}"
                                .formatted(suffix)))
                .andExpect(status().isConflict());
        mockMvc.perform(get("/api/billing/settlements/{settlementId}", intent.get("settlementId").asString())
                        .with(rhnWorkContext()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PARTIAL"))
                .andExpect(jsonPath("$.settlementMode").value("MEDICAL_INSURANCE"))
                .andExpect(jsonPath("$.insuranceAmount").value(0.0))
                .andExpect(jsonPath("$.patientAmount").value(10.0))
                .andExpect(jsonPath("$.tenderedAmount").value(3.0))
                .andExpect(jsonPath("$.outstandingAmount").value(7.0))
                .andExpect(jsonPath("$.tenders.length()").value(5));
        balance = jdbc.queryForObject("select coalesce(sum(case when SD_DIR = 'DEBIT' then AMT_ENTRY " +
                        "else -AMT_ENTRY end), 0) from RHN_BIL_LEDGER_ENTRY where ID_PAT_ACCT = ?", BigDecimal.class,
                intent.get("patientAccountId").asLong());
        mockMvc.perform(post("/api/test/insurance-callback").with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(callbackBody))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("REVERSED")).andExpect(jsonPath("$.duplicate").value(true));
        assertEquals(processedVersion,jdbc.queryForObject("select SN_RELATED_RSRC_VER from RHN_INT_EXT_MSG where ID_BIZ_MSG = ?",Long.class,"CB-"+suffix));
        assertEquals(processedAt,jdbc.queryForObject("select cast(DT_PROCSD as varchar) from RHN_INT_EXT_MSG where ID_BIZ_MSG = ?",String.class,"CB-"+suffix));
        assertEquals(0, balance.compareTo(new BigDecimal("7.000000")));
        assertEquals(2, jdbc.queryForObject("select count(*) from RHN_BIL_LEDGER_ENTRY where ID_PAT_ACCT = ? " +
                        "and ID_CLAIM_RESP is not null and SD_DIR = 'DEBIT' " +
                        "and ID_LEDGER_ENTRY_RVRS is not null",
                Integer.class, intent.get("patientAccountId").asLong()));
        mockMvc.perform(post("/api/billing/receipts/{receiptId}/issue/query", fundingReceipt.get("id").asString())
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandCode\":\"FUNDING-QUERY-" + suffix + "\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("REQUESTED"));
        jdbc.update("update RHN_INS_CLAIM_RESP set SD_AMT_SRC='LEGACY_UNVERIFIED' where CD_COMMAND=?", "CB-COMMAND-"+suffix);
        mockMvc.perform(get("/api/billing/insurance-claims/{claimId}",claim.get("claimId").asString()).with(rhnWorkContext()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.responses[?(@.amountSource == 'LEGACY_UNVERIFIED')].insuranceFundAmount").value(org.hamcrest.Matchers.contains(org.hamcrest.Matchers.nullValue())));
        assertEquals(0,new BigDecimal("6").compareTo(jdbc.queryForObject("select AMT_INS_FUND from RHN_INS_CLAIM_RESP where CD_COMMAND=?",BigDecimal.class,"CB-COMMAND-"+suffix)));
        mockMvc.perform(post("/api/test/insurance-callback").with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content(callbackBody))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("INSURANCE_RESULT_AMOUNTS_UNVERIFIED"));
    }

    private JsonNode createIntent(String residentId, String scheduleId, String code) throws Exception {
        return createIntent(residentId, scheduleId, DEPARTMENT, code);
    }

    private JsonNode createIntent(String residentId, String scheduleId, String departmentId, String code) throws Exception {
        return json(mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                  "scheduleId":"%s","idempotencyCode":"%s",
                                  "registrationSource":"WINDOW","visitType":"GENERAL"
                                }
                                """.formatted(residentId, ORGANIZATION, departmentId, scheduleId, code)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
    }

    private CompletableFuture<MvcResult> createIntentAsync(String residentId, String scheduleId, String code) {
        return CompletableFuture.supplyAsync(() -> {
            try {
                return mockMvc.perform(post("/api/billing/registration-intents").with(rhnWorkContext())
                                .contentType(MediaType.APPLICATION_JSON).content("""
                                        {
                                          "residentId":"%s","organizationId":"%s","departmentId":"%s",
                                          "scheduleId":"%s","idempotencyCode":"%s",
                                          "registrationSource":"WINDOW","visitType":"GENERAL"
                                        }
                                        """.formatted(residentId, ORGANIZATION, DEPARTMENT, scheduleId, code)))
                        .andReturn();
            } catch (Exception exception) {
                throw new IllegalStateException(exception);
            }
        });
    }

    private String createResident(String suffix) throws Exception {
        return createResident(suffix, "挂号收费验收患者");
    }

    private String createResident(String suffix, String fullName) throws Exception {
        String digits = "%04d".formatted(Math.floorMod(suffix.hashCode(), 10000));
        return json(mockMvc.perform(post("/api/residents").with(rhnWorkContext())
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"fullName":"%s","identifiers":[{"system":"9","value":"33010219920303%s","useType":"SECONDARY"}],
                                 "gender":"2","birthDate":"1992-03-03"}
                                """.formatted(fullName, digits)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asString();
    }

    private String createTodaySchedule(String suffix, int capacity) throws Exception {
        LocalDate today = LocalDate.now();
        JsonNode generated = json(mockMvc.perform(post("/api/outpatient/scheduling/quick-schedules")
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "practitionerId":"362387869790223","catalogItemId":"%s",
                                  "dateFrom":"%s","dateTo":"%s","weekdays":[%d],"dayParts":["MORNING"],
                                  "morningStart":"00:00","morningEnd":"23:59","capacity":%d,
                                  "locationName":"挂号收费验收诊室","idempotencyCode":"REG-SCHEDULE-%s"
                                }
                                """.formatted(REGISTRATION_SERVICE, today, today,
                                today.getDayOfWeek().getValue(), capacity, suffix)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        return generated.at("/schedules/0/id").asString();
    }

    private String createTodayDepartmentSchedule(String suffix, int capacity) throws Exception {
        LocalDate today = LocalDate.now();
        JsonNode generated = json(mockMvc.perform(post("/api/outpatient/scheduling/quick-schedules")
                        .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON).content("""
                                {
                                  "registrationScope":"DEPARTMENT","catalogItemId":"%s",
                                  "dateFrom":"%s","dateTo":"%s","weekdays":[%d],"dayParts":["MORNING"],
                                  "morningStart":"00:00","morningEnd":"23:59","capacity":%d,
                                  "locationName":"科室号挂号验收诊室","idempotencyCode":"DEPT-SCHEDULE-%s"
                                }
                                """.formatted(REGISTRATION_SERVICE, today, today,
                                today.getDayOfWeek().getValue(), capacity, suffix)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.schedules[0].sdRegistrationScope").value("DEPARTMENT"))
                .andExpect(jsonPath("$.schedules[0].practitionerId").doesNotExist())
                .andReturn().getResponse().getContentAsString());
        return generated.at("/schedules/0/id").asString();
    }

    private CompletableFuture<MvcResult> insuranceQueryAsync(String claimId, String command) {
        return CompletableFuture.supplyAsync(() -> {
            try {
                return mockMvc.perform(post("/api/billing/insurance-claims/{claimId}/query", claimId)
                                .with(rhnWorkContext()).contentType(MediaType.APPLICATION_JSON)
                                .content("{\"commandCode\":\"" + command + "\"}"))
                        .andExpect(status().isOk()).andReturn();
            } catch (Exception exception) { throw new RuntimeException(exception); }
        });
    }

    /** Test-only bridge to the already-verified adapter boundary; never packaged in the application. */
    @org.springframework.web.bind.annotation.RestController
    static class InsuranceCallbackTestController {
        private final com.rhn.billing.api.InsuranceResultDirectory results;
        InsuranceCallbackTestController(com.rhn.billing.api.InsuranceResultDirectory results) { this.results=results; }
        @org.springframework.web.bind.annotation.PostMapping("/api/test/insurance-callback")
        com.rhn.billing.api.InsuranceResultDirectory.InsuranceSettlementView accept(
                @org.springframework.web.bind.annotation.RequestBody com.rhn.billing.api.InsuranceResultDirectory.VerifiedInsuranceResult input) {
            return results.accept(input);
        }
    }

    @TestConfiguration
    static class ReceiptAdapterConfiguration {
        static final java.util.Set<String> FAILING_ORDER_NOS = java.util.concurrent.ConcurrentHashMap.newKeySet();
        @Bean
        @Order(Ordered.HIGHEST_PRECEDENCE)
        FiscalReceiptAdapter pendingThenQueryableReceiptAdapter() {
            return new FiscalReceiptAdapter() {
                @Override public boolean supports(String authority, String type) {
                    return "TEST_PENDING".equals(authority);
                }
                @Override public ReceiptResult issue(ReceiptInstruction input) {
                    return new ReceiptResult(ReceiptResult.Outcome.PENDING, "EXT-" + input.receiptRequestNo(),
                            null, null, null, null, null, "ASYNC_ACCEPTED", "财政平台处理中", null);
                }
                @Override public ReceiptResult query(String requestNo, String externalNo, String correlationId) {
                    return new ReceiptResult(ReceiptResult.Outcome.ISSUED, externalNo, "TEST", requestNo,
                            "VERIFY", "fiscal-object:" + requestNo, Instant.now(), null, null, null);
                }
                @Override public ReceiptResult voidReceipt(ReceiptAction input) {
                    return new ReceiptResult(ReceiptResult.Outcome.VOIDED, input.externalReceiptNo(), null,
                            null, null, null, Instant.now(), null, null, null);
                }
                @Override public ReceiptResult redFlush(ReceiptAction input) {
                    return new ReceiptResult(ReceiptResult.Outcome.RED_FLUSHED, "RED-" + input.receiptRequestNo(),
                            "TEST", input.receiptRequestNo(), null, null, Instant.now(), null, null, null);
                }
            };
        }

        @Bean
        InsuranceSettlementAdapter testInsuranceSettlementAdapter() {
            return new InsuranceSettlementAdapter() {
                @Override public boolean supports(String region, String type) {
                    return "TEST_REGION".equals(region) && "310".equals(type);
                }
                @Override public InsuranceResult preSettle(InsuranceInstruction input) {
                    return new InsuranceResult(InsuranceResult.Outcome.PENDING, "PRE-" + input.settlementNo(),
                            "PRE-MSG-" + input.settlementNo(), BigDecimal.ZERO, BigDecimal.ZERO,
                            BigDecimal.ZERO, BigDecimal.ZERO, "CNY", "ASYNC_ACCEPTED", "医保平台处理中", null);
                }
                @Override public InsuranceResult settle(InsuranceInstruction input, String preSettlementNo) {
                    return new InsuranceResult(InsuranceResult.Outcome.PENDING, "SET-" + input.settlementNo(),
                            "SET-MSG-" + input.settlementNo(), null, null, null, null,
                            "CNY", "ASYNC_ACCEPTED", "医保结算处理中", null);
                }
                @Override public InsuranceResult query(InsuranceQuery input) {
                    return success(input.externalSettlementNo() == null ? input.externalPreSettlementNo()
                            : input.externalSettlementNo(), "QUERY-MSG-" + input.operation() + "-" + input.claimNo());
                }
                @Override public InsuranceResult reverse(InsuranceReversal input) {
                    return new InsuranceResult(InsuranceResult.Outcome.SUCCEEDED, input.originalExternalSettlementNo(),
                            "REVERSE-MSG-" + input.settlementNo(), new BigDecimal("6.000000"),
                            new BigDecimal("1.000000"), new BigDecimal("3.000000"),
                            BigDecimal.ZERO.setScale(6), "CNY", null, null, null);
                }
                private InsuranceResult success(String externalNo, String messageId) {
                    return new InsuranceResult(InsuranceResult.Outcome.SUCCEEDED, externalNo, messageId,
                            new BigDecimal("6.000000"), new BigDecimal("1.000000"),
                            new BigDecimal("3.000000"), BigDecimal.ZERO.setScale(6), "CNY", null, null, null);
                }
            };
        }

        @Bean
        PaymentChannelAdapter pendingThenQueryablePaymentAdapter() {
            return new PaymentChannelAdapter() {
                @Override public java.util.Set<String> paymentMethods() { return java.util.Set.of("WECHAT"); }
                @Override public com.rhn.billing.api.PaymentChannelCapabilities capabilities(String method) {
                    return new com.rhn.billing.api.PaymentChannelCapabilities("REGISTRATION_TEST", com.rhn.billing.api.PaymentChannelCapabilities.PaymentInteraction.DIRECT,
                            null,true,true,true);
                }
                @Override public InitiationResult initiate(PaymentInstruction input) {
                    return InitiationResult.pending("WX-" + input.orderNo());
                }
                @Override public RefundResult refund(RefundInstruction input) {
                    return RefundResult.pending("WX-RF-" + input.orderNo());
                }
                @Override public QueryResult query(QueryInstruction input) {
                    if (FAILING_ORDER_NOS.contains(input.orderNo())) {
                        return QueryResult.failed(input.externalOrderNo(), "TEST_PAYMENT_FAILED", "测试支付失败");
                    }
                    return QueryResult.succeeded(input.externalOrderNo(), "WX-TXN-" + input.orderNo(),
                            input.expectedAmount());
                }
            };
        }
    }
}
