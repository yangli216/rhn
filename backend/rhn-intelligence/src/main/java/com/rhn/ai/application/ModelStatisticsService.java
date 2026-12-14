package com.rhn.ai.application;

import com.rhn.ai.api.ModelStatisticsContracts.*;
import com.rhn.ai.infrastructure.ModelCallStore;
import com.rhn.ai.infrastructure.ModelStatisticsStore;
import com.rhn.ai.infrastructure.ModelStatisticsStore.Filter;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import java.time.Duration;
import java.time.Instant;
import static com.rhn.shared.api.BusinessErrors.badRequest;

@Service
@Transactional(readOnly = true, isolation = Isolation.SERIALIZABLE)
public class ModelStatisticsService {
    private final ModelStatisticsAccess access;
    private final ModelCallStore history;
    private final ModelStatisticsStore store;

    public ModelStatisticsService(ModelStatisticsAccess access, ModelCallStore history, ModelStatisticsStore store) {
        this.access = access;
        this.history = history;
        this.store = store;
    }

    public ModelUsageResponse usage(Instant from, Instant to, String model, String feature, String scope, Long organizationId) {
        var allowed = access.resolve("USAGE", scope, organizationId);
        var filter = filter(allowed, from, to, model, feature);
        var context = context(allowed, filter, false);
        boolean hourly = Duration.between(from, to).compareTo(Duration.ofHours(48)) <= 0;
        return new ModelUsageResponse(context, hourly ? "HOUR" : "DAY", store.usageTotals(filter, false),
                allowed.tenantWide() ? store.usageTotals(filter, true) : null, store.usageTrend(filter, hourly),
                store.byModel(filter), store.byFeature(filter));
    }

    public ModelMonitorResponse monitor(Instant from, Instant to, String model, String feature, String scope, Long organizationId) {
        var allowed = access.resolve("MONITOR", scope, organizationId);
        var filter = filter(allowed, from, to, model, feature);
        return new ModelMonitorResponse(context(allowed, filter, true), store.monitorTotals(filter, false),
                allowed.tenantWide() ? store.monitorTotals(filter, true) : null, store.monitorTrend(filter));
    }

    private Filter filter(ModelStatisticsAccess.Scope allowed, Instant from, Instant to, String model, String feature) {
        if (from == null || to == null || !from.isBefore(to) || Duration.between(from, to).compareTo(Duration.ofDays(31)) > 0)
            throw badRequest("AI_STATISTICS_TIME_RANGE", "请选择起止时间，单次查询最多 31 天。");
        return new Filter(allowed.tenantId(), allowed.tenantWide() ? null : allowed.organizationId(), from, to,
                model == null || model.isBlank() ? null : model.trim(), feature == null || feature.isBlank() ? null : feature.trim());
    }

    private ModelStatisticsContext context(ModelStatisticsAccess.Scope allowed, Filter filter, boolean monitor) {
        Instant start = history.collectionStartedAt().orElse(null);
        String status = "AVAILABLE";
        if (start == null) status = "NOT_STARTED";
        else if (!filter.to().isAfter(start)) status = "BEFORE_COLLECTION";
        else if (filter.from().isBefore(start)) status = "PARTIAL";
        return new ModelStatisticsContext(filter.from(), filter.to(), "Asia/Shanghai",
                allowed.tenantWide() ? "TENANT" : "ORGANIZATION", filter.organizationId(), allowed.canViewTenant(),
                start, status, store.gapCount(filter, monitor));
    }
}
