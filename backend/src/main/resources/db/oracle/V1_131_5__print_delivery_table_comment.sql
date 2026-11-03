-- 打印投递表注释与受治理的物理表目录（docs/foundation/rhn-physical-schema-map.json）对齐：
-- RHN Link 工作站打印接入后投递通道已包含工作站，基线遗留的表注释仍只写“浏览器或本地桥”。
comment on table RHN_SYS_PRINT_DELIVERY is '打印投递；一行代表一份输出向浏览器、本地桥或 RHN Link 工作站的一次投递';
