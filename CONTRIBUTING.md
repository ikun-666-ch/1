# GitHub 协作规范

- `main` 保存发布版本，通过从 `dev` 发起的 Pull Request 合并。由仓库管理员启用分支保护，要求通过 PR 更新，关闭强制推送和删除。
- `dev` 集成日常开发。先执行 `git fetch origin`，再从 `origin/dev` 建立 `姓名缩写/任务`，例如 `ych/day1-foundation`。
- 提交采用 `type(scope): 变更`。类型常用 `feat`、`fix`、`test`、`docs`、`chore`。提交前运行相关测试及 `git diff --check`。
- 提交到个人分支后在 GitHub 开 PR，目标为 `dev`。PR 写明验证步骤、配置改动与数据库迁移，再合并。
- 环境变量只提交示例模板。真实凭据、日志、构建产物、真实用户数据和本地 IDE 状态留在本机或部署环境。
