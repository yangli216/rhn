create table RHN_EX_INP_ORD_SHEET_PRINT (
    ID_SHEET_PRINT number(19) primary key,
    ID_TNT number(19) not null,
    ID_CARE_EP number(19) not null,
    SD_SHEET_TYPE varchar2(16) not null,
    SN_PAGE number(10) not null,
    SN_START_LINE number(10) not null,
    SN_NEXT_LINE number(10) not null,
    SD_ACTION varchar2(16) not null,
    SD_PAPER_RESULT varchar2(16),
    CD_COMMAND varchar2(128) not null,
    ID_PRINT_JOB number(19) not null,
    JSON_TMPL clob not null,
    JSON_PAGE clob not null,
    ID_USER_CREATED number(19) not null,
    DT_CREATED timestamp with time zone not null,
    DT_DSPCH_START timestamp with time zone,
    DT_SBMT timestamp with time zone,
    ID_USER_CNFRM number(19),
    DT_CNFRM timestamp with time zone,
    DES_RESULT varchar2(500),
    constraint UK_INP_SHEET_PRINT_COMMAND unique (ID_TNT, ID_CARE_EP, SD_SHEET_TYPE, CD_COMMAND),
    constraint CK_INP_SHEET_PRINT_RESULT check (SD_PAPER_RESULT in ('PRINTED','NOT_PRINTED','PARTIAL','UNCERTAIN')),
    constraint CK_INP_SHEET_PRINT_ACTION check (SD_ACTION in ('FIRST','CONTINUE','REPRINT')),
    constraint FK_INP_SHEET_PRINT_EP foreign key (ID_TNT, ID_CARE_EP) references RHN_VIS_CARE_EPISODE (ID_TNT, ID_CARE_EPISODE),
    constraint FK_INP_SHEET_PRINT_JOB foreign key (ID_PRINT_JOB) references RHN_SYS_PRINT_JOB (ID_PRINT_JOB)
);

comment on table RHN_EX_INP_ORD_SHEET_PRINT is '住院医嘱单打印批次；一行代表一次受控打印的页位快照和纸面确认记录';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.ID_SHEET_PRINT is '医嘱单打印批次主键';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.ID_TNT is '租户标识';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.ID_CARE_EP is '住院记录标识';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.SD_SHEET_TYPE is '长期或临时医嘱单类型';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.SN_PAGE is '医嘱单逻辑页码';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.SN_START_LINE is '本批次起始物理行位，从零开始';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.SN_NEXT_LINE is '本批次完成后下一物理行位';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.SD_ACTION is '新页、续打或整页重打';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.SD_PAPER_RESULT is '人工核对的纸面结果';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.CD_COMMAND is '防重复生成的业务请求编码';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.ID_PRINT_JOB is '平台受控打印任务标识';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.JSON_TMPL is '锁定模板版本和版式快照';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.JSON_PAGE is '本页表头和医嘱快照';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.ID_USER_CREATED is '生成操作人标识';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.DT_CREATED is '打印文件生成时间';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.DT_DSPCH_START is '发起打印提交时间';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.DT_SBMT is '登记已提交时间';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.ID_USER_CNFRM is '纸面核对人标识';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.DT_CNFRM is '纸面核对登记时间';
comment on column RHN_EX_INP_ORD_SHEET_PRINT.DES_RESULT is '纸面结果说明';
