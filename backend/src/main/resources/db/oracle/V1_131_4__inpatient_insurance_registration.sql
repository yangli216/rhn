-- 住院医保登记（国家医保 2401）结果表：登记结果与临床入院解耦，失败不影响入院，可重试。
create table RHN_VIS_INP_INS_REG (
    ID_INP_INS_REG number(19) not null,
    REVISION number(19) default 0 not null,
    ID_TNT number(19) not null,
    ID_ORG number(19) not null,
    ID_CARE_EPISODE number(19) not null,
    ID_PAT number(19) not null,
    ID_PAT_COVER number(19),
    CD_INS_TYPE varchar2(16 char),
    CD_PSN_NO varchar2(64 char),
    SD_STATUS varchar2(32 char) not null,
    CD_MDTRT varchar2(64 char),
    CD_EXT_REF varchar2(64 char),
    CD_FAIL varchar2(64 char),
    DES_FAIL_REASON varchar2(1000 char),
    QTY_ATTEMPT number(10) default 0 not null,
    DT_REG timestamp with time zone,
    DT_LAST_TRY timestamp with time zone not null,
    CD_IDEM_KEY varchar2(128 char) not null,
    DT_CREATED timestamp with time zone not null,
    ID_USER_CREATED number(19) not null,
    DT_UPDATED timestamp with time zone not null,
    ID_USER_UPDATED number(19) not null,
    constraint PK_VIS_INP_INS_REG primary key (ID_INP_INS_REG),
    constraint UK_VIS_INP_INS_REG_EPISODE unique (ID_TNT, ID_CARE_EPISODE),
    constraint UK_VIS_INP_INS_REG_IDEM unique (ID_TNT, CD_IDEM_KEY),
    constraint CK_VIS_INP_INS_REG_STATUS check (SD_STATUS in ('REGISTERED', 'FAILED')),
    constraint FK_VIS_INP_INS_REG_EPISODE foreign key (ID_TNT, ID_CARE_EPISODE) references RHN_VIS_CARE_EPISODE (ID_TNT, ID_CARE_EPISODE)
);
comment on table RHN_VIS_INP_INS_REG is '住院医保登记结果；一行代表一次住院周期在医保平台的住院登记（2401）结果';
comment on column RHN_VIS_INP_INS_REG.ID_INP_INS_REG is '主键';
comment on column RHN_VIS_INP_INS_REG.REVISION is '乐观锁版本';
comment on column RHN_VIS_INP_INS_REG.ID_TNT is '租户标识';
comment on column RHN_VIS_INP_INS_REG.ID_ORG is '机构标识';
comment on column RHN_VIS_INP_INS_REG.ID_CARE_EPISODE is '住院周期标识';
comment on column RHN_VIS_INP_INS_REG.ID_PAT is '患者标识';
comment on column RHN_VIS_INP_INS_REG.ID_PAT_COVER is '登记所用的患者保障标识；未取得参保身份时为空';
comment on column RHN_VIS_INP_INS_REG.CD_INS_TYPE is '险种类型编码，如 310、390';
comment on column RHN_VIS_INP_INS_REG.CD_PSN_NO is '医保人员编号';
comment on column RHN_VIS_INP_INS_REG.SD_STATUS is '登记状态：REGISTERED 已登记，FAILED 失败';
comment on column RHN_VIS_INP_INS_REG.CD_MDTRT is '医保就诊标识 mdtrt_id；失败时为空';
comment on column RHN_VIS_INP_INS_REG.CD_EXT_REF is '医保平台返回的外部流水；平台未返回时为空';
comment on column RHN_VIS_INP_INS_REG.CD_FAIL is '失败原因编码';
comment on column RHN_VIS_INP_INS_REG.DES_FAIL_REASON is '失败原因说明';
comment on column RHN_VIS_INP_INS_REG.QTY_ATTEMPT is '累计尝试次数';
comment on column RHN_VIS_INP_INS_REG.DT_REG is '医保登记成功时间';
comment on column RHN_VIS_INP_INS_REG.DT_LAST_TRY is '最近一次尝试时间';
comment on column RHN_VIS_INP_INS_REG.CD_IDEM_KEY is '幂等键：租户、周期与登记类型的组合';
comment on column RHN_VIS_INP_INS_REG.DT_CREATED is '创建时间';
comment on column RHN_VIS_INP_INS_REG.ID_USER_CREATED is '创建人标识';
comment on column RHN_VIS_INP_INS_REG.DT_UPDATED is '更新时间';
comment on column RHN_VIS_INP_INS_REG.ID_USER_UPDATED is '更新人标识';
