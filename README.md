# PreventWeb

通用浏览器弹窗拦截器。阻止网页在没有用户操作的情况下自动弹出窗口、标签页或跳转到其他地址。

提供两种版本：

- **Chrome 扩展**（MV3）：拦截最完整，带网络层兜底规则
- **油猴脚本**（Tampermonkey / Violentmonkey）：单个 JS 文件，安装方便

---

## 功能

拦截以下常见弹窗 / 跳转方式：

| 方式 | 说明 |
|---|---|
| `window.open` | 包括 `top.open`、`parent.open`、iframe 内的调用；用 getter/setter 锁住，防止页面脚本覆盖 |
| `<a target="_blank">` | 包括程序化 `click()` / `dispatchEvent` 触发的链接 |
| `showModalDialog` / `showModelessDialog` | IE 遗留的模态弹窗 |
| 表单 | `<form target="_blank">`、`submit` 事件，以及不触发事件的直接 `form.submit()` |
| `<meta http-equiv="refresh">` | 自动跳转 |
| `location.assign` / `location.replace` | 通过 Navigation API 拦截 |
| `location.href = ...` | 通过 Navigation API 拦截；`beforeunload` 作为最后兜底 |

**拦截策略**：无真实用户手势的弹窗 / 跳转一律拦截；真实点击后 1 秒内的弹窗放行（导航放宽到 5 秒），避免影响正常登录、OAuth 等窗口。已知弹窗域名（当前为 `easyliao.com`）无论是否有手势都拦截。

---

## 安装

### Chrome 扩展

1. 克隆或下载本仓库
2. 打开 `chrome://extensions`
3. 开启右上角「开发者模式」
4. 点击「加载已解压的扩展程序」，选择本仓库目录（包含 `manifest.json` 的文件夹）

需要 Chrome 111+（使用了 `world: "MAIN"` 内容脚本）。

### 油猴脚本

在 Tampermonkey / Violentmonkey 中安装 `PreventWeb.user.js` 即可。

从 Greasy Fork 导入时，请填写**原始 JS 地址**，不要填 GitHub 的 blob 页面地址，也不要把 `content.js` / `manifest.json` / `rules.json` 一起导入：

```
https://raw.githubusercontent.com/qinlinzhi123Q-cyber/PreventWeb/main/PreventWeb.user.js
```

如果 `raw.githubusercontent.com` 访问不了，可用备用地址：

```
https://github.com/qinlinzhi123Q-cyber/PreventWeb/raw/main/PreventWeb.user.js
```

选项保持：语言 `JavaScript`，同步 `自动`。

---

## 文件说明

| 文件 | 用途 |
|---|---|
| `manifest.json` | Chrome MV3 扩展配置 |
| `content.js` | 核心拦截逻辑，扩展版使用 |
| `rules.json` | 声明式网络规则，兜底拦截 easyliao 域名请求 |
| `PreventWeb.user.js` | 油猴脚本版，逻辑与 `content.js` 一致 |
| `.gitignore` | 排除 `.DS_Store` 和 Chrome 生成的 `_metadata` |

---

## 自定义

在 `content.js` 或 `PreventWeb.user.js` 顶部可调整：

```js
const ALWAYS_BLOCK_HOSTS = [
  /(^|\.)easyliao\.com$/i
];

const GESTURE_GRACE_MS = 1000;      // 用户手势后允许弹窗的时间窗口
const NAV_GESTURE_GRACE_MS = 5000;  // 导航的放宽窗口
```

- 想拦截**所有**弹窗（包括用户点击触发的）：把 `GESTURE_GRACE_MS` 和 `NAV_GESTURE_GRACE_MS` 改成 `0`
- 想增加强制拦截的域名：往 `ALWAYS_BLOCK_HOSTS` 里加正则即可

改完后，Chrome 扩展需要去 `chrome://extensions` 点「重新加载」，并刷新网页；油猴脚本更新后重新打开页面即可。

---

## 原理简述

- 脚本以 `document_start` 在页面自己的 JS 之前运行，提前接管弹窗 API。
- 拦截 `window.open` 时**不能返回 `null`**：部分脚本会紧接着调用 `cw.focus()`，`null` 会抛错并被 `catch` 捕获，转而执行 `window.location = url` 把当前页跳走。这里返回一个带 `focus()` 空方法的 Proxy 假窗口。
- `window.location` 是 `[LegacyUnforgeable]` 属性，无法直接覆盖，因此使用 Navigation API 的 `navigate` 事件拦截导航。
- Chrome 扩展额外用 `declarativeNetRequest` 规则拦截 easyliao 域名请求，即使 JS 层被绕过也不会加载弹窗脚本。

---

## 验收

使用 Chrome 159 + Puppeteer 测试：

- 原目标页面 `https://kaoyan.xdf.cn/202612/15578435.html`：修复前稳定弹出 easyliao 客服窗口，安装 PreventWeb 后扩展版与油猴版均不再弹窗、也不跳页。
- 合成测试页覆盖 `window.open`、`target=_blank`、`showModalDialog`、`form.submit()`、`location.assign`、`location.replace`、`meta refresh`、延时弹窗：未拦截基线复现多个弹窗，PreventWeb 两个版本均 0 弹窗、0 跳转。

---

## 限制

- 极少数通过浏览器原生机制或扩展 API 打开的窗口不在拦截范围内。
- `location.href = ...` 赋值主要依赖 Navigation API；不支持该 API 的老浏览器中只能靠 `beforeunload` 提示，且 Chrome 要求页面发生过用户交互才会显示该提示。
- 默认放行真实用户点击后的弹窗，如有特殊需求请按上面「自定义」调整时间窗口。
