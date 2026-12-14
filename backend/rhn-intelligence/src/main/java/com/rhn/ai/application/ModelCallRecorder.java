package com.rhn.ai.application;

import com.rhn.ai.infrastructure.ModelCallStore;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.id.GlobalIds;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.concurrent.TimeUnit;

/** Collects numeric facts at the provider boundary. Callbacks never resolve the caller's scope again. */
@Service
public class ModelCallRecorder {
    private static final Logger log = LoggerFactory.getLogger(ModelCallRecorder.class);
    private static final ModelCallRecorder NOOP = new ModelCallRecorder(null, null);
    private static final Attempt IGNORED = new Attempt() {
        public void usage(Long input, Long output, Long total) {}
        public void firstVisible() {}
        public void finish(String outcome) {}
    };

    private final ExecutionContextProvider contexts;
    private final ModelCallStore store;

    @Autowired
    public ModelCallRecorder(ExecutionContextProvider contexts, ModelCallStore store) {
        this.contexts = contexts;
        this.store = store;
    }

    public static ModelCallRecorder noop() {
        return NOOP;
    }

    public interface Attempt {
        void usage(Long input, Long output, Long total);
        void firstVisible();
        void finish(String outcome);
    }

    public record Fact(long id, Long tenantId, Long organizationId, String feature, String provider,
                       String model, Instant startedAt, Instant endedAt, long durationMs, Long firstVisibleMs,
                       Long inputTokens, Long outputTokens, Long totalTokens, String outcome) {}

    public Attempt begin(String feature, String provider, String model) {
        if (store == null) return IGNORED;
        try {
            var context = contexts.requireCurrent();
            if (context.tenantId() == null) throw new IllegalStateException("Missing trusted tenant");
            return new ActiveAttempt(context.tenantId(), context.organizationId(), feature, provider, model);
        } catch (RuntimeException ex) {
            log.warn("ai_call_scope_unavailable exceptionType={}", ex.getClass().getSimpleName());
            return IGNORED;
        }
    }

    private final class ActiveAttempt implements Attempt {
        private final long id = GlobalIds.next();
        private final Instant startedAt = Instant.now();
        private final long startedNanos = System.nanoTime();
        private final Long tenantId;
        private final Long organizationId;
        private final String feature;
        private final String provider;
        private final String model;
        private Long inputTokens, outputTokens, totalTokens, firstVisibleMs;
        private boolean finished;

        ActiveAttempt(Long tenantId, Long organizationId, String feature, String provider, String model) {
            this.tenantId = tenantId;
            this.organizationId = organizationId;
            this.feature = feature;
            this.provider = provider;
            this.model = model;
        }

        @Override
        public synchronized void usage(Long input, Long output, Long total) {
            if (input != null && input >= 0) inputTokens = input;
            if (output != null && output >= 0) outputTokens = output;
            if (total != null && total >= 0) totalTokens = total;
        }

        @Override
        public synchronized void firstVisible() {
            if (firstVisibleMs == null) firstVisibleMs = elapsedMs();
        }

        private long elapsedMs() {
            return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedNanos);
        }

        @Override
        public synchronized void finish(String outcome) {
            if (finished) return;
            finished = true;
            var fact = new Fact(id, tenantId, organizationId, feature, provider, model, startedAt, Instant.now(),
                    elapsedMs(), firstVisibleMs, inputTokens, outputTokens, totalTokens, outcome);
            try {
                store.append(fact);
            } catch (RuntimeException ex) {
                log.warn("ai_call_not_persisted id={} exceptionType={}", id, ex.getClass().getSimpleName());
                try {
                    store.markGap(fact);
                } catch (RuntimeException gapError) {
                    log.warn("ai_call_gap_not_persisted id={} exceptionType={}", id, gapError.getClass().getSimpleName());
                }
            }
        }
    }
}
