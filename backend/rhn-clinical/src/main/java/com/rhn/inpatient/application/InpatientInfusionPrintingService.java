package com.rhn.inpatient.application;

import com.rhn.platform.printing.api.PrintReceipt;
import com.rhn.platform.printing.api.PrintRecordView;
import com.rhn.platform.printing.api.PrintSourceRef;
import com.rhn.platform.printing.api.PrintingService;
import com.rhn.platform.printing.api.StandardPrintCommand;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;

import static com.rhn.shared.api.BusinessErrors.conflict;

@Service
public class InpatientInfusionPrintingService {
    private final InpatientInfusionPrintData data;
    private final PrintingService printing;

    public InpatientInfusionPrintingService(InpatientInfusionPrintData data, PrintingService printing) {
        this.data = data;
        this.printing = printing;
    }

    @Transactional(readOnly = true)
    public List<PrintRecordView> records(Long occurrenceId) {
        var current = data.preview(occurrenceId, InpatientInfusionPrintData.CARD);
        return printing.recordsBySource(new PrintSourceRef(InpatientInfusionPrintData.SOURCE, occurrenceId, current.encounterId()));
    }

    @Transactional
    public PrintReceipt generate(Long occurrenceId, String taskCode, String token, String templateVersionId, String commandCode) {
        data.lockOccurrence(occurrenceId);
        var current = data.preview(occurrenceId, taskCode);
        if (!current.token().equals(token)) {
            throw conflict("INPATIENT_INFUSION_PRINT_STALE", "输液组次信息已变化，请重新核对预览");
        }
        var source = new PrintSourceRef(InpatientInfusionPrintData.SOURCE, occurrenceId, current.encounterId(),
                Map.of("token", token, "templateVersionId", templateVersionId));
        long sourceVersion = InpatientPrintVersion.asVersion(token);
        return printing.submitOrReprint(new StandardPrintCommand(taskCode, source, "CLINICAL_USE", 1, commandCode),
                sourceVersion, "输液组次再次打印");
    }
}
