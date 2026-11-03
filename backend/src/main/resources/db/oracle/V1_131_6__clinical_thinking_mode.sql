-- Explicit thinking policy applies independently of the model endpoint domain.
insert into RHN_SYS_PARAM_DEF (
 ID_PARAM_DEF, ID_PARAM_CAT, CD_PARAM_KEY, NA_PARAM_DEF, DES_PARAM_DEF, SD_VAL_TYPE, SD_CONTROL_TYPE,
 JSON_SCHEMA, JSON_DEFAULT_VAL, JSON_EXAMPLE_VAL, UNIT, CD_DICT, JSON_SCOPE, SD_PARAM_CAT,
 FG_INHRT, FG_CACHE, FG_NULLBL_VAL, SENS, SD_DISPLAY_POLICY, SD_STATUS, REVISION,
 DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, CD_DEPENDS_ON_KEY, EXPR_DEPENDS_ON_VAL, SD_DEPNCY_BEHAV
)
select 362387869899990, ID_PARAM_CAT, 'ai.clinical.thinking-mode', '思考模式',
 '关闭或开启模型思考；不支持 enable_thinking 的服务选择不发送', 'STRING', 'TEXT',
 to_clob('{"type":"string","enum":["OFF","ON","OMIT"]}'), to_clob('"OFF"'), null, null, null, JSON_SCOPE, SD_PARAM_CAT,
 FG_INHRT, 0, FG_NULLBL_VAL, SENS, SD_DISPLAY_POLICY, SD_STATUS, 0,
 DT_CREATED, ID_USER_CREATED, DT_UPDATED, ID_USER_UPDATED, null, null, 'DISABLE_AND_SUPPRESS'
from RHN_SYS_PARAM_DEF where CD_PARAM_KEY = 'ai.clinical.mode'
  and not exists (select 1 from RHN_SYS_PARAM_DEF where CD_PARAM_KEY = 'ai.clinical.thinking-mode');
