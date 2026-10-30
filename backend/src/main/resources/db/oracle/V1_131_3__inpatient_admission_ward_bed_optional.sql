-- 入院登记：床位可选，入院科室与入院病区独立于床位保存。
-- 入院科室为收治的临床科室；入院病区为服务位置中的病区（WARD）节点，分床时床位必须属于该病区。
-- 历史行两列为空：视图回退到床位推导的病区与接触科室，无需回填。
alter table RHN_VIS_INP_EPISODE_DETAIL add ID_DEPT_ADM number(19);
alter table RHN_VIS_INP_EPISODE_DETAIL add ID_SVC_LOC_WARD number(19);
comment on column RHN_VIS_INP_EPISODE_DETAIL.ID_DEPT_ADM is '入院科室标识（收治的临床科室）；历史记录为空';
comment on column RHN_VIS_INP_EPISODE_DETAIL.ID_SVC_LOC_WARD is '入院病区标识（服务位置 WARD 节点）；跨病区转床时随之更新为当前病区；历史记录为空';

-- 新增住院事件类型 BED_ASSIGNED（登记后补分床位）。
alter table RHN_VIS_INP_EVT drop constraint CK_VIS_INP_EVT_INP_EVT_TYPE;
alter table RHN_VIS_INP_EVT add constraint CK_VIS_INP_EVT_INP_EVT_TYPE
    check (SD_EVT_TYPE in ('ADMITTED', 'TRANSFERRED', 'DISCHARGED', 'BED_STATUS_CHANGED', 'BED_ASSIGNED'));
