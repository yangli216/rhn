---
description: 需求澄清：根据截图与改动描述核对 rhn 源码现状，整理需求草稿并写入 RHN Copilot Hub
---

# 需求澄清与草稿录入 (/clarify)

执行 `rhn-requirement-clarify` 技能工作流：
1. **复述理解**：逐张描述截图的页面、标注红框/箭头所指的改动意图，与用户快速确认。
2. **核对现状**：只读检索 rhn 源码（`docs/ai/module-map.md` 定位模块，`rg` 查组件、接口与数据结构），明确当前系统行为。
3. **结构化起草**：
   - 产品层：场景与角色、现状与期望、范围、验收准则（Given-When-Then）、待确认问题。
   - 技术注记层：涉及模块与文件、现状依据、风险（每条标明【已确认】【推断】【待确认】）。
4. **写入 Hub**：调用 MCP `create_requirement_draft` 和 `add_requirement_attachment` 上传草稿与脱敏截图。
5. **回报提示**：告知需求编号与待确认问题，提醒用户前往 Web 页面核对并点击“保存并提交 Gate 1 产品评审”。
