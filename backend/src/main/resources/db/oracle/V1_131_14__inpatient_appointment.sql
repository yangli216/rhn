-- 住院预约（预入院）独立表、业务参数与权限定义：不复用 RHN_VIS_CARE_EPISODE，避免提前占用住院号及触发在院拦截。
create table RHN_VIS_INP_APPT (
    ID_INP_APPT number(19) not null,
    REVISION number(19) default 0 not null,
    ID_TNT number(19) not null,
    ID_ORG number(19) not null,
    ID_PAT number(19) not null,
    CD_APPT_NO varchar2(64 char) not null,
    ID_SRC_ENC number(19) not null,
    ID_ORD_PRAC number(19) not null,
    ID_ORD_DEPT number(19) not null,
    ID_ADM_DEPT number(19) not null,
    ID_WARD number(19),
    DT_EXP_ADM date not null,
    CD_DIAG varchar2(64 char),
    NA_DIAG varchar2(255 char),
    ID_DIAG_CONCPT number(19),
    CD_DIAG_DOM varchar2(32 char),
    JSON_DIAG_LIST clob,
    DES_ADM_RSN varchar2(1000 char),
    SD_STATUS varchar2(32 char) not null,
    CD_ACT_LOCK varchar2(64 char),
    DES_CNCL_RSN varchar2(1000 char),
    ID_USER_CNCL number(19),
    DT_CNCL timestamp with time zone,
    ID_CARE_EPISODE number(19),
    CD_IDEM_KEY varchar2(128 char) not null,
    DT_CREATED timestamp with time zone not null,
    ID_USER_CREATED number(19) not null,
    DT_UPDATED timestamp with time zone not null,
    ID_USER_UPDATED number(19) not null,
    constraint PK_VIS_INP_APPT primary key (ID_INP_APPT),
    constraint UK_VIS_INP_APPT_NO unique (ID_TNT, ID_ORG, CD_APPT_NO),
    constraint UK_VIS_INP_APPT_IDEM unique (ID_TNT, CD_IDEM_KEY),
    constraint UK_VIS_INP_APPT_ACT unique (CD_ACT_LOCK),
    constraint CK_VIS_INP_APPT_STATUS check (SD_STATUS in ('PENDING', 'ADMITTED', 'CANCELLED', 'EXPIRED')),
    constraint FK_VIS_INP_APPT_EPISODE foreign key (ID_TNT, ID_CARE_EPISODE) references RHN_VIS_CARE_EPISODE (ID_TNT, ID_CARE_EPISODE)
);
create index IX_VIS_INP_APPT_ORG_STAT on RHN_VIS_INP_APPT (ID_TNT, ID_ORG, SD_STATUS, DT_EXP_ADM);
create index IX_VIS_INP_APPT_PAT_STAT on RHN_VIS_INP_APPT (ID_TNT, ID_PAT, SD_STATUS);
create index IX_VIS_INP_APPT_SRC_ENC on RHN_VIS_INP_APPT (ID_TNT, ID_SRC_ENC);

comment on table RHN_VIS_INP_APPT is '住院预约；一行代表门诊医生为患者开立的一次住院预约记录';
comment on column RHN_VIS_INP_APPT.ID_INP_APPT is '主键';
comment on column RHN_VIS_INP_APPT.REVISION is '乐观锁版本';
comment on column RHN_VIS_INP_APPT.ID_TNT is '租户标识';
comment on column RHN_VIS_INP_APPT.ID_ORG is '机构标识';
comment on column RHN_VIS_INP_APPT.ID_PAT is '患者标识';
comment on column RHN_VIS_INP_APPT.CD_APPT_NO is '住院预约编号';
comment on column RHN_VIS_INP_APPT.ID_SRC_ENC is '来源门诊就诊标识';
comment on column RHN_VIS_INP_APPT.ID_ORD_PRAC is '开单医生人员标识';
comment on column RHN_VIS_INP_APPT.ID_ORD_DEPT is '开单科室标识';
comment on column RHN_VIS_INP_APPT.ID_ADM_DEPT is '拟入院科室标识';
comment on column RHN_VIS_INP_APPT.ID_WARD is '拟入院病区标识；可选，未指定时为空';
comment on column RHN_VIS_INP_APPT.DT_EXP_ADM is '预计入院日期';
comment on column RHN_VIS_INP_APPT.CD_DIAG is '入院主诊断编码；未选择编码时为空';
comment on column RHN_VIS_INP_APPT.NA_DIAG is '入院主诊断名称';
comment on column RHN_VIS_INP_APPT.ID_DIAG_CONCPT is '入院主诊断疾病概念标识；未关联术语时为空';
comment on column RHN_VIS_INP_APPT.CD_DIAG_DOM is '入院主诊断领域编码；如 WESTERN 或 TCM';
comment on column RHN_VIS_INP_APPT.JSON_DIAG_LIST is '入院诊断列表快照（JSON）；默认带入门诊诊断且可调整';
comment on column RHN_VIS_INP_APPT.DES_ADM_RSN is '入院原因或备注说明';
comment on column RHN_VIS_INP_APPT.SD_STATUS is '预约状态：PENDING 待入院，ADMITTED 已入院，CANCELLED 已取消，EXPIRED 已过期';
comment on column RHN_VIS_INP_APPT.CD_ACT_LOCK is '待入院患者唯一锁键（PENDING 时为租户与患者组合，其余状态为空）';
comment on column RHN_VIS_INP_APPT.DES_CNCL_RSN is '取消预约原因；未取消时为空';
comment on column RHN_VIS_INP_APPT.ID_USER_CNCL is '取消操作人用户标识；未取消时为空';
comment on column RHN_VIS_INP_APPT.DT_CNCL is '取消预约时间；未取消时为空';
comment on column RHN_VIS_INP_APPT.ID_CARE_EPISODE is '关联住院周期标识；未办理入院时为空';
comment on column RHN_VIS_INP_APPT.CD_IDEM_KEY is '开立命令幂等键';
comment on column RHN_VIS_INP_APPT.DT_CREATED is '创建时间';
comment on column RHN_VIS_INP_APPT.ID_USER_CREATED is '创建人标识';
comment on column RHN_VIS_INP_APPT.DT_UPDATED is '更新时间';
comment on column RHN_VIS_INP_APPT.ID_USER_UPDATED is '更新人标识';

-- 机构级业务参数：住院预约有效期（天），默认 7 天，支持平台/租户/机构继承。
insert into RHN_SYS_PARAM_DEF (
    ID_PARAM_DEF, ID_PARAM_CAT, CD_PARAM_KEY, NA_PARAM_DEF, DES_PARAM_DEF, SD_VAL_TYPE, SD_CONTROL_TYPE,
    JSON_SCHEMA, JSON_DEFAULT_VAL, JSON_EXAMPLE_VAL, UNIT, CD_DICT, JSON_SCOPE, SD_PARAM_CAT,
    FG_INHRT, FG_CACHE, FG_NULLBL_VAL, SENS, SD_DISPLAY_POLICY, SD_STATUS, REVISION,
    DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, CD_DEPENDS_ON_KEY, EXPR_DEPENDS_ON_VAL, SD_DEPNCY_BEHAV
)
select (select coalesce(max(ID_PARAM_DEF), 0) + 1 from RHN_SYS_PARAM_DEF),
       cat.ID_PARAM_CAT, 'inpatient.appointment.validity-days', '住院预约有效期',
       '住院预约自预计入院日期起经过该天数仍未登记入院时视为已过期；默认 7 天', 'NUMBER', 'NUMBER',
       to_clob('{"type":"integer","minimum":1}'), to_clob('7'), to_clob('7'), '天', null,
       to_clob('["PLATFORM","TENANT","ORGANIZATION"]'), 'BUSINESS',
       1, 1, 0, 'NORMAL', 'PLAIN', 'ACTIVE', 0,
       cat.DT_CREATED, cat.ID_USER_CREATED, cat.DT_UPDATED, cat.ID_USER_UPDATED, null, null, 'DISABLE_AND_SUPPRESS'
from RHN_SYS_PARAM_CAT cat
where cat.CD_PARAM_CAT = 'INPATIENT'
  and not exists (select 1 from RHN_SYS_PARAM_DEF where CD_PARAM_KEY = 'inpatient.appointment.validity-days');

insert into RHN_SYS_PARAM_CHG (
    ID_PARAM_CHG, ID_TNT, ID_PARAM_DEF, ID_PARAM_VAL, SD_TARGET_TYPE, SD_CHG_TYPE,
    JSON_BEFORE, JSON_AFTER, DES_CHG_REASON, CD_REQ, DT_CHANGED, ID_USER_CHANGED
)
select (select coalesce(max(ID_PARAM_CHG), 0) + 1 from RHN_SYS_PARAM_CHG),
       null, def.ID_PARAM_DEF, null, 'DEFINITION', 'CREATE',
       null, to_clob('{"source":"PRODUCT_BASELINE","key":"inpatient.appointment.validity-days","status":"ACTIVE"}'),
       '初始化住院预约有效期业务参数', 'v1.131.14:inpatient.appointment.validity-days',
       def.DT_CREATED, def.ID_USER_CREATED
from RHN_SYS_PARAM_DEF def
where def.CD_PARAM_KEY = 'inpatient.appointment.validity-days'
  and not exists (select 1 from RHN_SYS_PARAM_CHG where CD_REQ = 'v1.131.14:inpatient.appointment.validity-days');

-- 住院预约权限点（按租户幂等补齐）与默认业务角色授权。
insert into RHN_SYS_ACC_PERM (ID_ACC_PERM, ID_TNT, ID_MGMT_MOD, CD_ACC_PERM, NA_ACC_PERM, CD_ACTION, CD_RSRC, SD_STATUS)
select (select coalesce(max(ID_ACC_PERM), 0) from RHN_SYS_ACC_PERM)
       + row_number() over (order by module.ID_TNT, perm.CD_ACC_PERM),
       module.ID_TNT, module.ID_MGMT_MOD, perm.CD_ACC_PERM, perm.NA_ACC_PERM, perm.CD_ACTION, perm.CD_RSRC, 'ACTIVE'
from RHN_SYS_MGMT_MOD module
join (
    select 'INPATIENT.APPOINTMENT.CREATE' as CD_ACC_PERM, '开立住院预约' as NA_ACC_PERM, 'CREATE' as CD_ACTION, 'INPATIENT_APPOINTMENT' as CD_RSRC from dual
    union all
    select 'INPATIENT.APPOINTMENT.VIEW', '查看住院预约', 'VIEW', 'INPATIENT_APPOINTMENT' from dual
    union all
    select 'INPATIENT.APPOINTMENT.CANCEL', '取消住院预约', 'CANCEL', 'INPATIENT_APPOINTMENT' from dual
) perm on 1 = 1
where module.CD_MGMT_MOD = 'INPATIENT'
  and not exists (
      select 1 from RHN_SYS_ACC_PERM existing
      where existing.ID_TNT = module.ID_TNT and existing.CD_ACC_PERM = perm.CD_ACC_PERM
  );

insert into RHN_SYS_ROLE_PERM_ASSIGN (ID_ROLE_PERM_ASSIGN, ID_TNT, ID_ACC_ROLE, ID_ACC_PERM, DT_VALID_FROM, DT_CREATED)
select (select coalesce(max(ID_ROLE_PERM_ASSIGN), 0) from RHN_SYS_ROLE_PERM_ASSIGN)
       + row_number() over (order by r.ID_TNT, r.ID_ACC_ROLE, p.ID_ACC_PERM),
       r.ID_TNT, r.ID_ACC_ROLE, p.ID_ACC_PERM, current_timestamp, current_timestamp
from RHN_SYS_ACC_ROLE r
join RHN_SYS_ACC_PERM p on p.ID_TNT = r.ID_TNT
where p.CD_ACC_PERM in ('INPATIENT.APPOINTMENT.CREATE', 'INPATIENT.APPOINTMENT.VIEW', 'INPATIENT.APPOINTMENT.CANCEL')
  and r.CD_ACC_ROLE = 'PORTAL_OPERATOR'
  and not exists (
      select 1 from RHN_SYS_ROLE_PERM_ASSIGN existing
      where existing.ID_TNT = r.ID_TNT and existing.ID_ACC_ROLE = r.ID_ACC_ROLE and existing.ID_ACC_PERM = p.ID_ACC_PERM
  );
