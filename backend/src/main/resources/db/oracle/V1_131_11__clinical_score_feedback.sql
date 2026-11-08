-- 门诊临床评分：场景开关（默认开启，仅预填量表供医生核对）与医生确认反馈追加表。
insert into RHN_SYS_PARAM_DEF (ID_PARAM_DEF, ID_PARAM_CAT, CD_PARAM_KEY, NA_PARAM_DEF, DES_PARAM_DEF, SD_VAL_TYPE, SD_CONTROL_TYPE, JSON_SCHEMA, JSON_DEFAULT_VAL, JSON_SCOPE, SD_PARAM_CAT, FG_INHRT, FG_CACHE, FG_NULLBL_VAL, SENS, SD_DISPLAY_POLICY, SD_STATUS, REVISION, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED)
select 362387869899993, ID_PARAM_CAT, 'ai.clinical.decision-scene-clinical-scores-enabled', '门诊临床评分', '按诊断预填量表，医生核对后写入病历；评分由临床知识库计算，不生成医嘱', 'BOOLEAN', 'SWITCH', '{"type":"boolean"}', 'true', '["PLATFORM","TENANT"]', 'BUSINESS', 1, 0, 0, 'NORMAL', 'PLAIN', 'ACTIVE', 0, CURRENT_TIMESTAMP, ID_USER_CREATED, CURRENT_TIMESTAMP, ID_USER_UPDATED
from RHN_SYS_PARAM_DEF where CD_PARAM_KEY = 'ai.clinical.mode'
  and not exists (select 1 from RHN_SYS_PARAM_DEF where CD_PARAM_KEY = 'ai.clinical.decision-scene-clinical-scores-enabled');

create table RHN_AUD_AI_SCORE_FB (
    ID_FB NUMBER(19) not null,
    ID_TNT NUMBER(19) not null,
    ID_ORG NUMBER(19) not null,
    ID_DEPT NUMBER(19) not null,
    ID_ENC NUMBER(19) not null,
    ID_RUN NUMBER(19) not null,
    CD_CALC VARCHAR2(32 char) not null,
    CD_COMMAND VARCHAR2(100 char) not null,
    CD_REQUEST_HASH VARCHAR2(64 char) not null,
    ID_USER_ACTOR VARCHAR2(100 char) not null,
    DT_CREATED timestamp with time zone not null,
    JSON_FB clob not null,
    constraint PK_AI_SCORE_FB primary key (ID_FB),
    constraint UK_AI_SCORE_FB_CMD unique (ID_TNT,CD_COMMAND),
    constraint FK_AI_SCORE_FB_RUN foreign key (ID_RUN,ID_TNT) references RHN_AUD_AI_DCSN_RUN(ID_RUN,ID_TNT)
);
create index IX_AI_SCORE_FB_RUN on RHN_AUD_AI_SCORE_FB(ID_TNT,ID_ORG,ID_DEPT,ID_RUN);
create index IX_AI_SCORE_FB_ENC on RHN_AUD_AI_SCORE_FB(ID_TNT,ID_ENC);

comment on table RHN_AUD_AI_SCORE_FB is '门诊临床评分医生反馈；一行代表医生对一次评分运行中一个量表的一次确认提交';
comment on column RHN_AUD_AI_SCORE_FB.ID_FB is '反馈记录主键';
comment on column RHN_AUD_AI_SCORE_FB.ID_TNT is '租户标识';
comment on column RHN_AUD_AI_SCORE_FB.ID_ORG is '机构标识';
comment on column RHN_AUD_AI_SCORE_FB.ID_DEPT is '科室标识';
comment on column RHN_AUD_AI_SCORE_FB.ID_ENC is '就诊标识';
comment on column RHN_AUD_AI_SCORE_FB.ID_RUN is '关联临床评分决策运行';
comment on column RHN_AUD_AI_SCORE_FB.CD_CALC is '量表编码';
comment on column RHN_AUD_AI_SCORE_FB.CD_COMMAND is '客户端幂等命令编码';
comment on column RHN_AUD_AI_SCORE_FB.CD_REQUEST_HASH is '反馈请求内容指纹，拒绝相同命令不同内容';
comment on column RHN_AUD_AI_SCORE_FB.ID_USER_ACTOR is '确认医生身份';
comment on column RHN_AUD_AI_SCORE_FB.DT_CREATED is '提交时间';
comment on column RHN_AUD_AI_SCORE_FB.JSON_FB is '最终条目取值、医生修改项、最终分值、是否写入病历及未抗凝原因';
