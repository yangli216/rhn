package com.rhn.ai.web;

import com.rhn.ai.api.ClinicalScoreContracts.*;
import com.rhn.ai.application.ClinicalScoreService;
import com.rhn.outpatient.api.OutpatientPermissions;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/ai/clinical-assistant/encounters/{encounterId}/clinical-scores")
@PreAuthorize(OutpatientPermissions.ORDERING_ACCESS)
public class ClinicalScoreController {
    private final ClinicalScoreService service;
    public ClinicalScoreController(ClinicalScoreService service) { this.service=service; }
    @PostMapping public ClinicalScoreAssessResult assessClinicalScores(@PathVariable Long encounterId,
            @Valid @RequestBody ClinicalScoreAssessRequest input) {return service.assess(encounterId,input);}
    @PostMapping("/calculate") public ClinicalScoreCard calculateClinicalScore(@PathVariable Long encounterId,
            @Valid @RequestBody ClinicalScoreCalculateRequest input) {return service.calculate(encounterId,input);}
    @PostMapping("/{runId}/feedback") public ClinicalScoreFeedback clinicalScoreFeedback(@PathVariable Long encounterId,
            @PathVariable Long runId,@Valid @RequestBody ClinicalScoreFeedbackRequest input) {return service.feedback(encounterId,runId,input);}
}
