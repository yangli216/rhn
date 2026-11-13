create table RHN_AUD_AI_CALL (
    ID_CALL number(19) not null,
    ID_TNT number(19) not null,
    ID_ORG number(19),
    SD_FEATURE varchar2(100 char) not null,
    CD_PROV varchar2(100 char),
    CD_MODEL varchar2(256 char),
    DT_START timestamp(6) with time zone not null,
    DT_END timestamp(6) with time zone not null,
    NO_LATENCY number(19) not null,
    NO_FIRST number(19),
    NO_INPUT number(19),
    NO_OUTPUT number(19),
    NO_TOTAL number(19),
    SD_OUTCOME varchar2(16 char) not null,
    constraint PK_AI_CALL primary key (ID_CALL),
    constraint FK_AI_CALL_TNT foreign key (ID_TNT) references RHN_SYS_TNT (ID_TNT),
    constraint FK_AI_CALL_ORG foreign key (ID_TNT, ID_ORG) references RHN_SYS_ORG (ID_TNT, ID_ORG),
    constraint CK_AI_CALL_RESULT check (SD_OUTCOME in ('SUCCESS', 'FAILED', 'TIMEOUT', 'CANCELLED')),
    constraint CK_AI_CALL_DURATION check (NO_LATENCY >= 0 and NO_FIRST >= 0),
    constraint CK_AI_CALL_TOKENS check (NO_INPUT >= 0 and NO_OUTPUT >= 0 and NO_TOTAL >= 0)
);

create index IX_AI_CALL_TNT_START on RHN_AUD_AI_CALL (ID_TNT, DT_START);
create index IX_AI_CALL_TNT_END on RHN_AUD_AI_CALL (ID_TNT, DT_END);
create index IX_AI_CALL_ORG_START on RHN_AUD_AI_CALL (ID_TNT, ID_ORG, DT_START);
create index IX_AI_CALL_ORG_END on RHN_AUD_AI_CALL (ID_TNT, ID_ORG, DT_END);

comment on table RHN_AUD_AI_CALL is '大模型调用事实；一行代表一次已发送的业务请求，保留数值和受控维度';
comment on column RHN_AUD_AI_CALL.ID_CALL is '模型请求尝试标识，同一次真实发送只记录一次';
comment on column RHN_AUD_AI_CALL.ID_TNT is '发起请求时已确认的租户标识';
comment on column RHN_AUD_AI_CALL.ID_ORG is '发起时服务端工作机构，缺少可信机构时为空';
comment on column RHN_AUD_AI_CALL.SD_FEATURE is '请求所属业务功能编码';
comment on column RHN_AUD_AI_CALL.CD_PROV is '模型供应商编码，未提供时为空';
comment on column RHN_AUD_AI_CALL.CD_MODEL is '本次调用的模型标识，未提供时为空';
comment on column RHN_AUD_AI_CALL.DT_START is '本次请求发起时间，请求频率按此时间归属';
comment on column RHN_AUD_AI_CALL.DT_END is '本次请求完成时间，Token 吞吐按此时间归属';
comment on column RHN_AUD_AI_CALL.NO_LATENCY is '整次请求耗时（毫秒）';
comment on column RHN_AUD_AI_CALL.NO_FIRST is '首个非空可见内容的等待时长（毫秒），未采集时为空';
comment on column RHN_AUD_AI_CALL.NO_INPUT is '供应商上报的输入 Token 数，未上报时为空';
comment on column RHN_AUD_AI_CALL.NO_OUTPUT is '供应商上报的输出 Token 数，未上报时为空';
comment on column RHN_AUD_AI_CALL.NO_TOTAL is '供应商上报的总 Token 数，未上报时为空';
comment on column RHN_AUD_AI_CALL.SD_OUTCOME is '已发送调用的结局：成功、失败、超时或取消';

create table RHN_AUD_AI_COLLECT (
    ID_COLLECT number(10) not null,
    DT_START timestamp(6) with time zone,
    constraint PK_AI_COLLECT primary key (ID_COLLECT),
    constraint CK_AI_COLLECT_SINGLE check (ID_COLLECT = 1)
);

insert into RHN_AUD_AI_COLLECT (ID_COLLECT, DT_START) values (1, null);

comment on table RHN_AUD_AI_COLLECT is '大模型调用采集启用记录；一行代表全库共享的采集起点，由服务启用时确定';
comment on column RHN_AUD_AI_COLLECT.ID_COLLECT is '固定值 1 对应本数据库的唯一采集启用记录';
comment on column RHN_AUD_AI_COLLECT.DT_START is '应用首次启用采集的时间，启用前为空';

create table RHN_AUD_AI_CALL_GAP (
    ID_CALL number(19) not null,
    ID_TNT number(19) not null,
    ID_ORG number(19),
    SD_FEATURE varchar2(100 char) not null,
    CD_PROV varchar2(100 char),
    CD_MODEL varchar2(256 char),
    DT_START timestamp(6) with time zone not null,
    DT_END timestamp(6) with time zone not null,
    constraint PK_AI_CALL_GAP primary key (ID_CALL),
    constraint FK_AI_GAP_TNT foreign key (ID_TNT) references RHN_SYS_TNT (ID_TNT),
    constraint FK_AI_GAP_ORG foreign key (ID_TNT, ID_ORG) references RHN_SYS_ORG (ID_TNT, ID_ORG)
);

create index IX_AI_GAP_TNT_START on RHN_AUD_AI_CALL_GAP (ID_TNT, DT_START);
create index IX_AI_GAP_TNT_END on RHN_AUD_AI_CALL_GAP (ID_TNT, DT_END);

comment on table RHN_AUD_AI_CALL_GAP is '调用事实写入缺口；一行代表一次未能持久化的调用，保留统计筛选维度和时刻';
comment on column RHN_AUD_AI_CALL_GAP.ID_CALL is '模型请求尝试标识，同一次真实发送只记录一次';
comment on column RHN_AUD_AI_CALL_GAP.ID_TNT is '发起请求时已确认的租户标识';
comment on column RHN_AUD_AI_CALL_GAP.ID_ORG is '发起时服务端工作机构，缺少可信机构时为空';
comment on column RHN_AUD_AI_CALL_GAP.SD_FEATURE is '请求所属业务功能编码';
comment on column RHN_AUD_AI_CALL_GAP.CD_PROV is '模型供应商编码，未提供时为空';
comment on column RHN_AUD_AI_CALL_GAP.CD_MODEL is '本次调用的模型标识，未提供时为空';
comment on column RHN_AUD_AI_CALL_GAP.DT_START is '本次请求发起时间，请求频率按此时间归属';
comment on column RHN_AUD_AI_CALL_GAP.DT_END is '本次请求完成时间，Token 吞吐按此时间归属';
