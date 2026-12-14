alter table RHN_EX_INP_ORDER_WF add ID_INFUS_GRP number(19);
alter table RHN_EX_INP_ORDER_WF add DES_INFUS_RATE varchar2(80 char);
create index IX_IP_ORDER_WF_INFUSION on RHN_EX_INP_ORDER_WF (ID_TNT, ID_INFUS_GRP);

alter table RHN_EX_INP_ORDER_TASK add ID_INFUS_OCC number(19);
create index IX_IP_ORDER_TASK_INFUSION on RHN_EX_INP_ORDER_TASK (ID_TNT, ID_INFUS_OCC);

comment on column RHN_EX_INP_ORDER_TASK.ID_INFUS_OCC is '该输液组次的首条执行任务标识，未成组为空';
comment on column RHN_EX_INP_ORDER_WF.ID_INFUS_GRP is '同组首条住院医嘱请求标识，未成组为空';
comment on column RHN_EX_INP_ORDER_WF.DES_INFUS_RATE is '医嘱确认的组内滴速描述，可为空';
