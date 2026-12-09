package com.rhn.inpatient.domain;

import com.rhn.shared.id.GlobalIds;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Lob;
import jakarta.persistence.Table;

import java.time.Instant;

@Entity
@Table(name = "RHN_EX_INP_ORD_SHEET_PRINT")
public class InpatientOrderSheetPrint {
    @Id @Column(name = "ID_SHEET_PRINT") private Long id;
    @Column(name = "ID_TNT", nullable = false) private Long tenantId;
    @Column(name = "ID_CARE_EP", nullable = false) private Long episodeId;
    @Column(name = "SD_SHEET_TYPE", nullable = false) private String sheetType;
    @Column(name = "SN_PAGE", nullable = false) private int pageNo;
    @Column(name = "SN_START_LINE", nullable = false) private int startLine;
    @Column(name = "SN_NEXT_LINE", nullable = false) private int nextLine;
    @Column(name = "SD_ACTION", nullable = false) private String action;
    @Column(name = "SD_PAPER_RESULT") private String paperResult;
    @Column(name = "CD_COMMAND", nullable = false) private String commandCode;
    @Column(name = "ID_PRINT_JOB", nullable = false) private Long jobId;
    @Lob @Column(name = "JSON_TMPL", nullable = false) private String templateJson;
    @Lob @Column(name = "JSON_PAGE", nullable = false) private String pageJson;
    @Column(name = "ID_USER_CREATED", nullable = false) private Long createdBy;
    @Column(name = "DT_CREATED", nullable = false) private Instant createdAt;
    @Column(name = "DT_DSPCH_START") private Instant dispatchStartedAt;
    @Column(name = "DT_SBMT") private Instant submittedAt;
    @Column(name = "ID_USER_CNFRM") private Long confirmedBy;
    @Column(name = "DT_CNFRM") private Instant confirmedAt;
    @Column(name = "DES_RESULT") private String resultNote;

    protected InpatientOrderSheetPrint() {}

    public InpatientOrderSheetPrint(Long tenantId, Long episodeId, String sheetType, int pageNo, int startLine,
                                    int nextLine, String action, String commandCode, Long jobId, String templateJson,
                                    String pageJson, Long createdBy) {
        this.id = GlobalIds.next();
        this.tenantId = tenantId;
        this.episodeId = episodeId;
        this.sheetType = sheetType;
        this.pageNo = pageNo;
        this.startLine = startLine;
        this.nextLine = nextLine;
        this.action = action;
        this.commandCode = commandCode;
        this.jobId = jobId;
        this.templateJson = templateJson;
        this.pageJson = pageJson;
        this.createdBy = createdBy;
        this.createdAt = Instant.now();
    }

    public Long id() { return id; }
    public int pageNo() { return pageNo; }
    public int startLine() { return startLine; }
    public int nextLine() { return nextLine; }
    public String action() { return action; }
    public String paperResult() { return paperResult; }
    public String commandCode() { return commandCode; }
    public Long jobId() { return jobId; }
    public String templateJson() { return templateJson; }
    public String pageJson() { return pageJson; }
    public Long createdBy() { return createdBy; }
    public Instant createdAt() { return createdAt; }
    public Instant dispatchStartedAt() { return dispatchStartedAt; }
    public Instant submittedAt() { return submittedAt; }
    public Long confirmedBy() { return confirmedBy; }
    public Instant confirmedAt() { return confirmedAt; }
    public String resultNote() { return resultNote; }

    public boolean awaitingPaperResult() { return !"PRINTED".equals(paperResult) && !"NOT_PRINTED".equals(paperResult) && !"PARTIAL".equals(paperResult); }
    public void startDispatch() { dispatchStartedAt = Instant.now(); }
    public void markSubmitted() { if (submittedAt == null) submittedAt = Instant.now(); }
    public void recordResult(String result, String note, Long actor) {
        paperResult = result;
        resultNote = note;
        confirmedBy = actor;
        confirmedAt = Instant.now();
    }
}
