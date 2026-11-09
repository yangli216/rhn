# 门诊临床评分（前端）

与 AI 建议是否存在无关的独立区块，由 `ClinicalAiAssistantPanel` 挂载且只挂一处：医生站行内模式（有 `surfaces`）门户到诊断区 AI 插槽 `surfaces.diagnoses`，常驻、不随“诊疗伙伴”抽屉开合重挂，宿主节点先于 AI 诊断推荐插入，位于其上方；无 `surfaces` 的独立面板模式渲染在面板顶部。后端契约与留痕见 [决策运行观察契约 · 门诊临床评分](../../../../../../docs/ai/decision-observation.md#门诊临床评分)。

| 文件 | 职责 | 测试 |
| --- | --- | --- |
| `ClinicalScoresCard.tsx` | 收起摘要、自动展开／手动收起、条目表折叠、量表条目三态／特殊人群“未提及”分组、写入病历及过期提示、未抗凝原因 | `ClinicalScoresCard.test.tsx` |
| `useClinicalScores.ts` | 诊断／生命体征 800ms 防抖评估、重新评估、修改后即时重算、反馈命令重试 | `useClinicalScores.test.tsx` |
| `clinicalScoreRecordLine.ts` | `mergeScoreLine`：按“【临床评分】量表名”整行替换或末尾追加，其他文字不动 | `clinicalScoreRecordLine.test.ts` |
| `clinicalScoreContext.ts` | 从 AI 草稿上下文取评估输入；构造写入病历的 AI 采纳请求 | `../ClinicalAiAssistantPanel.test.tsx` |

## 约束

- **挂载与布局**：诊断列表行宽 ≥48rem 会横向滚动，宿主以容器查询宽度 + `sticky` 固定在可视宽度内；收起态只占一行标题栏，展开态正文封顶约 60vh 并内部滚动，避免把诊断与医嘱挤出视口。诊断插槽仅在编辑且未签署时存在。
- **紧凑展开**：每个量表始终显示标题、状态、分值、结论、固定提示（HAS-BLED“出血风险高不能作为不启用口服抗凝的依据”、CRB-65 提示在待确认时同样显示）与“写入病历”；条目表由“核对条目（N）／收起条目”折叠，有待确认条目（`pending` 或状态 `PENDING`）时默认展开，否则默认收起；医生的折叠选择在本次就诊内保留，换就诊重置。
- **特殊人群条目**（CHA2DS2-VA 的肥厚型心肌病、心脏淀粉样变、机械瓣膜、中重度二尖瓣狭窄）是可选条目，不计入待确认：值为空且非 `pending` 时显示“未提及”、仅提供“有／无”且不预选，并收进一行“特殊人群（未提及 N 项）”子行（默认收起）；任一为“有”时移出分组并标“特殊人群”。观察留痕同样显示“未提及”。
- **输入**：输入来自既有 `ClinicalAiDraftContext`（含医生录入诊断、四段病历文字、生命体征）及 `currentMedications`（`ClinicalRecordPanel` 汇总已保存未作废与草稿药品医嘱，经 `PatientWorkspace` 传入）。
- **触发**：仅诊断编码/名称或生命体征变化时防抖评估；病历文字变化不自动重评，由“重新评估”按需触发。患者、就诊、机构科室或 API 会话变化后，迟到的评估、重算与反馈结果一律丢弃。
- **医生选择优先**：修改条目立即调用 `/calculate`，期间保留上次结果并标“计算中”；失败标“未更新”并保留医生选择。重新评估时把上一轮医生修改带入新结果重算，不静默丢弃。
- **写入病历复用 AI 采纳通道**：`clinicalScoreRecordRequest` 生成 `ClinicalAiDraftRequest`（仅 `auxiliaryExaminations`，基于当前字段文字用 `mergeScoreLine` 合并），经面板 `onApply` 交给 `useClinicalAiDraft`，由其核对患者／就诊身份与上下文指纹后改草稿、提供撤销；不另建草稿写入实现，也不保存病历。仅 `COMPLETE`／`SPECIAL_POPULATION` 且有 `recordLine` 时可写。
- **写入后过期**：写入时记下所写病历行；之后条目或分值变化使当前 `recordLine` 与之不同，则“已写入草稿”改为警示“评分已变化，请重新写入”。
- **反馈**：草稿接受后（`onApplied`）发送 `writtenToRecord=true`；未抗凝原因只对 `cha2ds2_va` 发送，选择即发送、不阻塞诊疗。同一内容复用同一 `commandId`，失败可重试；分支只看错误 `code`（`CLINICAL_SCORE_COMMAND_CONFLICT` 时换新命令）。
- 数值条目（年龄、血压、呼吸频率）只读展示，由人口学资料与生命体征更新；契约暂无条目类型，按量表键名判断。
