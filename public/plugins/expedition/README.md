# 远洋刷塔直播间（Expedition Live Theater）

为鲸鲸小镇观景台提供高清（1280×720 HiDPI）远洋副本实时直播剧场、25 种随从专属技能演出、战斗节拍单步回放、浏览器端录像归档（IndexedDB）与录像 JSON 导入/导出。

通过核心插件全屏浮层接口（`api.ui.openOverlay` 的 `mount` 模式）接入，默认不加载，不影响首屏体积和 B 站 Toy 静态包构建。

## 启用

在 `public/js/config.js` 的 `plugins` 数组里加入 `'expedition'`：

```js
// public/js/config.js
plugins: [
  'expedition',
],
```

启用后，地图左下角工具栏会新增 **远征直播** 按钮；点击即可打开全屏剧场。

- 浮层打开期间支持快捷键：`Space` 暂停/继续、`←` / `→` 切招（暂停时）或切换节点、`Esc` 回到小镇（由核心统一接管并屏蔽底层地图快捷键）。
- 即使本机暂无远征记录，也可以在待命页直接观看内置的 **示例录像**（T3 深渊心腔 · 奇点 Boss 战），或导入本地录像 JSON 观看。

## 会发送哪些数据

本插件**不向任何第三方服务器发送任何数据**，所有网络请求仅限本地 `server.py` 提供的只读代理，且**仅在剧场浮层打开期间**轮询（关闭浮层、切后台标签页自动停止/暂停，并遵守观景台的刷新档位设置）：

- `GET /local/expedition-status`（对应上游只读 `GET /expedition/status`）：读取本机角色当前远征进度、节点与血量/SAN 快照。
- `GET /local/subusers`（对应上游只读 `GET /subusers`）：读取本机宠物列表，用于补全出战小队头像与属性。

本机角色的 Token 只留在 `server.py` 中，永远不会进入浏览器或写入录像文件。

### 本地录像存储

- 直播录制与历史回放全部保存在**当前浏览器的 IndexedDB**（`whaleTown.expedition`，最多保留最近 30 场，超出自动清理最旧记录），不向本机磁盘写文件。
- 可随时点击剧场工具栏的 **导出 JSON** 保存单场录像，或点击 **导入 JSON**（单文件上限 2MB，导入前自动做结构校验和敏感字段清洗）播放他人或外部脚本分享的录像。

## 素材来源与许可

- `assets/*.png`（27 张透明背景角色与载具像素立绘：25 种官方远洋物种 + `sub_explorer.png` + `skiff_explorer.png`）全部由 [@drkang7](https://github.com/drkang7) 为本项目原创制作，按本仓库的 **MIT License** 授权使用与再分发。
- `assets/demo_t3_abyssal_heart.json` 为本插件自带的脱敏 **示例录像**，仅用于功能展示与离线预览，不代表官方实盘数据。
