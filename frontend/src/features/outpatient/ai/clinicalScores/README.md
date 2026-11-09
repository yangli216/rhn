# 门诊临床评分（前端）

与 AI 建议是否存在无关的独立区块，由 `ClinicalAiAssistantPanel` 挂载且只挂一处：医生站行内模式（有 `surfaces`）下评分摘要以紧凑 chip 显示在触发评分的那条诊断行的“公共卫生管理 / 临床提示”单元格（`surfaces.clinicalHints[诊断键]`，由 `DiagnosisPanel` 的 `clinicalHintSurfaceRef` 提供挂载点），点击 chip 才弹出 `AnchoredPanel` 悬浮面板（非模态，宽 680、最高 70vh 内部滚动，点击外部或 Esc 关闭），诊断表不再有独立评分行；无 `surfaces` 的独立面板模式仍在面板顶部渲染完整卡片（可展开／收起）。后端契约与留痕见 [决策运行观察契约 · 门诊临床评分](../../../../../../docs/ai/decision-observation.md#门诊临床评分)。

| 文件 | 职责 | 测试 |
| --- | --- | --- |
| `ClinicalScoresCard.tsx` | 行内模式 chip + 悬浮面板（`chipSurface`）；独立面板模式的收起摘要、自动展开／手动收起；条目表折叠、量表条目三态／特殊人群“未提及”分组、写入病历及过期提示、未抗凝原因 | `ClinicalScoresCard.test.tsx` |
| `clinicalScoreTrigger.ts` | 触发诊断判定：镜像后端 `ClinicalScoreRules.triggers` 的编码／名称规则 | `clinicalScoreTrigger.test.ts` |
| `useClinicalScores.ts` | 诊断／生命体征 800ms 防抖评估、重新评估、修改后即时重算、反馈命令重试 | `useClinicalScores.test.tsx` |
| `clinicalScoreRecordLine.ts` | `mergeScoreLine`：按“【临床评分】量表名”整行替换或末尾追加，其他文字不动 | `clinicalScoreRecordLine.test.ts` |
| `clinicalScoreContext.ts` | 从 AI 草稿上下文取评估输入；构造写入病历的 AI 采纳请求 | `../ClinicalAiAssistantPanel.test.tsx` |

## 约束

- **挂载与布局**：卡片组件常驻（状态在 `useClinicalScores`，面板开合不丢条目修改、反馈与折叠选择）；chip 与 `DiagnosisPanel` 之间只经 `surfaces.clinicalHints` / `aiSurfaceRefs.clinicalHint` 显式传递，不查询 DOM。挂载点仅在诊断编辑且未签署时存在，只读／已签名不显示 chip。chip 单行只显示主量表摘要（按 CHA2DS2-VA → CRB-65 → Centor 取第一个，HAS-BLED 仅辅助；只有辅助量表时显示它；不可用／特殊人群沿用“暂不可用”“特殊人群”写法，评估中显示“评分中…”），所有量表待确认项合计大于 0 时右侧显示提示色数字角标；过窄截断，title 为 `clinicalScoreSummary` 完整摘要，aria-label 为“临床评分：完整摘要（共 N 项待确认），点击查看”；原“—”由 chip 替代，与管理项目 chip 并排。不自动弹出。
- **触发诊断**：评估响应不含触发诊断，前端按后端规则匹配（房颤 I48 且名称不含待查／疑似；肺炎 J12–J18 且非医院获得性／吸入性；咽炎／扁桃体炎 J02/J03），chip 放在第一个匹配已返回量表的诊断行；匹配不到退回主要诊断（列表第一项）。年龄门槛不在前端重复，已返回的量表即视为满足。
- **紧凑展开**：每个量表始终显示标题、状态、分值、结论、固定提示（HAS-BLED“出血风险高不能作为不启用口服抗凝的依据”、CRB-65 提示在待确认时同样显示）与“写入病历”；条目表由“核对条目（N）／收起条目”折叠，有待确认条目（`pending` 或状态 `PENDING`）时默认展开，否则默认收起；医生的折叠选择在本次就诊内保留，换就诊重置。
- **特殊人群条目**（CHA2DS2-VA 的肥厚型心肌病、心脏淀粉样变、机械瓣膜、中重度二尖瓣狭窄）是可选条目，不计入待确认：值为空且非 `pending` 时显示“未提及”、仅提供“有／无”且不预选，并收进一行“特殊人群（未提及 N 项）”子行（默认收起）；任一为“有”时移出分组并标“特殊人群”。观察留痕同样显示“未提及”。
- **输入**：输入来自既有 `ClinicalAiDraftContext`（含医生录入诊断、四段病历文字、生命体征）及 `currentMedications`（`ClinicalRecordPanel` 汇总已保存未作废与草稿药品医嘱，经 `PatientWorkspace` 传入）。
- **触发**：仅诊断编码/名称或生命体征变化时防抖评估；病历文字变化不自动重评，由“重新评估”按需触发。患者、就诊、机构科室或 API 会话变化后，迟到的评估、重算与反馈结果一律丢弃。
- **医生选择优先**：修改条目立即调用 `/calculate`，期间保留上次结果并标“计算中”；失败标“未更新”并保留医生选择。重新评估时把上一轮医生修改带入新结果重算，不静默丢弃。
- **写入病历复用 AI 采纳通道**：`clinicalScoreRecordRequest` 生成 `ClinicalAiDraftRequest`（仅 `auxiliaryExaminations`，基于当前字段文字用 `mergeScoreLine` 合并），经面板 `onApply` 交给 `useClinicalAiDraft`，由其核对患者／就诊身份与上下文指纹后改草稿、提供撤销；不另建草稿写入实现，也不保存病历。仅 `COMPLETE`／`SPECIAL_POPULATION` 且有 `recordLine` 时可写。
- **写入后过期**：写入时记下所写病历行；之后条目或分值变化使当前 `recordLine` 与之不同，则“已写入草稿”改为警示“评分已变化，请重新写入”。
- **反馈**：草稿接受后（`onApplied`）发送 `writtenToRecord=true`；未抗凝原因只对 `cha2ds2_va` 发送，选择即发送、不阻塞诊疗。同一内容复用同一 `commandId`，失败可重试；分支只看错误 `code`（`CLINICAL_SCORE_COMMAND_CONFLICT` 时换新命令）。
- 数值条目（年龄、血压、呼吸频率）只读展示，由人口学资料与生命体征更新；契约暂无条目类型，按量表键名判断。
