# 插件

第三方服务（比如赛事、竞猜、数据看板）可以写成插件接入观景台，不用改核心代码。插件放在 `public/plugins/<id>/`，在 `public/js/config.js` 里启用：

```js
plugins: [
  { id: 'wwe', options: { apiBase: 'https://wwe.example.com' } },
],
```

默认是 `plugins: []`，什么都不加载。B 站 Toy 版永远不带插件（构建时写死 `plugins: []`，也不拷贝这个目录）。

## 安全约定（启用前请读）

- 插件和主程序在同一个页面里运行，**拥有和主程序一样的权限**。只启用你信任、读过代码的插件。
- 插件只能通过 `api` 使用观景台的数据和界面，**不能 import 核心模块**（`scripts/check_plugins.mjs` 会检查）。
- 只读本机数据：`api.local.get(name)` 只能读插件在 `local` 里声明、并且 `server.py` 的 `LOCAL_AUTHED` 白名单里有的只读接口。新增别名要由维护者审核。
- 写操作（报名、上传等）只能发往插件自己的服务，不能用本机角色的 Token 替玩家在小镇里做任何事。
- 每个插件目录必须有 `README.md`，写清楚**会向哪里发送哪些数据**。
- 插件出错只会在控制台记录、弹一条提示，不会影响主界面；但插件代码里自己开的定时器等异步错误仍可能触发页面底部的报错条。

## 插件格式

`public/plugins/<id>/index.js` 默认导出一个对象：

```js
export default {
  id: 'my-plugin',            // 与目录名一致，^[a-z0-9-]{1,32}$
  name: '我的插件',
  local: ['subusers'],        // 可选：要读的 /local/* 别名
  setup(api) {
    api.ui.addStylesheet('./style.css');
    api.ui.addRankTab({ id: 'my_rank', label: '我的榜', render: () => `<p>${api.html.escape('你好')}</p>` });
    api.ui.onAction('hello', (data, el) => api.ui.toast(`点了 ${data.who}`));
    api.poll(async () => { /* fetch 你自己的服务，然后 */ api.ui.requestRender(); }, 15000);
  },
};
```

`render()` 返回 HTML 字符串，核心会包一层 `<div data-plugin="<id>">`。里面带 `data-pa="动作名"` 的元素被点击时，会调用 `api.ui.onAction` 注册的处理函数，参数是该元素的 `dataset` 副本和元素本身。核心的 `data-actor="res_…"`（定位居民）和 `data-block="3,3"`（定位区块）链接在插件内容里照常可用，也可以直接用 `api.html.actorLink` / `blockLink` 生成。

**所有来自接口的文本都要先 `api.html.escape()`**（或 `api.html.text()`，它在 Toy/隐藏链接模式下还会去掉外部 URL）。

## api 一览

| 名称 | 说明 |
| :-- | :-- |
| `api.id` / `api.options` | 插件 id；config 里的 `options`（只读） |
| `api.env` | `{ mode, disableLocal }` |
| `api.state` | 核心状态（只读）：`overview`、`residents`、`leaderboards`、`events`、`activeResidentId`、`me` 等 |
| `api.on(evt, fn)` | 订阅核心事件，返回取消函数。事件：`overview`、`events`、`leaderboards`、`newspaper`、`forum`、`market`、`local`、`accounts`、`localBlock`、`journal`、`online`、`refreshMode` |
| `api.poll(fn, ms)` | 定时任务（最短 5 秒），返回 `stop()`；页面隐藏时暂停、失败自动退避、遵守用户选的刷新档位。`fn` 抛错算一次失败 |
| `api.local.get(name)` | 读取当前选中居民的 `/local/<name>`；没有选中居民或在 Toy 里返回 `null` |
| `api.ui.addTab({ id, label, icon, render })` | 新增侧栏页签（`icon` 用核心图标名，比如 `trophy`、`scroll`、`chart`） |
| `api.ui.addRankTab({ id, label, render })` | 在「天梯」里新增一个子榜单 |
| `api.ui.requestRender()` | 当前正显示本插件的页签/子榜单时重画 |
| `api.ui.onAction(name, fn)` | 处理 `data-pa` 点击 |
| `api.ui.addToolbarButton({ label, title, onClick })` | 地图左下工具栏按钮，返回 `{ setHidden(bool), setBadge(bool) }` |
| `api.ui.toast(msg, ms?)` | 顶部轻提示 |
| `api.ui.notify({ badge, title, desc, actions })` | 地图上方的通知卡；`actions: [{ label, primary, onClick }]`，自动附带「稍后再看」 |
| `api.ui.openOverlay({ title, subtitle, url \| mount, onKey, onClose })` | 全屏浮层，`url` 和 `mount` 二选一，返回 `{ close(), setTitle(title, subtitle), open }`。`url`：iframe，只允许 https（本机 http 例外），带 `sandbox` 和 `referrerpolicy=no-referrer`。`mount(el, handle)`：插件自己往 `el` 里画内容，见下文「全屏浮层」 |
| `api.ui.closeOverlay()` | 关闭本插件打开的浮层（别的插件的浮层不受影响） |
| `api.ui.addStylesheet(href)` | 加载样式表，相对路径以插件目录为基准；只允许本站或 https |
| `api.html` | `escape`、`text`、`actorLink(id, nick)`、`blockLink(id)`、`avatar(id, model)`、`portraitURL(id, model)`、`fmtNum`、`timeAgo` |
| `api.map` | `focusBlock(blockId)`、`focusActor(residentId)` |
| `api.log(...)` | 带插件前缀的 `console.info` |

## 全屏浮层

浮层的外框由核心统一管理，两种内容用同一套规则：

- 同一时间只有一个浮层。打开新浮层时，旧浮层会先关闭（照常调用它的清理函数和 `onClose`）；如果旧浮层的这些回调里又打开了浮层，那个浮层也会被关掉，以最新一次 `openOverlay` 为准。
- Esc、右上角「回到小镇」按钮、点击浮层外的深色背景都会关闭浮层。Esc 由核心在最前面拦下，插件收不到。
- 浮层打开期间，页面其余部分不可点击、不可聚焦，地图的键盘快捷键（方向键、WASD、缩放、Esc 取消选中等）全部失效。关闭后焦点回到打开前的位置。

**插件自己画内容（`mount`）**：核心给一个空的 `<div>`（`position: relative`，铺满浮层），插件往里放 DOM 或 canvas。`mount` 可以返回一个清理函数（也可以是 async 函数，返回清理函数的 promise），浮层关闭时调用，用来停掉动画、定时器、轮询等。`mount` 出错时浮层里会显示「浮层内容加载失败」，错误打到控制台。

键盘用 `onKey(e)`，不要在 `window` 上自己监听：浮层打开期间，除 Esc 外的每个按键都会先交给 `onKey`，焦点不在浮层里也一样（浮层里的输入框例外，打字不会触发 `onKey`）。处理了的键请调用 `e.preventDefault()`，核心随后会阻止它继续传播。

```js
const handle = api.ui.openOverlay({
  title: '远征直播',
  subtitle: 'T3 深渊心腔',
  mount(el, ov) {
    const canvas = document.createElement('canvas');
    canvas.width = 1280; canvas.height = 720;
    canvas.style.cssText = 'width:100%;height:100%;object-fit:contain';
    el.appendChild(canvas);
    let raf = requestAnimationFrame(function draw() { /* 画一帧 */ raf = requestAnimationFrame(draw); });
    const stop = api.poll(async () => { /* 拉数据，需要时 ov.setTitle('远征直播', '第 5 节点') */ }, 5000);
    return () => { cancelAnimationFrame(raf); stop(); }; // 关闭时清理
  },
  onKey(e) {
    if (e.key === ' ') { e.preventDefault(); /* 暂停/继续 */ }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); /* 快退/快进 */ }
  },
  onClose() { /* 可选：浮层已关闭 */ },
});
// 之后可用 handle.close() 或 api.ui.closeOverlay() 主动关闭
```

`mount` 的内容和插件其他代码一样运行在主页面里，往 DOM 里写接口返回的文本时同样要先 `api.html.escape()`。

## 检查

```bash
node scripts/check_plugins.mjs
```

会检查：目录名、`index.js` 能被导入且导入时不碰浏览器全局变量、只 import 自己目录里的文件、默认导出的结构、`README.md` 是否存在。CI 每个 PR 都会跑。
