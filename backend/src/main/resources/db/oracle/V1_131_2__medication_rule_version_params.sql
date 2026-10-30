-- 合理用药规则版本新增可配置参数：年龄禁忌的各类药品年龄上限不再写死在代码中。
-- 参数为空时规则沿用程序内置默认值；qmed-standard-shadow-v2 中四环素、氨基糖苷已由独立年龄规则覆盖，这里只保留喹诺酮与阿司匹林，避免同一处方重复提示。
alter table RHN_AUD_MED_RULE_VER add JSON_PARAM clob;
comment on column RHN_AUD_MED_RULE_VER.JSON_PARAM is '规则可配置参数（JSON）；为空表示使用程序内置默认值';

update RHN_AUD_MED_RULE_VER set JSON_PARAM = '{"quinoloneBelowAge":18,"aspirinBelowAge":12,"tetracyclineBelowAge":8,"aminoglycosideBelowAge":6}'
 where ID_RULE = 362387869899111 and CD_RULE_SET_VER = 'qmed-foundation-shadow-v1';
update RHN_AUD_MED_RULE_VER set JSON_PARAM = '{"quinoloneBelowAge":18,"aspirinBelowAge":12}'
 where ID_RULE = 362387869899111 and CD_RULE_SET_VER = 'qmed-standard-shadow-v2';
