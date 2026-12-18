-- 住院诊断临床扩展字段（Oracle）：入院病情、治疗转归，并扩展诊断阶段支持 REVISED（修正/补充诊断）
alter table RHN_VIS_ENC_DIAG add (
    SD_ADMIT_COND varchar2(16 char),
    SD_TREAT_OUTCOME varchar2(16 char)
);

alter table RHN_VIS_ENC_DIAG drop constraint CK_VIS_ENC_DIAG_ENC_DIAG_STAGE;
alter table RHN_VIS_ENC_DIAG add constraint CK_VIS_ENC_DIAG_ENC_DIAG_STAGE
    check (SD_DIAG_STAGE in ('ENCOUNTER', 'ADMISSION', 'REVISED', 'DISCHARGE'));

alter table RHN_VIS_ENC_DIAG_REV drop constraint CK_VIS_ENC_DIAG_R_ENC_DIAG_R_1;
alter table RHN_VIS_ENC_DIAG_REV add constraint CK_VIS_ENC_DIAG_R_ENC_DIAG_R_1
    check (SD_DIAG_STAGE in ('ENCOUNTER', 'ADMISSION', 'REVISED', 'DISCHARGE'));
