# 《星野漫游》V33 GitHub Pages 发布交接（2026-12-05）

## 已完成
- 专属公开仓库：`linzi1760/xingye-roam`（用户账号已创建，沿用，不创建重复仓库）。
- V33 完整游戏 `index.html` 已通过 GitHub 连接上传；远端 Git Blob SHA-1 `a1e191a9cd1b1c200cbcb4a50a56a9a8dbc69803` 与本地源文件完全一致；源文件 SHA-256 `a74e694ca08d000aaf2582edc7dc596b9ecf99d4f9d5ac0739fbb7b5b018bcc3`。
- `sw.js`、`.nojekyll`、`README.md`、`docs/`、`.github/workflows/deploy.yml` 均已提交；不触碰其他仓库或游戏内部逻辑。
- 本地 Chromium 冒烟验收：390×844、844×390、568×320、1280×720，四组均 PASS：打开、主界面、游戏入口、Canvas、暂停和继续；这不是公网或真机验收。

## 唯一阻断：GitHub Pages 尚未开启
- 首次工作流：`https://github.com/linzi1760/xingye-roam/actions/runs/47470720945`。
- 失败点：`actions/configure-pages@v5`；原始日志明确返回 `Get Pages site failed ... Not Found`。
- 当前 GitHub 工具支持文件提交，但没有 GitHub Pages 设置写入操作；本机没有已登录的 `gh`。

## Codex 只需完成剩余发布动作
1. 使用账号 `linzi1760` 的已登录 CLI 执行：
   ```bash
   gh api --method POST repos/linzi1760/xingye-roam/pages -f build_type=workflow
   ```
   如页面已启用则忽略创建冲突；如果 API 提示权限不足，请在 `https://github.com/linzi1760/xingye-roam/settings/pages` 将 **Build and deployment → Source** 改为 **GitHub Actions**。
2. 重新运行已有工作流：
   ```bash
   gh run rerun 47470720945 -R linzi1760/xingye-roam
   gh run watch 47470720945 -R linzi1760/xingye-roam
   ```
3. 实际访问 `https://linzi1760.github.io/xingye-roam/`，检查 HTTP 200 且返回《星野漫游》V33 页面，不要把候选 URL 当作已验证。
4. 分别在手机竖屏 390×844、横屏 844×390 及短屏横屏 568×320 验证：首页双入口、进入冒险、按住上浮、松手下降、暂停恢复、地图解锁提示、存档。
5. **只有网址真实可访问并验证后**，生成最终试玩二维码及验收报告。

## 禁止事项
- 不要修改游戏画面、操作、飞行物理、60 站解锁、存档、已确认的 1.8 秒轻量通知。
- 不要新建其他仓库，也不要把本项目混入 OPC 或其他游戏。
- 不要把本地 Chromium 检查称为 iPhone/Android 微信真机测试。
