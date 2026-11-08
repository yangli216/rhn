package com.rhn.ai.infrastructure;

import com.rhn.ai.api.ClinicalScoreContracts.ClinicalScoreFeedback;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.json.JsonCodec;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;

/** Append-only doctor confirmations of clinical scores; one row per idempotent command. */
@Repository
public class ClinicalScoreStore {
    public record StoredFeedback(String requestHash, ClinicalScoreFeedback feedback) {}
    private final JdbcTemplate jdbc;
    private final JsonCodec json;
    public ClinicalScoreStore(JdbcTemplate jdbc, JsonCodec json) { this.jdbc=jdbc; this.json=json; }

    public Optional<StoredFeedback> replay(ExecutionContext c, String command) {
        return jdbc.query("select CD_REQUEST_HASH,JSON_FB from RHN_AUD_AI_SCORE_FB where ID_TNT=? and CD_COMMAND=?",
                (r,n)->new StoredFeedback(r.getString(1),json.read(r.getString(2),ClinicalScoreFeedback.class)),c.tenantId(),command)
                .stream().findFirst();
    }
    public void append(ExecutionContext c, String command, String hash, ClinicalScoreFeedback f) {
        jdbc.update("""
                insert into RHN_AUD_AI_SCORE_FB (ID_FB,ID_TNT,ID_ORG,ID_DEPT,ID_ENC,ID_RUN,CD_CALC,CD_COMMAND,CD_REQUEST_HASH,
                    ID_USER_ACTOR,DT_CREATED,JSON_FB)
                values (?,?,?,?,?,?,?,?,?,?,?,?)
                """,f.id(),c.tenantId(),c.organizationId(),c.departmentId(),f.encounterId(),f.runId(),f.calculator(),command,hash,
                f.actor(),f.time().atOffset(ZoneOffset.UTC),json.write(f));
    }
    /** Feedback for a run visible in the current work scope (observation detail). */
    public List<ClinicalScoreFeedback> feedback(ExecutionContext c, Long runId) {
        return jdbc.query("""
                select JSON_FB from RHN_AUD_AI_SCORE_FB where ID_TNT=? and ID_ORG=? and ID_DEPT=? and ID_RUN=? order by ID_FB
                """,(r,n)->json.read(r.getString(1),ClinicalScoreFeedback.class),c.tenantId(),c.organizationId(),c.departmentId(),runId);
    }
}
