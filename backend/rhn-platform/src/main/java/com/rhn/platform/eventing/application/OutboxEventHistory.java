package com.rhn.platform.eventing.application;

import com.rhn.platform.eventing.api.DomainEventEnvelope;
import com.rhn.platform.eventing.api.DomainEventHistory;
import com.rhn.platform.eventing.infrastructure.OutboxEventRepository;
import com.rhn.shared.json.JsonCodec;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.Collection;
import java.util.List;

@Service
class OutboxEventHistory implements DomainEventHistory {
    private static final int MAX_LIMIT = 500;
    private final OutboxEventRepository repository;
    private final JsonCodec jsonCodec;

    OutboxEventHistory(OutboxEventRepository repository, JsonCodec jsonCodec) {
        this.repository = repository;
        this.jsonCodec = jsonCodec;
    }

    @Override
    @Transactional(readOnly = true)
    public List<DomainEventEnvelope> find(Long tenantId, Collection<String> eventTypes, Instant from, Instant to, int limit) {
        if (eventTypes.isEmpty() || limit <= 0) return List.of();
        return repository.findHistory(tenantId, eventTypes, from, to, PageRequest.of(0, Math.min(limit, MAX_LIMIT)))
                .stream().map(event -> event.envelope(jsonCodec)).toList();
    }
}
