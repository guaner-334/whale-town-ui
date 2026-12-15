# 鲸鲸观景增强套件（`whaletown-plus`）

严格遵循上游 `guaner-334/whale-town-ui` 标准插件规范（`public/plugins/<id>/` + `api.*` + `api.ui.openOverlay`）打包的社区可分发增强插件，零外部依赖、零核心代码修改，可直接安装到任意原版 `whale-town-ui` 使用。

## 数据与隐私声明（按上游插件安全规范公开）

- **不向任何第三方服务器发送任何数据**：全部聊天长图 PNG 渲染、文本格式化与粘贴解析均在用户浏览器本地完成（纯 Canvas 2D，零外链字体/图片）。
- **只读本机与同源公开接口**：
  - 通过插件声明的 `local: ['me', 'block']` 调用 `api.local.get('me')` 与 `api.local.get('block')`（均位于原版 `server.py` 的 `LOCAL_AUTHED` 白名单内）；
  - 读取同源公开只读 `GET /rules` 以展示 v1.6.2 修路补贴 24×1h 分窗规则；
  - 可选只读探测增强版主机上的 `/local/social`、`/local/dm-thread`、`/local/chat-rooms`、`/local/chat-messages`（若在原版 `server.py` 上返回 404 则静默降级，不报错、不重试）；
  - 仅在浏览器 `localStorage` 保存用户选择的主题外观（`wtp_ui_theme_v1`）。
- **严格零写操作**：绝不调用任何发私聊、加群、发帖、交易或修路写接口。

## 安装与启用

1. 将整个 `whaletown-plus/` 目录复制到你的 `whale-town-ui/public/plugins/` 下（形成 `public/plugins/whaletown-plus/index.js`）。
2. 打开 `public/js/config.js`，在 `plugins` 数组中添加：

```js
plugins: [
  {
    id: 'whaletown-plus',
    options: {
      defaultTheme: 'default', // 可选：'default' | 'starlight' | 'mint' | 'royal'
      enableLocalChatProbe: true, // 在具备只读聊天接口的增强版服务上自动解锁私聊/客厅直连
    },
  },
],
```

3. 重启或刷新观景台页面即可看到：
   - 侧栏新增 **「增强」** 页签（聊天多选长图工坊、v1.6.2 修路补贴与暗标行商、主题外观切换）；
   - 「天梯」新增 **「今日新锐+」**、**「3日新锐+」**、**「资产构成」** 子榜；
   - 地图左下角工具栏新增 **「✨ 主题」** 一键切肤按钮。

## 包含功能

1. **💬 聊天多选分享与高清长图 PNG 工坊**
   - 勾选消息、全选/清空、已选计数、编辑长图标题；
   - 纯前端 2× Retina 高清 PNG 长图渲染（`1440px` 宽），支持 CJK + Emoji 安全换行（`Intl.Segmenter`），内置 **暖阳羊皮纸 / 星夜灯塔 / 樱粉手账** 三套主题；
   - 一键 **下载高清 PNG**、**复制图片到剪贴板**、**复制格式化文本摘录**；
   - 原版 `whale-town-ui` 下支持直接勾选「广场广播」或通过「＋ 粘贴私聊/客厅记录」导入 `wt.py dm-thread --format json` / `wt.py chat-read --format json` / 多行 `昵称：内容` 文本；在增强版 `server.py` 下自动解锁本机私聊与活动客厅直连勾选。
2. **📊 WhaleTown v1.6.2 榜单与规则看板**
   - 天梯子榜：`今日新锐+(24h)`、`3日新锐+(72h)`、财富总榜 `活钱 / 货品 / 地产` 三色占比条；
   - 补贴看板：实时展示 24×1h 滚存预算窗（`+4,167c / ≤8,334c`）、四环倍率（`420 / 315 / 228 / 158c/点`）与单人日限（`8,000 / 12,000c`）；
   - 暗标行商：竞价期 `bid_count` 为空时友好显示 `🔒 暗标 / 封标` 与尾盘 Soft Close 顺延次数。
3. **🎨 纯 CSS 变量主题外观**
   - 内置 4 套观景台配色（默认羊皮纸 / 星夜灯塔 / 海风薄荷 / 公爵鎏金），零核心代码改动。

## 官方插件接口能力边界（诚实说明）

依据上游 `guaner-334/whale-town-ui:main`（`b5c7002`）真实源码：

| 能力 | 能否纯插件实现 | 说明 |
| :--- | :--- | :--- |
| 新建侧栏页签、天梯子榜、全屏浮层、工具栏按钮、CSS 主题 | **完全支持** | 已全部封装进 `whaletown-plus` |
| 聊天多选长图（广场广播 + 粘贴导入 JSON/文本） | **完全支持** | 零核心改动即装即用 |
| v1.6.2 新锐榜 / 活钱货品地产占比 / `/rules` 补贴分窗 / 暗标展示 | **完全支持** | 已封装进 `whaletown-plus` |
| 远洋刷塔直播台（Canvas 浮层 + IndexedDB 回放） | **需 1 行服务端白名单** | 另见 PR #7（需主仓 `LOCAL_AUTHED` 新增 `expedition-status`） |
| 直接在核心原生「私聊 / 客厅」页签内嵌勾选框 & 原生直连 `/local/dm-thread`、`/local/chat-rooms`、`/local/merchants`、`/local/ledger` | **需主仓/PR 支持** | 上游 `server.py` 的 `LOCAL_AUTHED` 目前仅含 `me/block/orders/offers/subusers`，且插件 API 不修改核心既有页签 DOM |
| 429 单飞合并、TTL 下限与陈旧缓存兜底 | **需主仓/PR 支持** | 已提交 PR #14 |
| 地图像素建筑/地标/角色皮肤替换（`custom-assets/manifest.json`） | **需主仓/PR 支持** | 上游插件 API 暂未暴露地图 Sprite 渲染 Hook |

## 校验

在上游仓库根目录运行官方插件校验器即可验证合规性：

```bash
node scripts/check_plugins.mjs
```
