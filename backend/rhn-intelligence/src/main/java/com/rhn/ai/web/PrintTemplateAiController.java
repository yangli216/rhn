package com.rhn.ai.web;

import com.rhn.ai.application.PrintTemplateAiService;
import com.rhn.ai.application.PrintTemplateAiService.PrintAiGenerateCommand;
import com.rhn.ai.application.PrintTemplateAiService.PrintAiGenerationResult;
import com.rhn.ai.application.PrintTemplateAiService.PrintAiImageCommand;
import com.rhn.ai.application.PrintTemplateAiService.PrintAiModelStatusView;
import com.rhn.ai.application.PrintTemplateAiService.PrintAiPatchCommand;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/ai/print-templates")
@PreAuthorize("hasAnyAuthority('CONFIGURATION.ACCESS','ROLE_ADMIN')")
public class PrintTemplateAiController {
    private final PrintTemplateAiService service;

    public PrintTemplateAiController(PrintTemplateAiService service) {
        this.service = service;
    }

    @GetMapping("/status")
    PrintAiModelStatusView status() {
        return service.status();
    }

    @PostMapping("/generate")
    PrintAiGenerationResult generate(@Valid @RequestBody PrintAiGenerateRequest request) {
        return service.generate(new PrintAiGenerateCommand(
                request.documentDefinitionId(), request.mediaProfileId(),
                request.baselineDraftId(), request.prompt(), request.sampleKey()));
    }

    @PostMapping("/patch")
    PrintAiGenerationResult patch(@Valid @RequestBody PrintAiPatchRequest request) {
        return service.patch(new PrintAiPatchCommand(
                request.documentDefinitionId(), request.draftId(), request.mediaProfileId(),
                request.expectedRevision(), request.expectedConfigHash(), request.selectedElementId(),
                request.instruction(), request.templateName(), request.sampleKey(), request.currentConfigJson()));
    }

    @PostMapping("/from-image")
    PrintAiGenerationResult generateFromImage(@Valid @RequestBody PrintAiImageRequest request) {
        return service.generateFromImage(new PrintAiImageCommand(
                request.documentDefinitionId(), request.mediaProfileId(), request.baselineDraftId(),
                request.imageMimeType(), request.imageBase64(), request.prompt(), request.sampleKey()));
    }

    public record PrintAiGenerateRequest(
            @NotNull Long documentDefinitionId,
            Long mediaProfileId,
            Long baselineDraftId,
            @NotBlank @Size(max = 4000) String prompt,
            @Size(max = 60) String sampleKey
    ) {}

    public record PrintAiPatchRequest(
            @NotNull Long documentDefinitionId,
            @NotNull Long draftId,
            Long mediaProfileId,
            Long expectedRevision,
            @Size(max = 64) String expectedConfigHash,
            @Size(max = 80) String selectedElementId,
            @NotBlank @Size(max = 2000) String instruction,
            @Size(max = 200) String templateName,
            @Size(max = 60) String sampleKey,
            @Size(max = 200000) String currentConfigJson
    ) {}

    public record PrintAiImageRequest(
            @NotNull Long documentDefinitionId,
            Long mediaProfileId,
            Long baselineDraftId,
            @NotBlank @Size(max = 60) String imageMimeType,
            @NotBlank @Size(max = 9000000) String imageBase64,
            @Size(max = 2000) String prompt,
            @Size(max = 60) String sampleKey
    ) {}
}
