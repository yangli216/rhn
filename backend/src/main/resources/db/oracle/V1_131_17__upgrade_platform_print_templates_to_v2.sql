-- Upgrade all 13 platform default print templates to editable V2 schemas (FLOW_V2 / CANVAS_V2).
-- Preserves immutable legacy V1/V2 template versions and never touches tenant-customized templates.

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 270000000001001, ID_PRINT_TMPL, 3, 'RHN_PRINT_FLOW_V2',
 to_clob('{"paper":{"widthMm":210,"heightMm":297,"marginTopMm":12,"marginRightMm":12,"marginBottomMm":12,"marginLeftMm":12},"header":{"organizationPath":"organizationName","title":"门诊病历记录单","badge":"受控文书","showDivider":true,"continuationHeaderTemplate":"门诊病历（续页） · {{resident.fullName}}  {{encounterNo}}"},"footer":{"leftTemplate":"{{resident.fullName}}  {{encounterNo}}","rightTemplate":"{{purposeText}}","showPageNumber":true},"blocks":[{"id":"pat_grid","type":"fieldGrid","columns":3,"borderStyle":"GRID","fields":[{"id":"f_name","label":"姓名","path":"resident.fullName"},{"id":"f_gender","label":"性别","path":"resident.gender","format":"GENDER"},{"id":"f_age","label":"年龄","path":"resident.birthDate","format":"AGE"},{"id":"f_hr","label":"档案号","path":"resident.healthRecordNo"},{"id":"f_enc","label":"门诊号","path":"encounterNo"},{"id":"f_dept","label":"科室","path":"departmentName"}]},{"id":"sec_cc","type":"section","title":"主诉","path":"content.chiefComplaint","style":"INLINE"},{"id":"sec_pi","type":"section","title":"现病史","path":"content.presentIllness","style":"INLINE"},{"id":"sec_past","type":"section","title":"既往史","path":"content.pastHistory","style":"INLINE","hideWhenEmpty":true},{"id":"sec_allergy","type":"section","title":"过敏史","path":"content.allergyHistory","style":"INLINE"},{"id":"sec_pe","type":"section","title":"体格检查","path":"content.physicalExam","style":"INLINE"},{"id":"sec_diag","type') || to_clob('":"section","title":"临床诊断","path":"content.diagnoses","format":"JOIN_DIAGNOSES","style":"HIGHLIGHT"},{"id":"sec_plan","type":"section","title":"处理意见","path":"content.treatmentPlan","style":"BOX"},{"id":"sign_bar","type":"signature","columns":3,"keepTogether":true,"items":[{"id":"s_doc","label":"接诊医师","template":"{{signedByName}}{{signedBy}}"},{"id":"s_time","label":"签署时间","path":"signedAt","format":"DATETIME"},{"id":"s_ver","label":"病历版本","template":"V{{sourceVersion}}"}]}]}'),
 'SHA-256', '5670D9ED8D9EB85EA8462ED73CB424D8FBD4DEA14FF3844228A023983AC76D45', current_timestamp, null, 270000000000101, 270000000000201
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 270000000000001 and ID_TNT is null and SN_CURRENT_VER = 2
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001001);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 3, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 270000000000001 and ID_TNT is null and SN_CURRENT_VER = 2
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001001);

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 270000000001002, ID_PRINT_TMPL, 3, 'RHN_PRINT_FLOW_V2',
 to_clob('{"paper":{"widthMm":148,"heightMm":210,"marginTopMm":10,"marginRightMm":10,"marginBottomMm":10,"marginLeftMm":10},"header":{"organizationPath":"organizationName","titlePath":"title","badge":"普通处方","showDivider":true,"continuationHeaderTemplate":"{{title}}（续页） · {{resident.fullName}}  {{prescriptionNo}}"},"footer":{"leftTemplate":"处方号：{{prescriptionNo}}  {{resident.fullName}}","rightTemplate":"金额：¥{{totalAmount|AMOUNT_2}}","showPageNumber":true},"blocks":[{"id":"pat_grid","type":"fieldGrid","columns":3,"borderStyle":"GRID","fields":[{"id":"f_name","label":"姓名","path":"resident.fullName"},{"id":"f_gender","label":"性别","path":"resident.gender","format":"GENDER"},{"id":"f_age","label":"年龄","path":"resident.birthDate","format":"AGE"},{"id":"f_hr","label":"档案号","path":"resident.healthRecordNo"},{"id":"f_dept","label":"科别","path":"departmentName"},{"id":"f_time","label":"开方时间","path":"authoredAt","format":"DATETIME"}]},{"id":"diag_sec","type":"section","title":"临床诊断","path":"diagnoses","format":"JOIN_DIAGNOSES","style":"HIGHLIGHT"},{"id":"rp_label","type":"text","text":"Rp.","fontSize":14,"bold":true,"spacingAfter":2},{"id":"western_tbl","type":"table","path":"medications","visibleWhen":{"path":"categoryCode","op":"NEQ","value":"HERBAL"},"repeatHeader":true,"showRowIndex":true,"showTitle":false,"borderStyle":"HORIZONTAL","endMarkerText":"——（以下空白）——","columns":[{"id":"c_name","label":"') || to_clob('药品名称 / 规格","template":"{{medicationName}}  {{specification}}","width":3.2,"bold":true},{"id":"c_dose","label":"单次剂量","template":"{{doseValue}}{{doseUnit|UNIT_CN}}","width":1.1},{"id":"c_use","label":"用法","template":"{{routeName}} · {{frequencyName}}","width":1.8},{"id":"c_qty","label":"数量","template":"{{quantity}}{{quantityUnit|UNIT_CN}}","width":0.9,"align":"RIGHT"}]},{"id":"herbal_grid","type":"repeatGrid","path":"medications","visibleWhen":{"path":"categoryCode","op":"EQ","value":"HERBAL"},"columns":3,"cellBorder":true,"endMarkerText":"——（以下空白）——","lines":[{"template":"{{medicationName}}  {{doseValue}}{{doseUnit|UNIT_CN}}","fontSize":9.5,"bold":true},{"template":"{{instruction}}","fontSize":8}]},{"id":"note_sec","type":"section","title":"处方备注","path":"note","style":"INLINE","hideWhenEmpty":true},{"id":"sign_bar","type":"signature","columns":4,"keepTogether":true,"items":[{"id":"s_doc","label":"开方医师","template":"{{authoredByName}}{{authoredBy}}"},{"id":"s_audit","label":"审方药师","blankLine":true},{"id":"s_disp","label":"调配/复核","blankLine":true},{"id":"s_amt","label":"药费合计","template":"¥{{totalAmount|AMOUNT_2}}"}]}]}'),
 'SHA-256', '6DA1C58CA957494C53CD6632FFD32EBF1517D1BA946590D6FB43C57D51D2894E', current_timestamp, null, 270000000000102, 270000000000202
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 270000000000002 and ID_TNT is null and SN_CURRENT_VER = 2
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001002);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 3, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 270000000000002 and ID_TNT is null and SN_CURRENT_VER = 2
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001002);

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 270000000001006, ID_PRINT_TMPL, 3, 'RHN_PRINT_FLOW_V2',
 to_clob('{"paper":{"widthMm":210,"heightMm":148,"marginTopMm":10,"marginRightMm":10,"marginBottomMm":10,"marginLeftMm":10},"header":{"organizationPath":"organizationName","title":"检验申请单","badge":"检验申请","showDivider":true},"footer":{"leftTemplate":"申请单号：{{requestNo}}  {{resident.fullName}}","rightTemplate":"执行科室：{{departmentName}}","showPageNumber":true},"blocks":[{"id":"pat_grid","type":"fieldGrid","columns":3,"borderStyle":"GRID","fields":[{"id":"f_name","label":"姓名","path":"resident.fullName"},{"id":"f_gender","label":"性别","path":"resident.gender","format":"GENDER"},{"id":"f_age","label":"年龄","path":"resident.birthDate","format":"AGE"},{"id":"f_hr","label":"档案号","path":"resident.healthRecordNo"},{"id":"f_req","label":"申请单号","path":"requestNo"},{"id":"f_extra","label":"标本类型","path":"specimenType"}]},{"id":"sec_desc","type":"section","title":"临床说明","path":"clinicalDescription","style":"INLINE"},{"id":"sec_reason","type":"section","title":"申请目的","path":"reason","style":"INLINE"},{"id":"items_tbl","type":"table","path":"items","showRowIndex":true,"showTitle":false,"repeatHeader":true,"borderStyle":"HORIZONTAL","columns":[{"id":"c_item","label":"申请项目","path":"itemName","width":3.0,"bold":true},{"id":"c_qty","label":"数量","path":"quantityText","width":1.0,"align":"RIGHT"},{"id":"c_note","label":"说明","path":"clinicalDescription","width":1.8}]},{"id":"sign_bar","type":"signature","columns":3,"') || to_clob('keepTogether":true,"items":[{"id":"s_doc","label":"申请医师","template":"{{authoredByName}}{{authoredBy}}"},{"id":"s_dept","label":"执行科室","path":"departmentName"},{"id":"s_time","label":"开具时间","path":"authoredAt","format":"DATETIME"}]}]}'),
 'SHA-256', 'F76B6053EC3B795A4A6D0F64A71725F1D05827FAB469DA30A809466D0C1EEB1C', current_timestamp, null, 270000000000106, 270000000000208
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 270000000000006 and ID_TNT is null and SN_CURRENT_VER = 2
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001006);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 3, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 270000000000006 and ID_TNT is null and SN_CURRENT_VER = 2
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001006);

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 270000000001007, ID_PRINT_TMPL, 3, 'RHN_PRINT_FLOW_V2',
 to_clob('{"paper":{"widthMm":210,"heightMm":148,"marginTopMm":10,"marginRightMm":10,"marginBottomMm":10,"marginLeftMm":10},"header":{"organizationPath":"organizationName","title":"检查申请单","badge":"检查申请","showDivider":true},"footer":{"leftTemplate":"申请单号：{{requestNo}}  {{resident.fullName}}","rightTemplate":"执行科室：{{departmentName}}","showPageNumber":true},"blocks":[{"id":"pat_grid","type":"fieldGrid","columns":3,"borderStyle":"GRID","fields":[{"id":"f_name","label":"姓名","path":"resident.fullName"},{"id":"f_gender","label":"性别","path":"resident.gender","format":"GENDER"},{"id":"f_age","label":"年龄","path":"resident.birthDate","format":"AGE"},{"id":"f_hr","label":"档案号","path":"resident.healthRecordNo"},{"id":"f_req","label":"申请单号","path":"requestNo"},{"id":"f_extra","label":"检查类别","path":"examinationType"}]},{"id":"sec_desc","type":"section","title":"临床说明","path":"clinicalDescription","style":"INLINE"},{"id":"sec_reason","type":"section","title":"申请目的","path":"reason","style":"INLINE"},{"id":"items_tbl","type":"table","path":"items","showRowIndex":true,"showTitle":false,"repeatHeader":true,"borderStyle":"HORIZONTAL","columns":[{"id":"c_item","label":"申请项目","path":"itemName","width":3.0,"bold":true},{"id":"c_site","label":"部位","path":"bodySiteText","width":1.5},{"id":"c_qty","label":"数量","path":"quantityText","width":1.0,"align":"RIGHT"},{"id":"c_note","label":"说明","path":"clinicalDescription') || to_clob('","width":1.8}]},{"id":"sign_bar","type":"signature","columns":3,"keepTogether":true,"items":[{"id":"s_doc","label":"申请医师","template":"{{authoredByName}}{{authoredBy}}"},{"id":"s_dept","label":"执行科室","path":"departmentName"},{"id":"s_time","label":"开具时间","path":"authoredAt","format":"DATETIME"}]}]}'),
 'SHA-256', 'A6DD51B4489D4E099FD3EE8628EEE5F37101FA8AB76CBDD8E9FEC835B537668F', current_timestamp, null, 270000000000107, 270000000000208
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 270000000000007 and ID_TNT is null and SN_CURRENT_VER = 2
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001007);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 3, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 270000000000007 and ID_TNT is null and SN_CURRENT_VER = 2
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001007);

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 270000000001008, ID_PRINT_TMPL, 3, 'RHN_PRINT_FLOW_V2',
 to_clob('{"paper":{"widthMm":210,"heightMm":148,"marginTopMm":10,"marginRightMm":10,"marginBottomMm":10,"marginLeftMm":10},"header":{"organizationPath":"organizationName","title":"治疗申请单","badge":"治疗申请","showDivider":true},"footer":{"leftTemplate":"申请单号：{{requestNo}}  {{resident.fullName}}","rightTemplate":"执行科室：{{departmentName}}","showPageNumber":true},"blocks":[{"id":"pat_grid","type":"fieldGrid","columns":3,"borderStyle":"GRID","fields":[{"id":"f_name","label":"姓名","path":"resident.fullName"},{"id":"f_gender","label":"性别","path":"resident.gender","format":"GENDER"},{"id":"f_age","label":"年龄","path":"resident.birthDate","format":"AGE"},{"id":"f_hr","label":"档案号","path":"resident.healthRecordNo"},{"id":"f_req","label":"申请单号","path":"requestNo"},{"id":"f_extra","label":"项目分类","path":"serviceTypeText"}]},{"id":"sec_desc","type":"section","title":"临床说明","path":"clinicalDescription","style":"INLINE"},{"id":"sec_reason","type":"section","title":"申请目的","path":"reason","style":"INLINE"},{"id":"items_tbl","type":"table","path":"items","showRowIndex":true,"showTitle":false,"repeatHeader":true,"borderStyle":"HORIZONTAL","columns":[{"id":"c_item","label":"申请项目","path":"itemName","width":3.0,"bold":true},{"id":"c_qty","label":"数量","path":"quantityText","width":1.0,"align":"RIGHT"},{"id":"c_note","label":"说明","path":"clinicalDescription","width":1.8}]},{"id":"sign_bar","type":"signature","columns":') || to_clob('3,"keepTogether":true,"items":[{"id":"s_doc","label":"申请医师","template":"{{authoredByName}}{{authoredBy}}"},{"id":"s_dept","label":"执行科室","path":"departmentName"},{"id":"s_time","label":"开具时间","path":"authoredAt","format":"DATETIME"}]}]}'),
 'SHA-256', '2A1902751551942D69AAEE77254538E27A4ED0B6D4F60CAF2DFCA54461D550F1', current_timestamp, null, 270000000000108, 270000000000208
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 270000000000008 and ID_TNT is null and SN_CURRENT_VER = 2
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001008);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 3, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 270000000000008 and ID_TNT is null and SN_CURRENT_VER = 2
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001008);

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 270000000001003, ID_PRINT_TMPL, 2, 'RHN_PRINT_CANVAS_V2',
 to_clob('{"paper":{"widthMm":80,"heightMm":55},"elements":[{"id":"title","type":"text","xMm":2,"yMm":1.5,"widthMm":76,"heightMm":7.5,"text":"口服药卡","fontSize":12,"bold":true,"align":"CENTER"},{"id":"pat","type":"text","xMm":2,"yMm":9.5,"widthMm":50,"heightMm":6,"template":"{{patientName}}  {{gender}} {{ageText}}","fontSize":9.5,"bold":true,"overflow":"SHRINK"},{"id":"bed","type":"text","xMm":53,"yMm":9.5,"widthMm":25,"heightMm":6,"template":"床号 {{bedNo}}","fontSize":9,"align":"RIGHT","overflow":"SHRINK"},{"id":"med","type":"text","xMm":2,"yMm":16,"widthMm":76,"heightMm":12,"template":"{{medicationName}}  {{doseText}}","fontSize":10,"bold":true,"border":true,"overflow":"SHRINK"},{"id":"usage","type":"text","xMm":2,"yMm":29,"widthMm":76,"heightMm":6,"template":"{{routeName}} · {{frequencyName}} · {{scheduledAtText}}","fontSize":8.5,"overflow":"SHRINK"},{"id":"instr","type":"text","xMm":2,"yMm":36,"widthMm":44,"heightMm":15,"template":"{{instruction}}\n{{safetyFlagsText}}","fontSize":8,"overflow":"SHRINK"},{"id":"bc","type":"barcode","xMm":48,"yMm":37,"widthMm":30,"heightMm":13,"path":"barcode","showText":true}]}'),
 'SHA-256', '6F25B705F61E636B73329A4D2EA5784ED9037CED8EAB661047692D07891F781C', current_timestamp, null, 270000000000103, 270000000000204
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 270000000000003 and ID_TNT is null and SN_CURRENT_VER = 1
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001003);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 2, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 270000000000003 and ID_TNT is null and SN_CURRENT_VER = 1
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001003);

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 270000000001004, ID_PRINT_TMPL, 2, 'RHN_PRINT_CANVAS_V2',
 to_clob('{"paper":{"widthMm":70,"heightMm":50},"elements":[{"id":"title","type":"text","xMm":2,"yMm":1.5,"widthMm":38,"heightMm":6.5,"text":"输液瓶签","fontSize":10.5,"bold":true},{"id":"time","type":"text","xMm":40,"yMm":1.5,"widthMm":28,"heightMm":6.5,"template":"{{scheduledAtText}}","fontSize":8,"align":"RIGHT","overflow":"SHRINK"},{"id":"pat","type":"text","xMm":2,"yMm":8,"widthMm":66,"heightMm":5.5,"template":"{{patientName}}  {{bedNo}}  {{healthRecordNo}}","fontSize":8.5,"bold":true,"overflow":"SHRINK"},{"id":"grp","type":"text","xMm":2,"yMm":14,"widthMm":66,"heightMm":17,"template":"{{infusionGroupText}}","fontSize":8.5,"border":true,"overflow":"SHRINK"},{"id":"route","type":"text","xMm":2,"yMm":32,"widthMm":37,"heightMm":5.5,"template":"{{routeName}} · {{rateText}}","fontSize":8,"overflow":"SHRINK"},{"id":"safe","type":"text","xMm":2,"yMm":38.5,"widthMm":37,"heightMm":7,"template":"{{safetyFlagsText}}","fontSize":8,"bold":true,"overflow":"SHRINK"},{"id":"bc","type":"barcode","xMm":40,"yMm":32.5,"widthMm":28,"heightMm":13,"path":"barcode","showText":true}]}'),
 'SHA-256', 'AAA41A8499AEF415CF3DF1DB480732431BCCD9BEDB8F6CA8A08E51DF7A181970', current_timestamp, null, 270000000000104, 270000000000205
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 270000000000004 and ID_TNT is null and SN_CURRENT_VER = 1
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001004);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 2, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 270000000000004 and ID_TNT is null and SN_CURRENT_VER = 1
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001004);

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 270000000001005, ID_PRINT_TMPL, 2, 'RHN_PRINT_FLOW_V2',
 to_clob('{"paper":{"widthMm":148,"heightMm":210,"marginTopMm":10,"marginRightMm":10,"marginBottomMm":10,"marginLeftMm":10},"header":{"title":"输液巡视卡","subtitle":"WS/T 433—2023 静脉治疗巡视记录","showDivider":true},"footer":{"leftTemplate":"{{patientName}}  {{bedNo}}","showPageNumber":true},"blocks":[{"id":"pat_grid","type":"fieldGrid","columns":2,"borderStyle":"GRID","fields":[{"id":"f_name","label":"姓名","path":"patientName"},{"id":"f_bed","label":"床/座号","path":"bedNo"},{"id":"f_grp","label":"输液组","path":"infusionGroupText"},{"id":"f_start","label":"开始时间","path":"startedAtText"},{"id":"f_site","label":"穿刺部位","path":"siteText"},{"id":"f_rate","label":"初始滴速","path":"rateText"}]},{"id":"patrol_tbl","type":"table","path":"patrolRows","showTitle":false,"repeatHeader":true,"borderStyle":"HORIZONTAL","emptyText":"手工巡视留白区","columns":[{"id":"c_t","label":"巡视时间","path":"timeText","width":1.1},{"id":"c_r","label":"滴速","path":"rateText","width":0.9},{"id":"c_o","label":"患者/穿刺部位观察","path":"observation","width":2.8},{"id":"c_op","label":"执行人","path":"operatorName","width":1.0}]},{"id":"sign_bar","type":"signature","columns":2,"items":[{"id":"s_end","label":"结束时间","path":"endedAtText"},{"id":"s_chk","label":"核对人签名","path":"checkerName"}]}]}'),
 'SHA-256', 'AA2DD56309AA24062C7FD676E580C72A8D6638B839E00C545F425D8ED9261309', current_timestamp, null, 270000000000105, 270000000000202
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 270000000000005 and ID_TNT is null and SN_CURRENT_VER = 1
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001005);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 2, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 270000000000005 and ID_TNT is null and SN_CURRENT_VER = 1
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001005);

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 270000000001009, ID_PRINT_TMPL, 2, 'RHN_PRINT_CANVAS_V2',
 to_clob('{"paper":{"widthMm":80,"heightMm":140},"elements":[{"id":"org","type":"text","xMm":2,"yMm":2,"widthMm":76,"heightMm":8,"template":"{{organizationName}}","fontSize":12,"bold":true,"align":"CENTER","overflow":"SHRINK"},{"id":"sub","type":"text","xMm":2,"yMm":10.5,"widthMm":76,"heightMm":5,"text":"门诊挂号就诊凭条（热敏存根）","fontSize":8,"align":"CENTER"},{"id":"line1","type":"line","xMm":2,"yMm":16,"widthMm":76,"heightMm":0},{"id":"t_lbl","type":"text","xMm":2,"yMm":17.5,"widthMm":76,"heightMm":5,"text":"候诊排队序号","fontSize":8,"align":"CENTER"},{"id":"t_no","type":"text","xMm":2,"yMm":22.5,"widthMm":76,"heightMm":14.5,"template":"{{ticketNo}}","fontSize":24,"bold":true,"align":"CENTER","overflow":"SHRINK"},{"id":"line2","type":"line","xMm":2,"yMm":38,"widthMm":76,"heightMm":0},{"id":"reg_no","type":"text","xMm":3,"yMm":39.5,"widthMm":74,"heightMm":5.2,"template":"挂号单号：{{registrationNo}}","fontSize":8,"overflow":"SHRINK"},{"id":"pat","type":"text","xMm":3,"yMm":45,"widthMm":74,"heightMm":5.2,"template":"患者姓名：{{residentName}}","fontSize":8,"bold":true,"overflow":"SHRINK"},{"id":"hr","type":"text","xMm":3,"yMm":50.5,"widthMm":74,"heightMm":5.2,"template":"健康档案：{{healthRecordNo}}","fontSize":8,"overflow":"SHRINK"},{"id":"dept","type":"text","xMm":3,"yMm":56,"widthMm":74,"heightMm":5.2,"template":"就诊科室：{{departmentName}}","fontSize":8,"bold":true,"overflow":"SHRINK"},{"id":"loc","type":"text","xMm"') || to_clob(':3,"yMm":61.5,"widthMm":74,"heightMm":5.2,"template":"诊室地址：{{locationName}}","fontSize":8,"bold":true,"overflow":"SHRINK"},{"id":"doc","type":"text","xMm":3,"yMm":67,"widthMm":74,"heightMm":5.2,"template":"接诊医生：{{practitionerName}}","fontSize":8,"overflow":"SHRINK"},{"id":"svc","type":"text","xMm":3,"yMm":72.5,"widthMm":74,"heightMm":5.2,"template":"诊疗项目：{{serviceName}}","fontSize":8,"overflow":"SHRINK"},{"id":"day","type":"text","xMm":3,"yMm":78,"widthMm":74,"heightMm":5.2,"template":"就诊时段：{{sdDayPartText}}","fontSize":8,"overflow":"SHRINK"},{"id":"fee","type":"text","xMm":3,"yMm":83.5,"widthMm":74,"heightMm":5.2,"template":"自费实收：¥{{payableAmount}} ({{paymentMethodName}})","fontSize":8,"bold":true,"overflow":"SHRINK"},{"id":"time","type":"text","xMm":3,"yMm":89,"widthMm":74,"heightMm":5.2,"template":"挂号时间：{{registeredAtText}}","fontSize":8,"overflow":"SHRINK"},{"id":"valid","type":"text","xMm":3,"yMm":94.5,"widthMm":74,"heightMm":5.2,"template":"效期截止：{{validUntilText}}","fontSize":8,"overflow":"SHRINK"},{"id":"line3","type":"line","xMm":2,"yMm":101,"widthMm":76,"heightMm":0},{"id":"bc","type":"barcode","xMm":15,"yMm":103,"widthMm":50,"heightMm":13,"path":"barcode","showText":true},{"id":"line4","type":"line","xMm":2,"yMm":118,"widthMm":76,"heightMm":0},{"id":"tip1","type":"text","xMm":2,"yMm":120,"widthMm":76,"heightMm":4.5,"text":"请凭本凭条前往候诊区，关注大屏幕叫号","fontSize":7,"align":"CEN') || to_clob('TER"},{"id":"tip2","type":"text","xMm":2,"yMm":125.5,"widthMm":76,"heightMm":4.5,"text":"当日当班有效 · 祝您早日康复","fontSize":7,"align":"CENTER"}]}'),
 'SHA-256', '764F8620DC213DDEA05B917D433FA6EF085A821B59C817954CFD9B961B642327', current_timestamp, null, 270000000000109, 270000000000204
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 270000000000009 and ID_TNT is null and SN_CURRENT_VER = 1
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001009);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 2, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 270000000000009 and ID_TNT is null and SN_CURRENT_VER = 1
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 270000000001009);

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 362387873160021, ID_PRINT_TMPL, 2, 'RHN_PRINT_FLOW_V2',
 to_clob('{"paper":{"widthMm":210,"heightMm":297,"marginTopMm":12,"marginRightMm":12,"marginBottomMm":12,"marginLeftMm":12},"header":{"organizationPath":"organizationName","titlePath":"title","subtitle":"{{departmentName}}","badge":"检验报告","showDivider":true,"continuationHeaderTemplate":"{{title}}（续页） · {{resident.fullName}}  {{reportNo}}"},"footer":{"leftTemplate":"报告号：{{reportNo}}  V{{reportVersion}}","rightTemplate":"签发：{{signerName}}","showPageNumber":true},"blocks":[{"id":"pat_grid","type":"fieldGrid","columns":3,"borderStyle":"GRID","fields":[{"id":"f_name","label":"姓名","path":"resident.fullName"},{"id":"f_gender","label":"性别","path":"resident.gender","format":"GENDER"},{"id":"f_age","label":"年龄","path":"resident.birthDate","format":"AGE"},{"id":"f_hr","label":"档案号","path":"resident.healthRecordNo"},{"id":"f_rno","label":"报告编号","path":"reportNo"},{"id":"f_ver","label":"报告版本","template":"V{{reportVersion}}"}]},{"id":"lab_tbl","type":"table","path":"items","repeatHeader":true,"showRowIndex":true,"showTitle":false,"borderStyle":"HORIZONTAL","columns":[{"id":"c_name","label":"检验项目","path":"name","width":3,"bold":true},{"id":"c_val","label":"结果","path":"value","width":1.5,"align":"RIGHT","bold":true},{"id":"c_unit","label":"单位","path":"unit","width":1.5},{"id":"c_range","label":"参考区间","path":"range","width":2.2},{"id":"c_flag","label":"提示","path":"flag","width":1.0,"align":"CENTER"}]},{"') || to_clob('id":"sec_concl","type":"section","title":"结果说明","path":"conclusion","style":"INLINE","hideWhenEmpty":true},{"id":"sec_corr","type":"section","title":"更正原因","path":"correctionReason","style":"HIGHLIGHT","hideWhenEmpty":true},{"id":"sign_bar","type":"signature","columns":3,"items":[{"id":"s_auth","label":"检验者","path":"authorName"},{"id":"s_sign","label":"审核签发","path":"signerName"},{"id":"s_time","label":"签发时间","path":"issuedAt","format":"DATETIME"}]}]}'),
 'SHA-256', 'BB596F938ABB4F8806F0DD7704395A6BBD6542C6C009F9B9FD07F047F0AC15F7', current_timestamp, null, 362387873160101, 270000000000201
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 362387873160001 and ID_TNT is null and SN_CURRENT_VER = 1
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 362387873160021);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 2, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 362387873160001 and ID_TNT is null and SN_CURRENT_VER = 1
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 362387873160021);

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 362387873160022, ID_PRINT_TMPL, 2, 'RHN_PRINT_FLOW_V2',
 to_clob('{"paper":{"widthMm":210,"heightMm":297,"marginTopMm":12,"marginRightMm":12,"marginBottomMm":12,"marginLeftMm":12},"header":{"organizationPath":"organizationName","titlePath":"title","subtitle":"{{departmentName}}","badge":"检查报告","showDivider":true},"footer":{"leftTemplate":"报告号：{{reportNo}}  V{{reportVersion}}","rightTemplate":"签发：{{signerName}}","showPageNumber":true},"blocks":[{"id":"pat_grid","type":"fieldGrid","columns":3,"borderStyle":"GRID","fields":[{"id":"f_name","label":"姓名","path":"resident.fullName"},{"id":"f_gender","label":"性别","path":"resident.gender","format":"GENDER"},{"id":"f_age","label":"年龄","path":"resident.birthDate","format":"AGE"},{"id":"f_hr","label":"档案号","path":"resident.healthRecordNo"},{"id":"f_rno","label":"报告编号","path":"reportNo"},{"id":"f_ver","label":"报告版本","template":"V{{reportVersion}}"}]},{"id":"sec_find","type":"section","title":"检查所见","path":"findings","style":"BOX"},{"id":"sec_concl","type":"section","title":"检查结论","path":"conclusion","style":"HIGHLIGHT"},{"id":"img_blk","type":"images","title":"关键图像","path":"images","maxHeightMm":110},{"id":"sec_corr","type":"section","title":"更正原因","path":"correctionReason","style":"INLINE","hideWhenEmpty":true},{"id":"sign_bar","type":"signature","columns":3,"items":[{"id":"s_auth","label":"检查技师","path":"authorName"},{"id":"s_sign","label":"签发医师","path":"signerName"},{"id":"s_time","label":"签发时间","path":') || to_clob('"issuedAt","format":"DATETIME"}]}]}'),
 'SHA-256', '143CCE67082354A65C8932A8397F155BF2ADDC3495512F2B174A484A659D8DAF', current_timestamp, null, 362387873160102, 270000000000201
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 362387873160002 and ID_TNT is null and SN_CURRENT_VER = 1
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 362387873160022);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 2, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 362387873160002 and ID_TNT is null and SN_CURRENT_VER = 1
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 362387873160022);

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 362387873160023, ID_PRINT_TMPL, 2, 'RHN_PRINT_CANVAS_V2',
 to_clob('{"paper":{"widthMm":60,"heightMm":40},"elements":[{"id":"pat","type":"text","xMm":2,"yMm":2,"widthMm":56,"heightMm":5.5,"template":"{{resident.fullName}}  {{resident.healthRecordNo}}","fontSize":8,"bold":true,"overflow":"SHRINK"},{"id":"spec","type":"text","xMm":2,"yMm":7.5,"widthMm":56,"heightMm":5,"template":"{{specimenName}} · {{containerName}}","fontSize":7.5,"overflow":"SHRINK"},{"id":"items","type":"text","xMm":2,"yMm":13,"widthMm":56,"heightMm":6,"template":"{{itemsText}}","fontSize":7.5,"overflow":"SHRINK"},{"id":"no","type":"text","xMm":2,"yMm":19.5,"widthMm":56,"heightMm":5,"template":"{{specimenNo}}","fontSize":7.5,"align":"CENTER","overflow":"SHRINK"},{"id":"bc","type":"barcode","xMm":2,"yMm":25,"widthMm":56,"heightMm":13,"path":"barcode","moduleWidthMm":0.25,"quietZoneMm":2.5,"showText":false}]}'),
 'SHA-256', '299875FD1533DBE9BD592276C3808939274335863D1D21F72C8E6EB6B88C9C97', current_timestamp, null, 362387873160103, 362387873160201
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 362387873160003 and ID_TNT is null and SN_CURRENT_VER = 1
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 362387873160023);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 2, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 362387873160003 and ID_TNT is null and SN_CURRENT_VER = 1
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 362387873160023);

insert into RHN_META_PRINT_TMPL_VER
(ID_PRINT_TMPL_VER, ID_PRINT_TMPL, CD_VER_NO, JSON_LAYOUT_SCHEMA, JSON_CONFIG,
 CONTENT_DIGEST_ALGO, HASH_CONTENT, DT_PUBLISD, ID_USER_PUBLISD, ID_PRINT_DOC_DEF, ID_PRINT_MEDIA)
select 362387873160024, ID_PRINT_TMPL, 2, 'RHN_PRINT_FLOW_V2',
 to_clob('{"paper":{"widthMm":148,"heightMm":210,"marginTopMm":10,"marginRightMm":10,"marginBottomMm":10,"marginLeftMm":10},"header":{"organizationPath":"organizationName","titlePath":"title","subtitle":"{{departmentName}}","badge":"检验报告","showDivider":true,"continuationHeaderTemplate":"{{title}}（续页） · {{resident.fullName}}  {{reportNo}}"},"footer":{"leftTemplate":"报告号：{{reportNo}}  V{{reportVersion}}","rightTemplate":"签发：{{signerName}}","showPageNumber":true},"blocks":[{"id":"pat_grid","type":"fieldGrid","columns":3,"borderStyle":"GRID","fields":[{"id":"f_name","label":"姓名","path":"resident.fullName"},{"id":"f_gender","label":"性别","path":"resident.gender","format":"GENDER"},{"id":"f_age","label":"年龄","path":"resident.birthDate","format":"AGE"},{"id":"f_hr","label":"档案号","path":"resident.healthRecordNo"},{"id":"f_rno","label":"报告编号","path":"reportNo"},{"id":"f_ver","label":"报告版本","template":"V{{reportVersion}}"}]},{"id":"lab_tbl","type":"table","path":"items","repeatHeader":true,"showRowIndex":true,"showTitle":false,"borderStyle":"HORIZONTAL","columns":[{"id":"c_name","label":"检验项目","path":"name","width":3,"bold":true},{"id":"c_val","label":"结果","path":"value","width":1.5,"align":"RIGHT","bold":true},{"id":"c_unit","label":"单位","path":"unit","width":1.5},{"id":"c_range","label":"参考区间","path":"range","width":2.2},{"id":"c_flag","label":"提示","path":"flag","width":1.0,"align":"CENTER"}]},{"') || to_clob('id":"sec_concl","type":"section","title":"结果说明","path":"conclusion","style":"INLINE","hideWhenEmpty":true},{"id":"sec_corr","type":"section","title":"更正原因","path":"correctionReason","style":"HIGHLIGHT","hideWhenEmpty":true},{"id":"sign_bar","type":"signature","columns":3,"items":[{"id":"s_auth","label":"检验者","path":"authorName"},{"id":"s_sign","label":"审核签发","path":"signerName"},{"id":"s_time","label":"签发时间","path":"issuedAt","format":"DATETIME"}]}]}'),
 'SHA-256', '4873C45E4BBA38B6CB42FA8C6C74EB9E68196A9EE89B880BCB687C1642C74DBC', current_timestamp, null, 362387873160101, 270000000000202
from RHN_META_PRINT_TMPL
where ID_PRINT_TMPL = 362387873160004 and ID_TNT is null and SN_CURRENT_VER = 1
  and not exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 362387873160024);

update RHN_META_PRINT_TMPL
set SN_CURRENT_VER = 2, DT_UPDATED = current_timestamp
where ID_PRINT_TMPL = 362387873160004 and ID_TNT is null and SN_CURRENT_VER = 1
  and exists (select 1 from RHN_META_PRINT_TMPL_VER where ID_PRINT_TMPL_VER = 362387873160024);
