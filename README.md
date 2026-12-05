# 星季 · 星野漫游 V33 手机版

本仓库为《星季／星野漫游》V33 独立 H5 试玩游戏，支持手机横屏、竖屏和旋转屏幕后继续游玩。

- `index.html`：包含美术及游戏逻辑的完整单文件游戏（游戏 SHA-256：`a74e694ca08d000aaf2582edc7dc596b9ecf99d4f9d5ac0739fbb7b5b018bcc3`）。
- `sw.js`：已有离线回退，不改变游戏机制。
- `docs/`：V33 的变更与 Chromium 模拟验收。
- `.github/workflows/deploy.yml`：GitHub Pages 自动部署流程。

GitHub Pages 首次部署需在仓库 `Settings → Pages` 中启用发布，选择 `GitHub Actions` 作为 Source。

游戏存档保存在当前设备和浏览器的 `localStorage`，更换设备或清除浏览器数据不会自动同步进度。

当前版本：V33（2026-12-04）。真实 iPhone、Android、微信内浏览器还需真机验收。
