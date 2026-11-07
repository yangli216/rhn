-- 收费域机构级参数：财政电子票据默认区划编码、处方收费有效期（小时）。默认值保持原前端硬编码行为。
insert into RHN_SYS_PARAM_DEF (
 ID_PARAM_DEF, ID_PARAM_CAT, CD_PARAM_KEY, NA_PARAM_DEF, DES_PARAM_DEF, SD_VAL_TYPE, SD_CONTROL_TYPE,
 JSON_SCHEMA, JSON_DEFAULT_VAL, JSON_EXAMPLE_VAL, UNIT, CD_DICT, JSON_SCOPE, SD_PARAM_CAT,
 FG_INHRT, FG_CACHE, FG_NULLBL_VAL, SENS, SD_DISPLAY_POLICY, SD_STATUS, REVISION,
 DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, CD_DEPENDS_ON_KEY, EXPR_DEPENDS_ON_VAL, SD_DEPNCY_BEHAV
)
select 362387869899991, ID_PARAM_CAT, 'billing.fiscal.default-authority-code', '财政电子票据默认区划编码',
 '开具财政电子票据且请求未指定财政平台编码时使用的区划编码', 'STRING', 'TEXT',
 to_clob('{"type":"string","minLength":1,"maxLength":128}'), to_clob('"360100"'), to_clob('"360100"'), null, null,
 to_clob('["PLATFORM","TENANT","ORGANIZATION"]'), 'BUSINESS',
 FG_INHRT, 1, 0, 'NORMAL', 'PLAIN', 'ACTIVE', 0,
 DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, null, null, 'DISABLE_AND_SUPPRESS'
from RHN_SYS_PARAM_DEF where CD_PARAM_KEY = 'billing.refund.unexecuted-direct-refund.enabled'
  and not exists (select 1 from RHN_SYS_PARAM_DEF where CD_PARAM_KEY = 'billing.fiscal.default-authority-code');

insert into RHN_SYS_PARAM_DEF (
 ID_PARAM_DEF, ID_PARAM_CAT, CD_PARAM_KEY, NA_PARAM_DEF, DES_PARAM_DEF, SD_VAL_TYPE, SD_CONTROL_TYPE,
 JSON_SCHEMA, JSON_DEFAULT_VAL, JSON_EXAMPLE_VAL, UNIT, CD_DICT, JSON_SCOPE, SD_PARAM_CAT,
 FG_INHRT, FG_CACHE, FG_NULLBL_VAL, SENS, SD_DISPLAY_POLICY, SD_STATUS, REVISION,
 DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, CD_DEPENDS_ON_KEY, EXPR_DEPENDS_ON_VAL, SD_DEPNCY_BEHAV
)
select 362387869899992, ID_PARAM_CAT, 'billing.prescription.validity-hours', '处方收费有效期',
 '处方自开立起超过该小时数后，收费页标记为已过期；默认 72 小时', 'NUMBER', 'NUMBER',
 to_clob('{"type":"integer","minimum":1}'), to_clob('72'), to_clob('72'), '小时', null,
 to_clob('["PLATFORM","TENANT","ORGANIZATION"]'), 'BUSINESS',
 FG_INHRT, 1, 0, 'NORMAL', 'PLAIN', 'ACTIVE', 0,
 DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, null, null, 'DISABLE_AND_SUPPRESS'
from RHN_SYS_PARAM_DEF where CD_PARAM_KEY = 'billing.refund.unexecuted-direct-refund.enabled'
  and not exists (select 1 from RHN_SYS_PARAM_DEF where CD_PARAM_KEY = 'billing.prescription.validity-hours');
