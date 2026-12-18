alter table RHN_EX_INP_ORDER_WF add DT_PLANNED_START timestamp with time zone;
alter table RHN_EX_INP_ORDER_WF add CNT_FIRST_DAY number(10);
alter table RHN_EX_INP_ORDER_WF add CD_FREQ varchar2(64 char);

comment on column RHN_EX_INP_ORDER_WF.DT_PLANNED_START is '预约开始时间，为空表示立即生效';
comment on column RHN_EX_INP_ORDER_WF.CNT_FIRST_DAY is '长期医嘱首日执行次数，可为空';
comment on column RHN_EX_INP_ORDER_WF.CD_FREQ is '住院医嘱执行频次编码，支持诊疗与护理医嘱持久化频次';
