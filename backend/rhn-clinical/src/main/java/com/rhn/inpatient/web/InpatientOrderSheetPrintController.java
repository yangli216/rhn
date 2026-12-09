package com.rhn.inpatient.web;

import com.rhn.inpatient.api.InpatientPermissions;
import com.rhn.inpatient.application.InpatientOrderSheetPrintingService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/inpatient/episodes/{episodeId}/order-sheet/prints")
@PreAuthorize(InpatientPermissions.ACCESS)
public class InpatientOrderSheetPrintController {
    private final InpatientOrderSheetPrintingService printing;

    public InpatientOrderSheetPrintController(InpatientOrderSheetPrintingService printing) { this.printing = printing; }

    @GetMapping
    InpatientOrderSheetPrintingService.InpatientOrderSheetPrintStatus orderSheetPrintStatus(@PathVariable Long episodeId, @RequestParam String type) {
        return printing.status(episodeId, type);
    }

    @PostMapping
    InpatientOrderSheetPrintingService.InpatientOrderSheetPrintGeneration generateOrderSheetPrint(@PathVariable Long episodeId, @RequestParam String type,
                                                                          @Valid @RequestBody OrderSheetGenerationRequest request) {
        return printing.generate(episodeId, type, request.commandCode().trim(), request.reprintPage());
    }

    @PostMapping("/{batchId}/result")
    InpatientOrderSheetPrintingService.InpatientOrderSheetPrintBatch recordOrderSheetPaperResult(@PathVariable Long episodeId, @RequestParam String type,
                                                                          @PathVariable Long batchId,
                                                                          @Valid @RequestBody OrderSheetPaperResultRequest request) {
        return printing.markOrConfirm(episodeId, type, batchId, request.result(), request.note());
    }

    public record OrderSheetGenerationRequest(@NotBlank @Size(max = 128) String commandCode, @Positive Integer reprintPage) {}
    public record OrderSheetPaperResultRequest(@NotBlank @Size(max = 16) String result, @Size(max = 500) String note) {}
}
