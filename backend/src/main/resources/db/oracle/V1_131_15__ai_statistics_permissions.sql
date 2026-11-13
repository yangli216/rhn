-- 数据按租户登记。模块入口和跨机构查询分别授权，生效范围由账号的实际角色授予范围决定。
insert into RHN_SYS_MGMT_MOD
    (ID_MGMT_MOD, ID_TNT, ID_MGMT_MOD_PARENT, CD_MGMT_MOD, NA_MGMT_MOD, SD_MOD_TYPE,
     ROUTE_PATH, CD_COMP, CD_ICON, SN_SORT, SD_STATUS, DT_CREATED, DT_UPDATED, REVISION)
select (select coalesce(max(ID_MGMT_MOD), 0) from RHN_SYS_MGMT_MOD)
           + row_number() over (order by t.ID_TNT, m.CD_MGMT_MOD),
       t.ID_TNT, parent.ID_MGMT_MOD, m.CD_MGMT_MOD, m.NA_MGMT_MOD, 'MODULE',
       m.ROUTE_PATH, 'ModelStatisticsPage', m.CD_ICON, m.SN_SORT, 'ACTIVE', current_timestamp, current_timestamp, 0
from RHN_SYS_TNT t
left join RHN_SYS_MGMT_MOD parent on parent.ID_TNT = t.ID_TNT and parent.CD_MGMT_MOD = 'SYSTEM_CONFIG'
cross join (
    select 'AI_USAGE' CD_MGMT_MOD, '大模型用量分析' NA_MGMT_MOD, '/settings/ai-usage' ROUTE_PATH,
           'sparkles' CD_ICON, 67 SN_SORT from dual
    union all
    select 'AI_MONITOR', '大模型运行监控', '/settings/ai-monitor', 'clinical', 68 from dual
) m;

insert into RHN_SYS_ACC_PERM
    (ID_ACC_PERM, ID_TNT, ID_MGMT_MOD, CD_ACC_PERM, NA_ACC_PERM, CD_ACTION, CD_RSRC, SD_STATUS)
select (select coalesce(max(ID_ACC_PERM), 0) from RHN_SYS_ACC_PERM)
           + row_number() over (order by m.ID_TNT, m.CD_MGMT_MOD, a.CD_ACTION),
       m.ID_TNT, m.ID_MGMT_MOD, m.CD_MGMT_MOD || '.' || a.CD_ACTION,
       a.NAME_PREFIX || m.NA_MGMT_MOD, a.CD_ACTION, m.CD_MGMT_MOD, 'ACTIVE'
from RHN_SYS_MGMT_MOD m
cross join (
    select 'VIEW' CD_ACTION, '查看本机构' NAME_PREFIX from dual
    union all
    select 'TENANT_VIEW', '查看租户全部机构' from dual
) a
where m.CD_MGMT_MOD in ('AI_USAGE', 'AI_MONITOR');

insert into RHN_SYS_ROLE_PERM_ASSIGN
    (ID_ROLE_PERM_ASSIGN, ID_TNT, ID_ACC_ROLE, ID_ACC_PERM, DT_VALID_FROM, DT_CREATED)
select (select coalesce(max(ID_ROLE_PERM_ASSIGN), 0) from RHN_SYS_ROLE_PERM_ASSIGN)
           + row_number() over (order by r.ID_TNT, r.ID_ACC_ROLE, p.ID_ACC_PERM),
       r.ID_TNT, r.ID_ACC_ROLE, p.ID_ACC_PERM, current_timestamp, current_timestamp
from RHN_SYS_ACC_ROLE r
join RHN_SYS_ACC_PERM p on p.ID_TNT = r.ID_TNT
where p.CD_ACC_PERM in ('AI_USAGE.VIEW', 'AI_MONITOR.VIEW')
   or (r.CD_ACC_ROLE = 'AI_CONFIG_ADMIN' and p.CD_ACC_PERM in ('AI_USAGE.TENANT_VIEW', 'AI_MONITOR.TENANT_VIEW'));
