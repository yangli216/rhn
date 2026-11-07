-- 号别（普通/副高专家/专家/名医）改为排班的结构化字段，取代前后端按名称、编码关键字的判断。
-- 字典 SC_CLINIC_LEVEL：GENERAL 普通号、ASSOCIATE_EXPERT 副高专家号、EXPERT 专家号、FAMOUS 名医号。
-- 排班模板登记号别，生成的排班快照携带该值；存量按原关键字规则一次性回填，其余为 GENERAL。
alter table RHN_SC_SCHED_TMPL add SD_CLINIC_LEVEL varchar2(32) default 'GENERAL' not null;
alter table RHN_SC_SCHED_TMPL add constraint CK_SC_SCHED_TMPL_CLINIC_LEVEL
    check (SD_CLINIC_LEVEL in ('GENERAL', 'ASSOCIATE_EXPERT', 'EXPERT', 'FAMOUS'));
comment on column RHN_SC_SCHED_TMPL.SD_CLINIC_LEVEL is '号别（字典 SC_CLINIC_LEVEL：普通/副高专家/专家/名医）';
alter table RHN_SC_SVC_SCHED add SD_CLINIC_LEVEL varchar2(32) default 'GENERAL' not null;
alter table RHN_SC_SVC_SCHED add constraint CK_SC_SVC_SCHED_CLINIC_LEVEL
    check (SD_CLINIC_LEVEL in ('GENERAL', 'ASSOCIATE_EXPERT', 'EXPERT', 'FAMOUS'));
comment on column RHN_SC_SVC_SCHED.SD_CLINIC_LEVEL is '号别（字典 SC_CLINIC_LEVEL：普通/副高专家/专家/名医）';

-- 一次性回填：排班快照按服务名称、医生姓名、服务编码判断。

update RHN_SC_SVC_SCHED set SD_CLINIC_LEVEL = 'FAMOUS'
 where (lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_PRACT_SNAP, '') || coalesce(CD_SVC_SNAP, ''))) like '%名老中医%' or (lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_PRACT_SNAP, '') || coalesce(CD_SVC_SNAP, ''))) like '%名医%';
update RHN_SC_SVC_SCHED set SD_CLINIC_LEVEL = 'ASSOCIATE_EXPERT'
 where SD_CLINIC_LEVEL = 'GENERAL' and (lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_PRACT_SNAP, '') || coalesce(CD_SVC_SNAP, ''))) like '%副主任医师%';
update RHN_SC_SVC_SCHED set SD_CLINIC_LEVEL = 'EXPERT'
 where SD_CLINIC_LEVEL = 'GENERAL' and ((lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_PRACT_SNAP, '') || coalesce(CD_SVC_SNAP, ''))) like '%专家%' or (lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_PRACT_SNAP, '') || coalesce(CD_SVC_SNAP, ''))) like '%主任医师%'
   or (lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_PRACT_SNAP, '') || coalesce(CD_SVC_SNAP, ''))) like '%tcm-exp%' or (lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_PRACT_SNAP, '') || coalesce(CD_SVC_SNAP, ''))) like '%im-exp%');

-- 一次性回填：排班模板按其服务资源的名称快照、资源名称、服务编码判断。
update RHN_SC_SCHED_TMPL set SD_CLINIC_LEVEL = 'FAMOUS'
 where ID_SVC_RSRC in (select ID_SVC_RSRC from RHN_SYS_SVC_RSRC where lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_RSRC, '') || coalesce(CD_SVC_SNAP, '')) like '%名老中医%' or lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_RSRC, '') || coalesce(CD_SVC_SNAP, '')) like '%名医%');
update RHN_SC_SCHED_TMPL set SD_CLINIC_LEVEL = 'ASSOCIATE_EXPERT'
 where SD_CLINIC_LEVEL = 'GENERAL'
   and ID_SVC_RSRC in (select ID_SVC_RSRC from RHN_SYS_SVC_RSRC where lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_RSRC, '') || coalesce(CD_SVC_SNAP, '')) like '%副主任医师%');
update RHN_SC_SCHED_TMPL set SD_CLINIC_LEVEL = 'EXPERT'
 where SD_CLINIC_LEVEL = 'GENERAL'
   and ID_SVC_RSRC in (select ID_SVC_RSRC from RHN_SYS_SVC_RSRC where lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_RSRC, '') || coalesce(CD_SVC_SNAP, '')) like '%专家%' or lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_RSRC, '') || coalesce(CD_SVC_SNAP, '')) like '%主任医师%'
       or lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_RSRC, '') || coalesce(CD_SVC_SNAP, '')) like '%tcm-exp%' or lower(coalesce(NA_SVC_SNAP, '') || coalesce(NA_RSRC, '') || coalesce(CD_SVC_SNAP, '')) like '%im-exp%');
