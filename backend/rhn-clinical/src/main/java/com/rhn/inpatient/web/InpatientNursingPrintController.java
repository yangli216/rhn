package com.rhn.inpatient.web;

import com.rhn.inpatient.api.InpatientPermissions;
import com.rhn.inpatient.application.InpatientIdentificationPrintData;
import com.rhn.inpatient.application.InpatientInfusionPrintData;
import com.rhn.inpatient.application.InpatientInfusionPrintingService;
import com.rhn.inpatient.application.InpatientInfusionPrintData.InfusionPreview;
import com.rhn.inpatient.application.InpatientInfusionPrintData.InfusionScanView;
import com.rhn.inpatient.application.InpatientIdentificationPrintData.IdentificationPreview;
import com.rhn.inpatient.application.InpatientWardPrintData;
import com.rhn.inpatient.application.InpatientWardPrintData.Category;
import com.rhn.inpatient.application.InpatientWardPrintData.Shift;
import com.rhn.inpatient.application.InpatientWardPrintData.WardPrintPreview;
import com.rhn.platform.printing.api.PrintReceipt;
import com.rhn.platform.printing.api.PrintRecordView;
import com.rhn.platform.printing.api.PrintSourceRef;
import com.rhn.platform.printing.api.PrintingService;
import com.rhn.platform.printing.api.PrintingService.PrintSelectionTemplate;
import com.rhn.platform.printing.api.StandardPrintCommand;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/inpatient/nursing-print")
@PreAuthorize(InpatientPermissions.ACCESS)
public class InpatientNursingPrintController {
    private static final String PURPOSE = "CLINICAL_USE";
    private final InpatientIdentificationPrintData identification;
    private final InpatientWardPrintData ward;
    private final PrintingService printing;
    private final InpatientInfusionPrintData infusion;
    private final InpatientInfusionPrintingService infusionPrinting;

    public InpatientNursingPrintController(InpatientIdentificationPrintData identification, InpatientWardPrintData ward,
                                          PrintingService printing, InpatientInfusionPrintData infusion,
                                          InpatientInfusionPrintingService infusionPrinting) {
        this.identification = identification;
        this.ward = ward;
        this.printing = printing;
        this.infusion = infusion;
        this.infusionPrinting = infusionPrinting;
    }

    @GetMapping("/episodes/{episodeId}/preview")
    IdentificationPrintPreview previewIdentificationPrint(@PathVariable Long episodeId, @RequestParam IdentityDocument type) {
        var preview = identification.preview(episodeId, type.taskCode);
        return new IdentificationPrintPreview(preview, printing.selectionTemplate(type.taskCode, PURPOSE));
    }

    @GetMapping("/episodes/{episodeId}/records")
    List<PrintRecordView> identificationPrintRecords(@PathVariable Long episodeId) {
        var episode = identification.requireCurrent(episodeId);
        return printing.recordsBySource(new PrintSourceRef(InpatientIdentificationPrintData.SOURCE, episodeId, episode.encounterId()));
    }

    @PostMapping("/episodes/{episodeId}")
    PrintReceipt generateIdentificationPrint(@PathVariable Long episodeId, @RequestParam IdentityDocument type,
                                             @Valid @RequestBody PrintConfirmation confirmation) {
        var episode = identification.requireCurrent(episodeId);
        var source = new PrintSourceRef(InpatientIdentificationPrintData.SOURCE, episodeId, episode.encounterId(),
                Map.of("token", confirmation.token(), "templateVersionId", confirmation.templateVersionId()));
        return printing.submit(new StandardPrintCommand(type.taskCode, source, PURPOSE, 1, confirmation.commandCode()));
    }

    @GetMapping("/wards/{wardId}/preview")
    WardDocumentPreview previewWardNursingPrint(@PathVariable Long wardId, @RequestParam WardDocument type,
            @RequestParam LocalDate date, @RequestParam Shift shift, @RequestParam Category category) {
        var preview = ward.preview(wardId, type.taskCode, date, shift, category);
        return new WardDocumentPreview(preview, printing.selectionTemplate(type.taskCode, PURPOSE));
    }

    @GetMapping("/wards/{wardId}/records")
    List<PrintRecordView> wardNursingPrintRecords(@PathVariable Long wardId) {
        ward.requireWard(wardId);
        return printing.recordsBySource(new PrintSourceRef(InpatientWardPrintData.SOURCE, wardId, null));
    }

    @PostMapping("/wards/{wardId}")
    PrintReceipt generateWardNursingPrint(@PathVariable Long wardId, @RequestParam WardDocument type,
            @RequestParam LocalDate date, @RequestParam Shift shift, @RequestParam Category category,
            @Valid @RequestBody PrintConfirmation confirmation) {
        var source = new PrintSourceRef(InpatientWardPrintData.SOURCE, wardId, null,
                Map.of("date", date.toString(), "shift", shift.name(), "category", category.name(),
                        "token", confirmation.token(), "templateVersionId", confirmation.templateVersionId()));
        return printing.submit(new StandardPrintCommand(type.taskCode, source, PURPOSE, 1, confirmation.commandCode()));
    }

    @GetMapping("/infusions/{occurrenceId}/preview")
    InfusionDocumentPreview previewInfusionPrint(@PathVariable Long occurrenceId, @RequestParam InfusionDocument type) {
        return new InfusionDocumentPreview(infusion.preview(occurrenceId, type.taskCode), printing.selectionTemplate(type.taskCode, PURPOSE));
    }

    @GetMapping("/infusions/{occurrenceId}/records")
    List<PrintRecordView> infusionPrintRecords(@PathVariable Long occurrenceId) {
        return infusionPrinting.records(occurrenceId);
    }

    @GetMapping("/infusions/{occurrenceId}/scan")
    InfusionScanView scanInfusionCode(@PathVariable Long occurrenceId) {
        return infusion.scan(occurrenceId);
    }

    @PostMapping("/infusions/{occurrenceId}")
    PrintReceipt generateInfusionPrint(@PathVariable Long occurrenceId, @RequestParam InfusionDocument type,
                                      @Valid @RequestBody PrintConfirmation confirmation) {
        return infusionPrinting.generate(occurrenceId, type.taskCode, confirmation.token(),
                confirmation.templateVersionId(), confirmation.commandCode());
    }

    public enum InfusionDocument {
        LABEL(InpatientInfusionPrintData.LABEL), CARD(InpatientInfusionPrintData.CARD);
        private final String taskCode;
        InfusionDocument(String taskCode) { this.taskCode = taskCode; }
    }

    public record InfusionDocumentPreview(InfusionPreview document, PrintSelectionTemplate template) {}

    public enum IdentityDocument {
        WRISTBAND(InpatientIdentificationPrintData.WRISTBAND), BEDSIDE_CARD(InpatientIdentificationPrintData.BEDSIDE_CARD);
        private final String taskCode;
        IdentityDocument(String taskCode) { this.taskCode = taskCode; }
    }

    public enum WardDocument {
        EXECUTION(InpatientWardPrintData.EXECUTION), ORAL_PREPARATION(InpatientWardPrintData.ORAL_PREPARATION);
        private final String taskCode;
        WardDocument(String taskCode) { this.taskCode = taskCode; }
    }

    public record PrintConfirmation(@NotBlank @Pattern(regexp = "[a-f0-9]{64}") String token,
                                    @NotNull @Pattern(regexp = "[0-9]{1,20}") String templateVersionId,
                                    @NotBlank @Size(max = 128) String commandCode) {}
    public record IdentificationPrintPreview(IdentificationPreview document, PrintSelectionTemplate template) {}
    public record WardDocumentPreview(WardPrintPreview document, PrintSelectionTemplate template) {}
}
