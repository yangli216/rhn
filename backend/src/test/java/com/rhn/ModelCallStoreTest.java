package com.rhn;

import com.rhn.ai.application.ModelCallRecorder.Fact;
import com.rhn.ai.infrastructure.ModelCallStore;
import com.rhn.shared.id.GlobalIds;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ModelCallStoreTest extends RhnIntegrationTestSupport {
    @Autowired ModelCallStore store;
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager transactions;

    @Test
    void startupBoundaryIsIndependentOfCallsAndSurvivesRestarts() {
        var boundary = store.collectionStartedAt();
        assertThat(boundary).isPresent();
        new ModelCallStore(jdbc, transactions).run(null);
        assertThat(store.collectionStartedAt()).isEqualTo(boundary);
    }

    @Test
    void concurrentReplaysPreserveOneImmutableFactAndPartialUsage() throws Exception {
        long id = GlobalIds.next();
        var fact = fact(id, Long.valueOf(ORGANIZATION), "SUCCESS");
        var start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> { start.await(); store.append(fact); return null; });
            var second = executor.submit(() -> { start.await(); store.append(fact); return null; });
            start.countDown();
            first.get();
            second.get();
        }
        assertThat(jdbc.queryForObject("""
                select count(*) from RHN_AUD_AI_CALL
                where ID_CALL = ? and NO_INPUT = 0 and NO_OUTPUT is null and NO_TOTAL is null
                  and NO_FIRST is null and CD_PROV is null and CD_MODEL is null and SD_OUTCOME = 'SUCCESS'
                """, Integer.class, id)).isOne();
        assertThatThrownBy(() -> store.append(fact(id, Long.valueOf(ORGANIZATION), "TIMEOUT")))
                .isInstanceOf(DuplicateKeyException.class);
    }

    @Test
    void captureAndGapWritesHaveIndependentTransactionsAndKeepUnassignedScope() {
        long id = GlobalIds.next();
        var missing = fact(id, null, "FAILED");
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            store.markGap(missing);
            store.markGap(missing);
            store.append(missing);
            status.setRollbackOnly();
        });
        assertThat(jdbc.queryForObject("""
                select count(*) from RHN_AUD_AI_CALL_GAP where ID_TNT = ? and ID_CALL = ? and ID_ORG is null
                """, Integer.class, Long.valueOf(TENANT), id)).isOne();
        assertThat(jdbc.queryForObject("""
                select count(*) from RHN_AUD_AI_CALL where ID_TNT = ? and ID_CALL = ? and ID_ORG is null
                """, Integer.class, Long.valueOf(TENANT), id)).isOne();
        assertThatThrownBy(() -> store.markGap(fact(id, Long.valueOf(ORGANIZATION), "FAILED")))
                .isInstanceOf(DuplicateKeyException.class);
    }

    @Test
    void integrityErrorsSurfaceAndDoNotLeavePartialFacts() {
        long id = GlobalIds.next();
        assertThatThrownBy(() -> store.append(fact(id, Long.MIN_VALUE, "FAILED")))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> store.append(fact(id, null, "NOT_SENT")))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(jdbc.queryForObject("select count(*) from RHN_AUD_AI_CALL where ID_CALL = ?", Integer.class, id))
                .isZero();
    }

    private static Fact fact(long id, Long organization, String outcome) {
        var start = Instant.parse("2026-11-13T02:00:59.123456789Z");
        return new Fact(id, Long.valueOf(TENANT), organization, "TRIAGE", null, null,
                start, start.plusMillis(1200), 1200L, null, 0L, null, null, outcome);
    }
}
