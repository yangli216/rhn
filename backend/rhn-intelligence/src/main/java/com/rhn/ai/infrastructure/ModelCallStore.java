package com.rhn.ai.infrastructure;

import com.rhn.ai.application.ModelCallRecorder.Fact;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.Optional;

@Repository
public class ModelCallStore implements ApplicationRunner {
    private static final Logger log = LoggerFactory.getLogger(ModelCallStore.class);
    private final JdbcTemplate jdbc;
    private final TransactionTemplate independent;
    private volatile boolean collectionStarted;

    public ModelCallStore(JdbcTemplate jdbc, PlatformTransactionManager transactions) {
        this.jdbc = jdbc;
        independent = new TransactionTemplate(transactions);
        independent.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    @Override
    public void run(ApplicationArguments args) {
        try {
            startCollection();
        } catch (DataAccessException unavailable) {
            log.warn("model_call_collection_start_unavailable errorType={}", unavailable.getClass().getSimpleName());
        }
    }

    public Optional<Instant> collectionStartedAt() {
        OffsetDateTime started = jdbc.queryForObject(
                "select DT_START from RHN_AUD_AI_COLLECT where ID_COLLECT = 1", OffsetDateTime.class);
        return Optional.ofNullable(started).map(OffsetDateTime::toInstant);
    }

    private synchronized void startCollection() {
        if (collectionStarted) return;
        independent.executeWithoutResult(status -> {
            int changed = jdbc.update("""
                    update RHN_AUD_AI_COLLECT set DT_START = current_timestamp
                    where ID_COLLECT = 1 and DT_START is null
                    """);
            if (changed == 0 && collectionStartedAt().isEmpty()) {
                throw new IllegalStateException("Model call collection boundary is unavailable");
            }
        });
        collectionStarted = true;
    }

    public void append(Fact fact) {
        if (!collectionStarted) startCollection();
        try {
            independent.executeWithoutResult(status -> jdbc.update("""
                    insert into RHN_AUD_AI_CALL (
                        ID_CALL, ID_TNT, ID_ORG, SD_FEATURE, CD_PROV, CD_MODEL, DT_START, DT_END,
                        NO_LATENCY, NO_FIRST, NO_INPUT, NO_OUTPUT, NO_TOTAL, SD_OUTCOME
                    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, fact.id(), fact.tenantId(), fact.organizationId(), fact.feature(), fact.provider(),
                    fact.model(), timestamp(fact.startedAt()), timestamp(fact.endedAt()), fact.durationMs(),
                    fact.firstVisibleMs(), fact.inputTokens(), fact.outputTokens(), fact.totalTokens(), fact.outcome()));
        } catch (DuplicateKeyException duplicate) {
            // Verify after the failed transaction has rolled back (PostgreSQL aborts it on duplicate key).
            Boolean replay = independent.execute(status -> jdbc.query("""
                    select ID_CALL, ID_TNT, ID_ORG, SD_FEATURE, CD_PROV, CD_MODEL, DT_START, DT_END,
                           NO_LATENCY, NO_FIRST, NO_INPUT, NO_OUTPUT, NO_TOTAL, SD_OUTCOME
                    from RHN_AUD_AI_CALL where ID_TNT = ? and ID_CALL = ?
                    """, (row, index) -> equalsStoredFact(row, fact), fact.tenantId(), fact.id())
                    .stream().findFirst().orElse(false));
            if (!Boolean.TRUE.equals(replay)) throw duplicate;
        }
    }

    public void markGap(Fact fact) {
        try {
            independent.executeWithoutResult(status -> jdbc.update("""
                    insert into RHN_AUD_AI_CALL_GAP (
                        ID_CALL, ID_TNT, ID_ORG, SD_FEATURE, CD_PROV, CD_MODEL, DT_START, DT_END
                    ) values (?, ?, ?, ?, ?, ?, ?, ?)
                    """, fact.id(), fact.tenantId(), fact.organizationId(), fact.feature(),
                    fact.provider(), fact.model(), timestamp(fact.startedAt()), timestamp(fact.endedAt())));
        } catch (DuplicateKeyException duplicate) {
            Boolean replay = independent.execute(status -> jdbc.query("""
                    select ID_CALL, ID_TNT, ID_ORG, SD_FEATURE, CD_PROV, CD_MODEL, DT_START, DT_END
                    from RHN_AUD_AI_CALL_GAP where ID_TNT = ? and ID_CALL = ?
                    """, (row, index) -> equalsAttempt(row, fact), fact.tenantId(), fact.id())
                    .stream().findFirst().orElse(false));
            if (!Boolean.TRUE.equals(replay)) throw duplicate;
        }
    }

    private static OffsetDateTime timestamp(Instant value) {
        return value.truncatedTo(ChronoUnit.MICROS).atOffset(ZoneOffset.UTC);
    }

    private static boolean equalsAttempt(ResultSet row, Fact fact) throws SQLException {
        return row.getLong("ID_CALL") == fact.id()
                && Objects.equals(row.getObject("ID_TNT", Long.class), fact.tenantId())
                && Objects.equals(row.getObject("ID_ORG", Long.class), fact.organizationId())
                && Objects.equals(row.getString("SD_FEATURE"), fact.feature())
                && Objects.equals(row.getString("CD_PROV"), fact.provider())
                && Objects.equals(row.getString("CD_MODEL"), fact.model())
                && row.getObject("DT_START", OffsetDateTime.class).isEqual(timestamp(fact.startedAt()))
                && row.getObject("DT_END", OffsetDateTime.class).isEqual(timestamp(fact.endedAt()));
    }

    private static boolean equalsStoredFact(ResultSet row, Fact fact) throws SQLException {
        return equalsAttempt(row, fact)
                && row.getLong("NO_LATENCY") == fact.durationMs()
                && Objects.equals(row.getObject("NO_FIRST", Long.class), fact.firstVisibleMs())
                && Objects.equals(row.getObject("NO_INPUT", Long.class), fact.inputTokens())
                && Objects.equals(row.getObject("NO_OUTPUT", Long.class), fact.outputTokens())
                && Objects.equals(row.getObject("NO_TOTAL", Long.class), fact.totalTokens())
                && Objects.equals(row.getString("SD_OUTCOME"), fact.outcome());
    }
}
