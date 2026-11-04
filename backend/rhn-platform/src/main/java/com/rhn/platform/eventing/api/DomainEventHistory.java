package com.rhn.platform.eventing.api;

import java.time.Instant;
import java.util.Collection;
import java.util.List;

/**
 * 业务事件留痕的只读查询。事件表只追加，本接口不提供修改或删除；调用方负责权限与载荷字段过滤。
 */
public interface DomainEventHistory {
    /** 按发生时间倒序返回 [from, to) 内指定类型的事件，最多 {@code limit} 条。 */
    List<DomainEventEnvelope> find(Long tenantId, Collection<String> eventTypes, Instant from, Instant to, int limit);
}
