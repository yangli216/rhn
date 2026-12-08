-- 打印模板制作候选记录：支撑外部智能体产物导入预检、内置AI生成/局部改稿与幂等应用。
create table RHN_META_PRINT_CAND (
    ID_PRINT_CAND NUMBER(19) not null,
    ID_TNT NUMBER(19) not null,
    ID_PRINT_DOC_DEF NUMBER(19) not null,
    ID_PRINT_MEDIA NUMBER(19) not null,
    ID_DRAFT_BASE NUMBER(19),
    ID_DRAFT_APPL NUMBER(19),
    CD_TASK VARCHAR2(100 char) not null,
    CD_DOC_TYPE VARCHAR2(80 char) not null,
    CD_SRC_KIND VARCHAR2(32 char) not null,
    NA_SRC_TOOL VARCHAR2(100 char),
    CD_ARTF_VER VARCHAR2(40 char) not null,
    ID_ARTF VARCHAR2(120 char) not null,
    CD_CNTRCT_HASH VARCHAR2(64 char) not null,
    CD_CFG_HASH VARCHAR2(64 char) not null,
    QTY_BASE_REV NUMBER(19),
    CD_BASE_HASH VARCHAR2(64 char),
    CD_IDEMP_KEY VARCHAR2(128 char),
    ID_AI_RUN VARCHAR2(120 char),
    CD_PROMPT_VER VARCHAR2(60 char),
    NA_TMPL_SUGG VARCHAR2(200 char) not null,
    CD_TMPL_SUGG VARCHAR2(100 char),
    JSON_LAYOUT_SCHEMA VARCHAR2(80 char) not null,
    JSON_ARTF clob not null,
    JSON_VLDN_RPT clob not null,
    SD_STATUS VARCHAR2(24 char) not null,
    REVISION NUMBER(19) default 0 not null,
    DT_CREATED timestamp with time zone not null,
    ID_USER_CREATED NUMBER(19) not null,
    DT_UPDATED timestamp with time zone not null,
    ID_USER_UPDATED NUMBER(19) not null,
    constraint PK_META_PRINT_CAND primary key (ID_PRINT_CAND),
    constraint CK_META_PRINT_CAND_STATUS check (SD_STATUS in ('VALIDATED', 'INVALID', 'APPLIED', 'CONFLICT'))
);

create index IX_META_PRINT_CAND_TNT on RHN_META_PRINT_CAND (ID_TNT, ID_PRINT_DOC_DEF, DT_CREATED);
create index IX_META_PRINT_CAND_HASH on RHN_META_PRINT_CAND (ID_TNT, CD_CFG_HASH);

comment on table RHN_META_PRINT_CAND is '打印模板制作候选；一行代表一次由内置AI生成或外部智能体导入预检的模板候选记录';
comment on column RHN_META_PRINT_CAND.ID_PRINT_CAND is '打印模板制作候选主键';
comment on column RHN_META_PRINT_CAND.ID_TNT is '租户标识';
comment on column RHN_META_PRINT_CAND.ID_PRINT_DOC_DEF is '目标单据定义标识';
comment on column RHN_META_PRINT_CAND.ID_PRINT_MEDIA is '目标打印介质标识';
comment on column RHN_META_PRINT_CAND.ID_DRAFT_BASE is '基线草稿标识，新建导入时为空';
comment on column RHN_META_PRINT_CAND.ID_DRAFT_APPL is '已应用落库的草稿标识';
comment on column RHN_META_PRINT_CAND.CD_TASK is '标准打印任务编码';
comment on column RHN_META_PRINT_CAND.CD_DOC_TYPE is '单据类型编码';
comment on column RHN_META_PRINT_CAND.CD_SRC_KIND is '候选来源方式';
comment on column RHN_META_PRINT_CAND.NA_SRC_TOOL is '声明来源工具名称';
comment on column RHN_META_PRINT_CAND.CD_ARTF_VER is '产物封装协议版本';
comment on column RHN_META_PRINT_CAND.ID_ARTF is '产物逻辑标识';
comment on column RHN_META_PRINT_CAND.CD_CNTRCT_HASH is '业务数据契约摘要';
comment on column RHN_META_PRINT_CAND.CD_CFG_HASH is '规范化布局配置摘要';
comment on column RHN_META_PRINT_CAND.QTY_BASE_REV is '生成时的基线草稿修订号';
comment on column RHN_META_PRINT_CAND.CD_BASE_HASH is '生成时的基线配置摘要';
comment on column RHN_META_PRINT_CAND.CD_IDEMP_KEY is '应用操作幂等键';
comment on column RHN_META_PRINT_CAND.ID_AI_RUN is '内置AI运行追踪标识';
comment on column RHN_META_PRINT_CAND.CD_PROMPT_VER is '内置AI提示词版本';
comment on column RHN_META_PRINT_CAND.NA_TMPL_SUGG is '建议模板名称';
comment on column RHN_META_PRINT_CAND.CD_TMPL_SUGG is '建议模板编码';
comment on column RHN_META_PRINT_CAND.JSON_LAYOUT_SCHEMA is '布局协议版本';
comment on column RHN_META_PRINT_CAND.JSON_ARTF is '规范化模板产物JSON';
comment on column RHN_META_PRINT_CAND.JSON_VLDN_RPT is '结构化校验报告JSON';
comment on column RHN_META_PRINT_CAND.SD_STATUS is '候选状态';
comment on column RHN_META_PRINT_CAND.REVISION is '乐观锁修订号';
comment on column RHN_META_PRINT_CAND.DT_CREATED is '创建时间';
comment on column RHN_META_PRINT_CAND.ID_USER_CREATED is '创建人标识';
comment on column RHN_META_PRINT_CAND.DT_UPDATED is '更新时间';
comment on column RHN_META_PRINT_CAND.ID_USER_UPDATED is '更新人标识';
