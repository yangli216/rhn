package com.rhn.ai.web;

import com.rhn.ai.api.ModelStatisticsContracts.ModelMonitorResponse;
import com.rhn.ai.api.ModelStatisticsContracts.ModelUsageResponse;
import com.rhn.ai.application.ModelStatisticsService;
import org.springframework.web.bind.annotation.*;
import java.time.Instant;

@RestController
@RequestMapping("/api/ai/statistics")
public class ModelStatisticsController {
    private final ModelStatisticsService statistics;
    public ModelStatisticsController(ModelStatisticsService statistics) { this.statistics = statistics; }

    @GetMapping("/usage")
    public ModelUsageResponse usage(@RequestParam Instant from, @RequestParam Instant to,
            @RequestParam(required=false) String model, @RequestParam(required=false) String feature,
            @RequestParam(required=false) String scope, @RequestParam(required=false) Long organizationId) {
        return statistics.usage(from, to, model, feature, scope, organizationId);
    }

    @GetMapping("/monitor")
    public ModelMonitorResponse monitor(@RequestParam Instant from, @RequestParam Instant to,
            @RequestParam(required=false) String model, @RequestParam(required=false) String feature,
            @RequestParam(required=false) String scope, @RequestParam(required=false) Long organizationId) {
        return statistics.monitor(from, to, model, feature, scope, organizationId);
    }
}
