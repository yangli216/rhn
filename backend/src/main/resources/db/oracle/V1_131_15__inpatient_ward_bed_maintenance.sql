-- 病区/病房/床位档案维护（REQ-202611-INP00100）：
-- 1) 新增病区—临床科室多对多关联表 RHN_VIS_WARD_DEPT；
-- 2) 新增住院病房档案表 RHN_VIS_INP_ROOM_PROF（房间类型、性别限制与乐观锁版本）；
-- 3) 住院位置历史 RHN_VIS_ENC_LOC_HIST 增加不可变病区/病房/床号快照列；
-- 4) 从 RHN_VIS_INP_BED_PROF 删除床位日费率 PRICE_BED_DAY；
-- 5) 新增独立床位维护权限 INPATIENT.BED_ARCHIVE.MANAGE 及护理组普通字典 VIS_NURSING_GROUP。

alter table RHN_VIS_INP_BED_PROF drop constraint CK_VIS_INP_BED_PR_INP_BED_RATE;
alter table RHN_VIS_INP_BED_PROF drop column PRICE_BED_DAY;

create table RHN_VIS_WARD_DEPT (
    ID_WARD_DEPT number(19) not null,
    ID_TNT number(19) not null,
    ID_ORG number(19) not null,
    ID_WARD number(19) not null,
    ID_DEPT number(19) not null,
    DT_CREATED timestamp with time zone not null,
    ID_USER_CREATED number(19) not null,
    constraint PK_VIS_WARD_DEPT primary key (ID_WARD_DEPT),
    constraint UK_VIS_WARD_DEPT_TENANT unique (ID_TNT, ID_WARD_DEPT),
    constraint UK_VIS_WARD_DEPT_PAIR unique (ID_TNT, ID_WARD, ID_DEPT),
    constraint FK_VIS_WARD_DEPT_TNT foreign key (ID_TNT) references RHN_SYS_TNT (ID_TNT),
    constraint FK_VIS_WARD_DEPT_ORG foreign key (ID_TNT, ID_ORG) references RHN_SYS_ORG (ID_TNT, ID_ORG),
    constraint FK_VIS_WARD_DEPT_WARD foreign key (ID_TNT, ID_WARD) references RHN_VIS_SVC_LOC (ID_TNT, ID_SVC_LOC),
    constraint FK_VIS_WARD_DEPT_DEPT foreign key (ID_TNT, ID_ORG, ID_DEPT) references RHN_SYS_DEPT (ID_TNT, ID_ORG, ID_DEPT)
);
create index IX_VIS_WARD_DEPT_ORG_DEPT on RHN_VIS_WARD_DEPT (ID_TNT, ID_ORG, ID_DEPT);

comment on table RHN_VIS_WARD_DEPT is '病区关联科室；一行代表一个病区与一个临床科室的收治关联关系';
comment on column RHN_VIS_WARD_DEPT.ID_WARD_DEPT is '主键';
comment on column RHN_VIS_WARD_DEPT.ID_TNT is '租户标识';
comment on column RHN_VIS_WARD_DEPT.ID_ORG is '机构标识';
comment on column RHN_VIS_WARD_DEPT.ID_WARD is '病区服务位置标识';
comment on column RHN_VIS_WARD_DEPT.ID_DEPT is '关联临床科室标识';
comment on column RHN_VIS_WARD_DEPT.DT_CREATED is '创建时间';
comment on column RHN_VIS_WARD_DEPT.ID_USER_CREATED is '创建人标识';

create table RHN_VIS_INP_ROOM_PROF (
    ID_SVC_LOC_ROOM number(19) not null,
    REVISION number(19) default 0 not null,
    ID_TNT number(19) not null,
    SD_ROOM_TYPE varchar2(32 char) not null,
    SD_GENDER_RSTRCT varchar2(16 char) not null,
    DT_UPDATED timestamp with time zone not null,
    ID_USER_UPDATED number(19) not null,
    constraint PK_VIS_INP_ROOM_PROF primary key (ID_SVC_LOC_ROOM),
    constraint UK_VIS_INP_ROOM_PR_TENANT unique (ID_TNT, ID_SVC_LOC_ROOM),
    constraint CK_VIS_INP_ROOM_PR_TYPE check (SD_ROOM_TYPE in ('ORDINARY', 'SINGLE', 'ISOLATION', 'RESCUE')),
    constraint CK_VIS_INP_ROOM_PR_GEND check (SD_GENDER_RSTRCT in ('ANY', '1', '2')),
    constraint FK_VIS_INP_ROOM_PR_LOC foreign key (ID_TNT, ID_SVC_LOC_ROOM) references RHN_VIS_SVC_LOC (ID_TNT, ID_SVC_LOC)
);

comment on table RHN_VIS_INP_ROOM_PROF is '住院病房档案；一行代表一个住院病房的业务属性配置';
comment on column RHN_VIS_INP_ROOM_PROF.ID_SVC_LOC_ROOM is '病房位置标识';
comment on column RHN_VIS_INP_ROOM_PROF.REVISION is '乐观锁修订号';
comment on column RHN_VIS_INP_ROOM_PROF.ID_TNT is '租户标识';
comment on column RHN_VIS_INP_ROOM_PROF.SD_ROOM_TYPE is '病房类型';
comment on column RHN_VIS_INP_ROOM_PROF.SD_GENDER_RSTRCT is '性别限制';
comment on column RHN_VIS_INP_ROOM_PROF.DT_UPDATED is '更新时间';
comment on column RHN_VIS_INP_ROOM_PROF.ID_USER_UPDATED is '更新人标识';

alter table RHN_VIS_ENC_LOC_HIST add (
    ID_SVC_LOC_WARD number(19),
    NA_WARD_SNAP varchar2(200 char),
    ID_SVC_LOC_ROOM number(19),
    NA_ROOM_SNAP varchar2(200 char),
    CD_BED_SNAP varchar2(64 char),
    NA_BED_SNAP varchar2(200 char)
);

comment on column RHN_VIS_ENC_LOC_HIST.ID_SVC_LOC_WARD is '病区位置标识快照';
comment on column RHN_VIS_ENC_LOC_HIST.NA_WARD_SNAP is '病区名称快照';
comment on column RHN_VIS_ENC_LOC_HIST.ID_SVC_LOC_ROOM is '病房位置标识快照';
comment on column RHN_VIS_ENC_LOC_HIST.NA_ROOM_SNAP is '病房名称快照';
comment on column RHN_VIS_ENC_LOC_HIST.CD_BED_SNAP is '床位编码快照';
comment on column RHN_VIS_ENC_LOC_HIST.NA_BED_SNAP is '床号名称快照';

-- 为已存在的开发演示病房 101 补齐病房档案；仅当该开发位置存在时写入。
insert into RHN_VIS_INP_ROOM_PROF (
    ID_SVC_LOC_ROOM, REVISION, ID_TNT, SD_ROOM_TYPE, SD_GENDER_RSTRCT, DT_UPDATED, ID_USER_UPDATED
)
select loc.ID_SVC_LOC, 0, loc.ID_TNT, 'ORDINARY', 'ANY', loc.DT_UPDATED, loc.ID_USER_UPDATED
from RHN_VIS_SVC_LOC loc
where loc.SD_LOC_TYPE = 'ROOM'
  and not exists (
      select 1 from RHN_VIS_INP_ROOM_PROF prof where prof.ID_SVC_LOC_ROOM = loc.ID_SVC_LOC
  );

-- 为开发演示“综合病区”配置显式临床科室关联（内科、儿科、外科），不从护理单元猜测临床科室。
insert into RHN_VIS_WARD_DEPT (
    ID_WARD_DEPT, ID_TNT, ID_ORG, ID_WARD, ID_DEPT, DT_CREATED, ID_USER_CREATED
)
select link.ID_WARD_DEPT, w.ID_TNT, w.ID_ORG, w.ID_SVC_LOC, d.ID_DEPT, w.DT_CREATED, w.ID_USER_CREATED
from RHN_VIS_SVC_LOC w
join (
    select 362387869964301 as ID_WARD_DEPT, 362387869899001 as ID_DEPT from dual
    union all
    select 362387869964302, 362387869899004 from dual
    union all
    select 362387869964303, 362387869899005 from dual
) link on 1 = 1
join RHN_SYS_DEPT d on d.ID_TNT = w.ID_TNT and d.ID_ORG = w.ID_ORG and d.ID_DEPT = link.ID_DEPT
where w.ID_SVC_LOC = 362387869898510
  and w.SD_LOC_TYPE = 'WARD'
  and d.SD_DEPT_PROP = 'CLINICAL'
  and not exists (
      select 1 from RHN_VIS_WARD_DEPT existing
      where existing.ID_TNT = w.ID_TNT and existing.ID_WARD = w.ID_SVC_LOC and existing.ID_DEPT = d.ID_DEPT
  );

-- 独立的病区/病房/床位档案维护权限（默认授予机构管理员/门户管理员角色，护士站状态操作保持独立）。
insert into RHN_SYS_ACC_PERM (ID_ACC_PERM, ID_TNT, ID_MGMT_MOD, CD_ACC_PERM, NA_ACC_PERM, CD_ACTION, CD_RSRC, SD_STATUS)
select (select coalesce(max(ID_ACC_PERM), 0) from RHN_SYS_ACC_PERM)
       + row_number() over (order by module.ID_TNT),
       module.ID_TNT, module.ID_MGMT_MOD,
       'INPATIENT.BED_ARCHIVE.MANAGE', '维护病区病房与床位档案', 'MANAGE', 'INPATIENT_BED_ARCHIVE', 'ACTIVE'
from RHN_SYS_MGMT_MOD module
where module.CD_MGMT_MOD = 'INPATIENT'
  and not exists (
      select 1 from RHN_SYS_ACC_PERM existing
      where existing.ID_TNT = module.ID_TNT and existing.CD_ACC_PERM = 'INPATIENT.BED_ARCHIVE.MANAGE'
  );

insert into RHN_SYS_ROLE_PERM_ASSIGN (ID_ROLE_PERM_ASSIGN, ID_TNT, ID_ACC_ROLE, ID_ACC_PERM, DT_VALID_FROM, DT_CREATED)
select (select coalesce(max(ID_ROLE_PERM_ASSIGN), 0) from RHN_SYS_ROLE_PERM_ASSIGN)
       + row_number() over (order by r.ID_TNT, r.ID_ACC_ROLE, p.ID_ACC_PERM),
       r.ID_TNT, r.ID_ACC_ROLE, p.ID_ACC_PERM, current_timestamp, current_timestamp
from RHN_SYS_ACC_ROLE r
join RHN_SYS_ACC_PERM p on p.ID_TNT = r.ID_TNT
where p.CD_ACC_PERM = 'INPATIENT.BED_ARCHIVE.MANAGE'
  and r.CD_ACC_ROLE in ('PORTAL_OPERATOR', 'ORG_ADMIN')
  and not exists (
      select 1 from RHN_SYS_ROLE_PERM_ASSIGN existing
      where existing.ID_TNT = r.ID_TNT and existing.ID_ACC_ROLE = r.ID_ACC_ROLE and existing.ID_ACC_PERM = p.ID_ACC_PERM
  );

-- 护理组普通字典（可扩展）。
insert into RHN_BD_DICT_DEF (
    ID_DICT_DEF, REVISION, SD_SCOPE_TYPE, CD_SCOPE, ID_TNT, CD_DICT_DEF, NA_DICT_DEF, DES_DICT_DEF,
    SD_STATUS, DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, FG_SYS_MANAGED, ID_DICT_CAT
)
select 362387869964001, 0, 'PLATFORM', 'PLATFORM', null, 'VIS_NURSING_GROUP', '护理组',
       '住院病区床位所属护理分组，机构可按需要维护扩展。', 'ACTIVE',
       to_timestamp_tz('2026-11-30 00:00:00 +08:00', 'YYYY-MM-DD HH24:MI:SS TZH:TZM'), 362387869790222,
       to_timestamp_tz('2026-11-30 00:00:00 +08:00', 'YYYY-MM-DD HH24:MI:SS TZH:TZM'), 362387869790222, 0, 362387869963000
from dual
where not exists (select 1 from RHN_BD_DICT_DEF where CD_DICT_DEF = 'VIS_NURSING_GROUP');

insert into RHN_BD_DICT_CHG (
    ID_DICT_CHG, ID_TNT, ID_DICT_DEF_DICT, ID_DICT_ITEM, SD_CHG_TYPE, SD_TARGET_TYPE, JSON_BEFORE, JSON_AFTER,
    DES_REASON, CD_REQ, DT_CHANGED, ID_USER_CHANGED, ID_DICT_CAT, ID_DICT_ATTR_DEF
)
select 362387869964201, null, 362387869964001, null, 'CREATE_DICT', 'DICT', null,
       '{"code":"VIS_NURSING_GROUP","name":"护理组","status":"ACTIVE"}',
       '新增住院床位护理组字典', 'v1.131.15:vis-nursing-group',
       to_timestamp_tz('2026-11-30 00:00:00 +08:00', 'YYYY-MM-DD HH24:MI:SS TZH:TZM'), 362387869790222, 362387869963000, null
from dual
where not exists (select 1 from RHN_BD_DICT_CHG where ID_DICT_CHG = 362387869964201);

insert into RHN_BD_DICT_ITEM (
    ID_DICT_ITEM, ID_DICT_DEF_DICT, CD_DICT_ITEM, NA_DICT_ITEM, DES_DICT_ITEM, SN_SORT, SD_STATUS, ID_DICT_ITEM_PARENT
)
select item.ID_DICT_ITEM, 362387869964001, item.CD_DICT_ITEM, item.NA_DICT_ITEM, null, item.SN_SORT, 'ACTIVE', null
from (
    select 362387869964101 as ID_DICT_ITEM, 'GENERAL-A' as CD_DICT_ITEM, '一组' as NA_DICT_ITEM, 10 as SN_SORT from dual
    union all
    select 362387869964102, 'GROUP-B', '二组', 20 from dual
    union all
    select 362387869964103, 'GROUP-C', '三组', 30 from dual
) item
where not exists (
    select 1 from RHN_BD_DICT_ITEM existing
    where existing.ID_DICT_DEF_DICT = 362387869964001 and existing.CD_DICT_ITEM = item.CD_DICT_ITEM
);

insert into RHN_BD_DICT_CHG (
    ID_DICT_CHG, ID_TNT, ID_DICT_DEF_DICT, ID_DICT_ITEM, SD_CHG_TYPE, SD_TARGET_TYPE, JSON_BEFORE, JSON_AFTER,
    DES_REASON, CD_REQ, DT_CHANGED, ID_USER_CHANGED, ID_DICT_CAT, ID_DICT_ATTR_DEF
)
select chg.ID_DICT_CHG, null, 362387869964001, chg.ID_DICT_ITEM, 'ADD_ITEM', 'ITEM', null, chg.JSON_AFTER,
       '新增住院床位护理组字典项', 'v1.131.15:vis-nursing-group',
       to_timestamp_tz('2026-11-30 00:00:00 +08:00', 'YYYY-MM-DD HH24:MI:SS TZH:TZM'), 362387869790222, 362387869963000, null
from (
    select 362387869964202 as ID_DICT_CHG, 362387869964101 as ID_DICT_ITEM,
           '{"code":"GENERAL-A","name":"一组","parentCode":null,"sortOrder":10,"status":"ACTIVE"}' as JSON_AFTER from dual
    union all
    select 362387869964203, 362387869964102,
           '{"code":"GROUP-B","name":"二组","parentCode":null,"sortOrder":20,"status":"ACTIVE"}' from dual
    union all
    select 362387869964204, 362387869964103,
           '{"code":"GROUP-C","name":"三组","parentCode":null,"sortOrder":30,"status":"ACTIVE"}' from dual
) chg
where not exists (select 1 from RHN_BD_DICT_CHG existing where existing.ID_DICT_CHG = chg.ID_DICT_CHG);
