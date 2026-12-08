# 迭代入口索引

先定位本次用例，再读取直接相关实现；本文件只负责导航，不复制 API 或业务规则。
后端模块归属、公开边界和允许依赖以 [module-catalog.json](../../backend/src/main/resources/architecture/module-catalog.json) 为准。

| 用例 | 前端入口 | 后端入口，相对各模块 src/main/java/com/rhn | 验证入口 |
| --- | --- | --- | --- |
| AI / 团队协作、任务隔离、CI 与验证证据 | [协作与集成约定](../../CONTRIBUTING.md)、根 AGENTS.md；`.github/workflows/ci.yml` | `scripts/verify-scope.sh`、`scripts/verification-snapshot.py` | `python3 -B -m unittest discover -s scripts/tests -p 'test_development_workflow.py' -v`；业务与共享资产变化另选相应检查 |
| 表结构、设计规范、业务语义与人机共建 | [数据库协作入口](../database/README.md)、`/schema-workbench.html`；开发端 `src/dev/schema-workbench/`；统计端 `features/analytics/SemanticWorkbench.tsx` | 开发采集与文件服务：`scripts/schema-workbench/`；统计资产：rhn-analytics 的 `semantic/outpatient-ontology.v1.yaml` | `cd frontend && npm run schema:test && npm run schema:check`；UI 追加门禁、受影响前端回归与构建；统计资产变化追加 semantic 模块测试 |
| 新增页面、布局、基础组件与 UI 一致性 | [UI 速查表](ui-cheatsheet.md)、[前端开发入口](frontend-ui.md)、[组件目录](../../frontend/src/shared/ui/README.md)、[可运行页面模板](../../frontend/src/shared/ui/templates/README.md) | 仅 UI 改动无需读取后端；涉及业务按下列领域继续定位 | 选业务 scope 的 `--frontend-only`；共享组件追加消费者，完整 CI 保留 |
| 预检分诊、科室建议与资料补充 | [triage/README](../../frontend/src/features/outpatient/triage/README.md)、OutpatientTriageWorkspace.tsx | rhn-clinical/outpatient/triage/；rhn-intelligence/ai/application/ClinicalTriageDecisionService.java | `./scripts/verify-scope.sh triage`；契约/迁移扩大验证 |
| 门诊病历、诊断、草稿保存 | [record/README](../../frontend/src/features/outpatient/record/README.md)、features/outpatient/DoctorWorkstation.tsx | rhn-clinical/outpatient/encounter/EncounterService.java | `./scripts/verify-scope.sh outpatient-draft` |
| 频次、医嘱行编辑／分组、AI 医嘱草稿 | [frequencySemantics](../../frontend/src/shared/clinical/frequencySemantics.ts)、[orders/README](../../frontend/src/features/outpatient/orders/README.md) | rhn-platform/platform/masterdata/api/ClinicalFrequencySemantics.java；application/OrderFrequencyService.java | `./scripts/verify-scope.sh frequency`；涉及工作站集成用 `round1` |
| 药房审方、发药、退药 | [药房边界](../../frontend/src/features/pharmacy/workspace/README.md)、features/pharmacy/medicationDisplay.ts | rhn-clinical/pharmacy/application/PharmacyApplicationService.java、DispenseApplicationService.java | `./scripts/verify-scope.sh inventory`；涉及医嘱或合理用药再组合对应 scope |
| 主数据、药品目录 | [主数据边界](../../frontend/src/features/settings/master-data/README.md)；shared/api/masterDataApi.ts | rhn-platform/platform/masterdata/application/MasterDataApplicationService.java | `./scripts/verify-scope.sh master-data`；契约和迁移扩大到完整 CI |
| 合理用药知识建设 | features/quality/MedicationKnowledgeDrafts.tsx、MedicationWorkbench.tsx | rhn-quality/quality/medication/application/ | `./scripts/verify-scope.sh medication-safety`；[领域说明](../architecture/rational-medication/README.md) |
| 收费、结算、退费、支付渠道配置与交易对账 | features/billing/；features/settings/PaymentChannelManagement.tsx；features/billing/PaymentReconciliationWorkspace.tsx；shared/api/billingApi.ts | rhn-clinical/billing/；[支付接入与配置](../operations/直连付款码支付接入.md)、[交易对账操作](../operations/支付交易对账操作说明.md) | `./scripts/verify-scope.sh billing`；资金/权限变更扩大检查 |
| 展示/打印业务编号、文件规则与 Redis 序列 | [编码配置与接入清单](business-numbering.md)；backend/src/main/resources/business-numbering.yml | rhn-platform/platform/numbering/api/BusinessNumberGenerator.java | 配置/生成器与隔离 Redis 测试；共享平台配置变化执行完整后端 verify |
| 病历完整性、矛盾提示及医生采纳/保存反馈 | record/RecordQualityReview.tsx、useRecordQualityDecision.ts | rhn-intelligence/ai/application/RecordQualityDecisionService.java；复用决策观察，保存事实由 health-core 公开文档快照核对 | `./scripts/verify-scope.sh outpatient-draft,decision-observation`；契约/迁移扩大验证 |
| 门诊临床评分（房颤、肺炎、咽炎量表预填与医生确认） | 医生站病历区：诊断行“临床提示”列 chip + 悬浮面板（frontend/src/features/outpatient/ai/clinicalScores/README.md） | rhn-intelligence/ai/application/ClinicalScoreService.java、ClinicalScoreRules.java；知识库网关 PmphaiClinicalKnowledgeGateway | `./scripts/verify-scope.sh ai-matching,decision-observation`；契约/迁移扩大验证 |
| 决策旁路运行留痕、观察与人工研判 | [观察契约](decision-observation.md)、settings/DecisionRunObservation.tsx；quality/MedicationEvaluationLog.tsx | rhn-intelligence/ai/application/DecisionObservationService.java；rhn-quality/quality/medication/infrastructure/MedicationEvaluationStore.java | `./scripts/verify-scope.sh decision-observation`；API/迁移扩大验证 |
| AI 推荐、院内匹配与待核对建议 | features/outpatient/ai/；临床编排见工作站边界 | rhn-intelligence/ai/application/ClinicalAssistantApplicationService.java、ClinicalAiContextAssembler.java、ClinicalTreatmentRecommendationService.java | `./scripts/verify-scope.sh ai-matching`；患者上下文变化组合 outpatient-draft |
| 组织、科室业务属性/服务能力、人员入职/调岗/离职、执业资质与档案维护 | [领域边界](organization-personnel.md)、features/settings/organizations/、features/settings/personnel/ | rhn-platform/platform/organization/ | `./scripts/verify-scope.sh organization`；契约/权限/迁移扩大验证 |
| 工作上下文、导航、页签 | app/AppShell.tsx | rhn-platform/platform/ 下对应 portal/security/organization 契约 | app/AppShellContext.test.ts；权限变更扩大后端验证 |
| 检验/检查作业、草稿签发、标本与报告 | [医技领域边界](diagnostics.md)；features/diagnostics/ | rhn-clinical/diagnostics/；主数据、配置与打印使用平台公开 API | `./scripts/verify-scope.sh diagnostics`；接口/迁移/权限/资金扩大完整验证 |
| 业务初始化、测试数据清理与机构生命周期 | [设计与实施记录](../architecture/业务初始化与数据清理功能设计.md)、[操作说明](../operations/业务初始化与清理操作说明.md)；features/settings/maintenance/ | rhn-platform/platform/maintenance/；各领域 `*MaintenanceContribution` 适配器 | `./scripts/verify-scope.sh maintenance`；涉及收费/库存补偿组合 billing,inventory |
| 住院医嘱、护理、药品供应 | features/inpatient/ | rhn-clinical/inpatient/；pharmacy/ | `./scripts/verify-inpatient-main-flow.sh` |
| 受控打印、模板设计、介质与 AI 辅助制表 | features/settings/print-studio/PrintStudioPage.tsx、features/settings/PrintConfigurationPage.tsx；shared/api/printingApi.ts | rhn-platform/platform/printing/；rhn-intelligence/ai/application/PrintTemplateAiService.java；[智能体制作SOP](../operations/打印模板智能体制作操作指南.md) | `./scripts/verify-scope.sh printing`；API 契约与迁移按流程扩大验证 |

前端路径默认相对 frontend/src；表内未列出的模块用定向符号搜索定位，不能把任一 scope 当作全项目验证。

## 检索与输出

- 纯文档/AI 入口改动只检查差异、链接和一致性；修改可执行配置、规则实现或 CI 时另选对应基础设施验证。已读且未变的规范复用，按本次变更定位，不全量重读历史记录。
- 先 `rg --files` 找路径，再 `rg -n` 定位符号，最后读取必要片段。
- 常规实现搜索限制在相关 src 目录，排除 generated.ts、构建产物；契约任务按 schema 名定位生成类型。
- OpenAPI、药品目录和物理表映射是权威数据／生成资产，保留在仓库，避免为普通 UI 改动整文件读取。
- 用 `./scripts/verify-scope.sh round1 --list` 查看实际测试和构建命令；无数据库的频次契约测试共享同一 JSON 样例。
- 仅前端改动使用对应范围的 `--frontend-only`（如 `round1 --frontend-only`），保留前端集成测试、UI 门禁与构建；后端、API 协议、迁移、权限、库存或收费逻辑有改动时不得使用该选项。知识面板与 Markdown 展示用 `./scripts/verify-scope.sh knowledge-panel`，修改共享 Dialog 时另外选择受影响的业务测试；跨医生站工作流仍用 `round1`。`timings.tsv` 记录阶段状态与秒数。
- 验证脚本将完整日志存入忽略的 .runtime/verification，仅输出摘要／失败末尾；需要时再读完整文件。
- 验证前后源码快照也存入该日志目录；源码或版本变化时退出 `2`，不能作为固定版本通过证据。并行任务隔离、共享资产串行集成与人工服务版本记录见 [协作约定](../../CONTRIBUTING.md)。
- 公开 API、迁移、权限、库存、收费或公共框架变化要扩大测试，CI 完整验证继续保留。
- 领域映射的单一来源为 `scripts/verification-scopes.json`；可组合如 `./scripts/verify-scope.sh billing,inventory --list`，合并测试并去重公共阶段。共享基础设施/契约变化可直接加 `--full`，执行全量前端测试、Maven verify 及 API 契约检查；数据库采集仍另检。非全量模式在相对 `origin/main` 改动后端 `src/main`、OpenAPI 或 generated.ts 时自动追加 `api-contract`，可用 `--contract` / `--no-contract` 覆盖。执行后查看 `summary.json` 的覆盖/限制/源码归属及 `timings.tsv`，不要将选中的 scope 当成全项目证明。
- 工作区变更先看范围；不把其他任务的未提交修改当成本次成果，不自动 commit/push。

## 本轮之后的边界

当前已分离草稿模型、保存协调、医嘱持久化和频次解释；病历 UI 与 AI 采纳按 [record/README](../../frontend/src/features/outpatient/record/README.md) 选入口。医嘱已拆出连续录入字段、已开立／待确认列表、行编辑、草药整方、输液组规则、包装解析和 AI 目录核对，按 [orders/README](../../frontend/src/features/outpatient/orders/README.md) 选入口。跨区草稿协调在 `workstation/PatientWorkspace.tsx`，医嘱 UI 在 `orders/OrdersPanel.tsx`；统一医嘱的当前条目校验／构建、目录选择与组方会话，继续按自然边界迭代；药房状态协调已独立到 `workspace/usePharmacyWorkspace.ts`，各模式展示分离，但跨接方/发药/退药的副作用仍统一协调，不能为了行数分散库存动作。
进一步重构的证据见 [2026-09-21 审计](../归档文档索引.md)；不需要每次实现都重读完整审计。
