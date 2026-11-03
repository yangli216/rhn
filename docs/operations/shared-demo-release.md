# RHN 共享演示环境与发布试点

本文件记录 2026-11-02 核对的现状和试点，不表示 CI 或自动发布已经通过端到端验收。

## 当前环境

- Gitea：`http://10.19.16.34:18300/rhn/rhn`，版本 1.22.3，仓库启用了 Actions 和 Packages；主线以 Gitea 实际状态为准。
- 目前仓库没有配置主线保护规则。待真实 CI、PR 与制品流程验证后，再设置并验证主线保护；在此之前 main 并非受保护分支。
- RHN 后端：`rhn-demo.service`，Java 21，监听 `127.0.0.1:18080`，`oracle-local`；配置和凭据在服务器 `/opt/rhn-demo/config/`，不进入代码库、产物或日志。
- 前端：`rhn-demo-nginx.service` 的 Nginx 实际根目录是 `/opt/rhn-demo/web-login-default`，验证地址 `https://10.19.16.34/`。`/opt/rhn-demo/web` 不是当前入口。
- 服务器现有 `/opt/rhn-demo/app/RELEASE.txt` 指向基础提交 `0e5aa6b9e2e2cf8689251843f12366d8baca449d`，并记录了额外前端补丁及压缩包摘要。现有后端 jar SHA-256 与 RELEASE.txt 一致；不能把此版本当作该提交的纯净构建。先将补丁与仓库差异核实，再试图以仓库构建替代。
- 已把当前实际 jar 和当前 Web 目录完整复制到 `/opt/rhn-demo/releases/baseline-20261102T014451Z`，保留 RELEASE.txt 与补丁；`metadata.txt` 里的 `baseline-unknown` 表示没有证明全部运行文件与单一 Git 提交一致。无真实数据库备份包含在此基线内。

## Runner 和门禁

- `rhn-gitea-runner.service`：act_runner 0.2.11，注册范围 `rhn/rhn`（使用仓库 API 获取的注册令牌；勿用 1.22.3 CLI 生成的双重 owner/repo 范围令牌，后者可能导致任务通知失效），label `rhn-ci`，单并发；job 容器限制 4 CPU / 10 GiB，禁用特权、Docker socket 挂载和任意卷挂载。
- `rhn-ci:local` 是本机实验镜像，使用本机已有基础镜像及 Node 24、Java 21、Maven 3.9.11 和 Python 3；Dockerfile 在 `scripts/shared-release/ci-image.Dockerfile`，重建前须按其 COPY 项准备可信工具链，并验证来源和摘要。构建制品上传器为 `actions/upload-artifact` v3.2.1，源码固定为 `ff15f0306b3f739f7b6fd43fb5d26cd321bd4de5`，`dist/index.js` SHA-256 为 `234e2ac32fa481faddfcc6892c9731eb496754676b5b419368373ac691197986`；仅在 CI 镜像中使用。
- Maven 依赖走 `https://dmznexus.bsoft.com.cn/nexus/repository/public/`，npm 走 `https://dmznexus.bsoft.com.cn/nexus/repository/bnpm/`。已在 job 容器完成 npm ci（410 个包，冷缓存较慢）；Maven 元数据和 jar 下载可用，完整 Maven 构建仍待验证。
- `.gitea/workflows/ci.yml` 与 `scripts/shared-release/gitea-ci.sh` 已在试点分支推送到 Gitea。真实 push 事件已启动 runner-smoke（通过）和 verify（在现有质量门禁失败）。已在镜像内运行仓库研发流程测试 35 项通过；隔离容器运行完整工作流脚本至现有 main `06b6864965a8eb5d5a5e6b02f29fac10d84c48f6`：研发流程 35 项通过、npm ci 410 个包通过，前端 code:check 以 2 项新 Hooks 依赖问题及 3 项新增标签映射问题失败，后续阶段未运行。Gitea push 事件和 Runner 调度已验证，PR 事件尚未验证。PR 在 Gitea 1.22 测试 PR head；合并后仍需测试实际 main 提交。先修复现有失败，再配置强制状态检查。
- Gitea Actions 制品服务已用小文件实测上传；完整 CI 的正式制品上传仍需验证。当前没有人工发布页面。

## 发布器试点

服务器入口：`/usr/local/sbin/rhn-release status`。发布器在 `scripts/shared-release/rhn-release.sh` 中；它按版本目录存储 jar、前端与 SHA256 清单，使用 `flock` 串行化，停止后端、切换两部分、启动并检查后端健康；失败恢复原文件。它不会迁移或回滚数据库。`rhn-import-ci-artifact` 校验成功主线运行及其制品，拒绝未知基线和迁移差异；目前仅通过隔离测试，尚未用真实完整制品验证。

命令（仅由授权的服务器运维执行，必须先完成独立的变更、产物和数据库兼容性审核）：

```sh
rhn-release status
rhn-import-ci-artifact <Gitea页面运行编号> schema-unchanged
rhn-release deploy ci-<Gitea页面运行编号>
rhn-release rollback
```

`schema-unchanged` 是操作者的确认，并非系统已自动证明数据库兼容；涉及数据库变更、破坏旧代码兼容性或不确定时，停止并制定数据库备份与恢复方案。导入器关联 Gitea 运行和上传文件并核验文件哈希；发布器另检查提交属于 main 历史且 `RHN Gitea CI / verify (push)` 成功。内部 prepare 标记只是防误操作，服务器 root 仍须可信。发布器检查后端健康和 Nginx 首页可访问，但尚未用真实完整制品验证导入，也不自动验证业务 API；**完成这些验证前不要用于验收发布**。共享环境采用现有服务配置，不能覆盖 `/opt/rhn-demo/config/`。

## 待完成

1. 将当前演示补丁纳入可追溯的构建基线。当前 Oracle Flyway 为 1.131.1，新代码有 1.131.2、1.131.3、1.131.4 三个待执行迁移；只读检查未发现该账号具有备份或 Flashback 权限，也没有可见的 Data Pump 导出目录。必须先由数据库管理员提供并验证数据库备份与恢复方案。
2. 修复现有质量门禁问题后，实际验证 Gitea PR 和 main 两种触发、状态回写、内网依赖和完整构建；确认权限后启用分支保护。
3. 使用真实成功主线 CI 验证完整制品的上传、导入和校验；避免使用不校验来源的直接 prepare。
4. 增加前端和业务冒烟、审计身份、故障注入和真实环境维护窗口演练，再开放团队手动发布/回退。

## 2026-11-02 真实环境演练

以基线 jar 和前端的逐文件相同副本 `drill-20261102` 演练，未更换业务版本或修改数据库。第一次因默认 40 秒健康等待不足自动恢复，服务随后恢复健康；等待上限调整为 180 秒后，成功发布演练副本并回退基线。回退后核对 jar 和全部前端文件与基线一致，后端健康 UP、HTTPS 页面 200。当前 previous 指向同内容的演练副本，不是新的业务版本。两次重启造成短暂不可用；后续应选择团队维护窗口。该演练未验证新代码、数据库迁移、业务功能及 CI 制品溯源。

## 独立构建与夜间全量验证

以下配置替代上文中要求每次通过 CI 和每次迁移前备份的试点限制；服务器时间使用 Asia/Shanghai。

Gitea 1.22 不提供 Actions `schedule` 触发器，因此服务器的 `rhn-nightly-verify.timer` 每天服务器本地时间 02:00 固定主线提交，使用受限容器执行全量验证；结果、提交和日志路径写到 `/var/lib/rhn-nightly-verify/status`，完整日志在同目录。提交时的 Actions 只保留快速构建。夜间验证失败需要检查日志，不阻止发布。

发布请求单独从主线提交编译前后端并生成带校验和的产物；编译失败不切换线上。包含 Oracle 迁移时，由应用启动时的 Flyway 执行，不自动备份。Oracle DDL 可能已提交：迁移发布失败时保留现场并停止服务，必须先核对 Flyway 历史、表结构和实际运行文件；不得以恢复旧 jar 代替数据库恢复。迁移成功后，跨迁移的旧版本回退被拒绝，需先核对旧代码与当前数据库的兼容性，必要时制定独立恢复方案。普通不涉及迁移的失败仍尝试恢复原文件并检查健康。
