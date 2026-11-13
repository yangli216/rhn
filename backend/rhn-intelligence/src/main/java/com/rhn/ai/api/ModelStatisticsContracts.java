package com.rhn.ai.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.swagger.v3.oas.annotations.media.Schema;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

public final class ModelStatisticsContracts {
    private ModelStatisticsContracts() {}

    public record ModelStatisticsContext(Instant from, Instant to, String timezone, String scope,
            @Schema(nullable=true) Long organizationId, boolean canViewTenant,
            @Schema(nullable=true) Instant collectionStartedAt, String historyStatus, long gapCount) {}

    public record ModelUsageTotals(long calls, @Schema(nullable=true) BigDecimal inputTokens,
            @Schema(nullable=true) BigDecimal outputTokens, @Schema(nullable=true) BigDecimal totalTokens,
            long inputSamples, long outputSamples, long totalSamples) {}

    public record ModelUsageBucket(String bucket, ModelUsageTotals totals) {}
    public record ModelUsageGroup(@Schema(nullable=true) String key, @Schema(nullable=true) String displayName, ModelUsageTotals totals) {}
    public record ModelUsageResponse(ModelStatisticsContext context, String granularity, ModelUsageTotals summary,
            @JsonInclude(JsonInclude.Include.NON_NULL) ModelUsageTotals unassigned, List<ModelUsageBucket> trend,
            List<ModelUsageGroup> byModel, List<ModelUsageGroup> byFeature) {}

    public record ModelMonitorTotals(long requests, long completed, long success, long failed, long timeouts,
            long cancelled, long totalSamples, long firstVisibleSamples, long outputSpeedSamples,
            @Schema(nullable=true) BigDecimal totalTokens, @Schema(nullable=true) Double averageLatencyMs,
            @Schema(nullable=true) BigDecimal p95LatencyMs, @Schema(nullable=true) Double averageFirstVisibleMs,
            @Schema(nullable=true) Double averageOutputTokensPerSecond) {}

    public record ModelMonitorMinute(String minute, ModelMonitorTotals totals) {}
    public record ModelMonitorResponse(ModelStatisticsContext context, ModelMonitorTotals summary,
            @JsonInclude(JsonInclude.Include.NON_NULL) ModelMonitorTotals unassigned, List<ModelMonitorMinute> trend) {}
}
