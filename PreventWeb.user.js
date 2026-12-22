// ==UserScript==
// @name         PreventWeb - 通用弹窗拦截器
// @namespace    https://github.com/local/PreventWeb
// @version      2.0.0
// @description  拦截自动弹出窗口与常见跳转方式：window.open、target=_blank、程序化点击、showModalDialog、meta refresh、表单提交、location 跳转等
// @author       local
// @match        *://*/*
// @grant        none
// @run-at       document-start
// ==/UserScript==

/*
 * PreventWeb - 通用弹窗拦截器
 *
 * 以 @run-at document-start + @grant none 注入，早于页面自身脚本执行。
 * 拦截范围：
 *   1. window.open / top.open / parent.open / iframe 内的 open
 *   2. <a target="_blank"> 及程序化 click()/dispatchEvent 触发的链接
 *   3. window.showModalDialog / showModelessDialog
 *   4. <form target="_blank">、form.submit()、form.requestSubmit()
 *   5. <meta http-equiv="refresh"> 自动跳转
 *   6. location.assign / location.replace，以及无用户手势的 location 跳转
 *
 * 策略：无用户手势（或已知弹窗域名）的弹窗/跳转一律拦截；
 * 真实用户点击后 1 秒内的弹窗放行，避免影响正常登录/OAuth 窗口。
 */
(() => {
  'use strict';

  const FLAG = '__PreventWebInstalled';
  if (window[FLAG]) return;
  window[FLAG] = true;

  // 已知“自动弹窗”域名，出现即拦截，不受用户手势影响。
  const ALWAYS_BLOCK_HOSTS = [
    /(^|\.)easyliao\.com$/i
  ];

  const GESTURE_GRACE_MS = 1000;      // 用户手势后允许弹窗的窗口
  const NAV_GESTURE_GRACE_MS = 5000;  // 跳转发生较晚，放宽到 5 秒
  let lastGestureAt = 0;

  // 只认真实用户事件。程序化 click() 也会派发 click 事件，不能算手势，
  // 否则后续 form.submit() / location.replace() 会被误判为“用户触发”。
  const markGesture = (event) => {
    if (!event || event.isTrusted) lastGestureAt = Date.now();
  };
  ['pointerdown', 'mousedown', 'touchstart', 'keydown', 'click'].forEach((type) => {
    window.addEventListener(type, markGesture, { capture: true, passive: true });
  });

  const hadGesture = (ms = GESTURE_GRACE_MS) => Date.now() - lastGestureAt < ms;

  const log = (kind, value) => {
    try { console.info('[PreventWeb] blocked ' + kind + ':', value); } catch (_) {}
  };

  const isAlwaysBlocked = (value) => {
    if (value == null) return false;
    const raw = String(value);
    try {
      const hostname = new URL(raw, location.href).hostname;
      return ALWAYS_BLOCK_HOSTS.some((re) => re.test(hostname));
    } catch (_) {
      return ALWAYS_BLOCK_HOSTS.some((re) => re.test(raw));
    }
  };

  const shouldBlock = (value, options = {}) => {
    if (options.force) return true;
    if (isAlwaysBlocked(value)) return true;
    if (!hadGesture(options.graceMs || GESTURE_GRACE_MS)) return true;
    return false;
  };

  // 假窗口：不能返回 null。某些脚本会紧接着调用 cw.focus()，
  // null 会抛错并被 catch 捕获，进而把当前页跳转到目标网址。
  const makeFakeWindow = () => new Proxy({
    closed: false,
    location: { href: '', assign() {}, replace() {} },
    document: {},
    opener: window,
    parent: window,
    self: window,
    top: window,
    frames: []
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    }
  });

  const safeOverride = (obj, prop, value) => {
    try {
      Object.defineProperty(obj, prop, { configurable: true, writable: true, value });
      return true;
    } catch (_) {
      try { obj[prop] = value; return true; } catch (_) { return false; }
    }
  };

  // 1) window.open —— 用 getter/setter 锁住，防止页面脚本再次覆盖。
  const nativeOpen = window.open.bind(window);
  const openWrapper = function (url, target, features, replace) {
    if (shouldBlock(url)) {
      log('window.open', url);
      return makeFakeWindow();
    }
    return nativeOpen(url, target, features, replace);
  };
  try {
    Object.defineProperty(window, 'open', {
      configurable: true,
      get: () => openWrapper,
      set: () => {} // 忽略页面后续对 window.open 的覆盖
    });
  } catch (_) {
    safeOverride(window, 'open', openWrapper);
  }

  // 2) 老式模态对话框（IE 遗留，部分国内站点仍在使用）
  ['showModalDialog', 'showModelessDialog'].forEach((name) => {
    const original = window[name];
    if (typeof original === 'function') {
      safeOverride(window, name, function (url) {
        if (shouldBlock(url)) {
          log(name, url);
          return makeFakeWindow();
        }
        return original.apply(window, arguments);
      });
    }
  });

  // 3) 链接点击：拦截 target="_blank" 以及程序化 click / dispatchEvent
  document.addEventListener('click', (event) => {
    const node = event.target && event.target.closest
      ? event.target.closest('a[href], area[href]')
      : null;
    if (!node) return;
    const href = node.getAttribute('href');
    const isBlank = /(^|\s)_blank(\s|$)/i.test(node.getAttribute('target') || '');
    if (isBlank || !event.isTrusted) {
      if (shouldBlock(href, { force: !event.isTrusted })) {
        event.preventDefault();
        event.stopPropagation();
        log('link click' + (isBlank ? ' [target=_blank]' : ''), node.href);
      }
    }
  }, true);

  // 4) 表单：submit 事件 + 直接调用 form.submit()（后者不触发 submit 事件）
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!form) return;
    const isBlank = /(^|\s)_blank(\s|$)/i.test(form.getAttribute('target') || '');
    if (isBlank || !event.isTrusted) {
      if (shouldBlock(form.getAttribute('action'), { force: !event.isTrusted })) {
        event.preventDefault();
        event.stopPropagation();
        log('form submit', form.action);
      }
    }
  }, true);

  const nativeFormSubmit = HTMLFormElement.prototype.submit;
  safeOverride(HTMLFormElement.prototype, 'submit', function () {
    if (shouldBlock(this.getAttribute('action'))) {
      log('form.submit()', this.action);
      return;
    }
    return nativeFormSubmit.apply(this, arguments);
  });

  // 5) meta refresh 自动跳转
  const disableMetaRefresh = (meta) => {
    const content = meta.getAttribute('content') || '';
    const match = content.match(/^\s*\d+\s*;\s*url\s*=\s*(.+)$/i);
    if (!match) return;
    const url = match[1].replace(/^["']|["']$/g, '');
    if (shouldBlock(url, { force: true })) {
      meta.setAttribute('http-equiv', 'preventweb-disabled');
      meta.setAttribute('content', '');
      log('meta refresh', url);
    }
  };
  const scanMetaRefresh = () => {
    document.querySelectorAll('meta[http-equiv="refresh" i]').forEach(disableMetaRefresh);
  };
  try {
    new MutationObserver(scanMetaRefresh).observe(document, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['http-equiv', 'content']
    });
    scanMetaRefresh();
  } catch (_) {}

  // 6) location.assign / location.replace（直接赋值 href 无法被覆盖，见下方 beforeunload）
  try {
    const nativeAssign = window.location.assign.bind(window.location);
    safeOverride(window.location, 'assign', function (url) {
      if (shouldBlock(url)) { log('location.assign', url); return; }
      return nativeAssign(url);
    });
    const nativeReplace = window.location.replace.bind(window.location);
    safeOverride(window.location, 'replace', function (url) {
      if (shouldBlock(url)) { log('location.replace', url); return; }
      return nativeReplace(url);
    });
  } catch (_) {}

  // 7) Navigation API：能拦住 location.assign/replace/href 赋值、表单导航等
  //    window.location 本身不可覆盖，这是最有效的通用导航拦截点。
  if (window.navigation && typeof window.navigation.addEventListener === 'function') {
    try {
      window.navigation.addEventListener('navigate', (event) => {
        const destination = event.destination && event.destination.url;
        if (shouldBlock(destination, { force: !hadGesture(NAV_GESTURE_GRACE_MS) })) {
          event.preventDefault();
          log('navigation API', destination);
        }
      });
    } catch (_) {}
  }

  // 8) location.href = url / window.location = url 的最后一道兜底：
  //    无用户手势时弹出“离开页面？”确认，由用户决定是否真的跳走。
  window.addEventListener('beforeunload', (event) => {
    if (!hadGesture(NAV_GESTURE_GRACE_MS)) {
      event.preventDefault();
      event.returnValue = '';
      log('navigation', location.href);
    }
  });
})();
