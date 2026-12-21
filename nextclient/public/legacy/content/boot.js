// v1.1.0 theming layer: page-type tagging, dark-mode class management,
// image lightbox. Everything is fail-open: any missing element = feature
// silently skipped; the original page keeps working untouched.

(function () {
  'use strict';
  // E1-3/B2 接管开关：storage.sync 中 sdg2.client.enabled=true 时新客户端接管，
  // 旧重绘整体 early return（零 DOM 零请求零规则）。开关关/缺=经典重绘现状。
  // R5-2（账本 U19）：接管本身由 takeover.js 在 document_start 完成（就地打开客户端，不再另开标签）。
  // 这里只决定旧重绘要不要启动：开关开着、且 takeover.js 说它会接管这个页面（帖子页 / 板块页 / 论坛首页，
  // 不是从历史记录退回来的）时不启动；其余情况——开关关着、开关开着但不是这几种页面、后退回来的页面——照旧。
  try {
    chrome.storage.sync.get({ 'sdg2.client.enabled': false }, (st) => {
      if (st && st['sdg2.client.enabled'] === true && window.__sdg2TakeoverWillRun === true) return;
      startLegacy();
    });
  } catch (e) { startLegacy(); }

  function startLegacy() {
  const SDG = window.SDG;
  if (!SDG) return; // selectors.js missing -> do nothing

  // 页面角标/诊断用的真实版本号（此前只引用 window.SDG_VER 但从未赋值，角标恒为空）
  try { window.SDG_VER = chrome.runtime.getManifest().version; } catch (e) { /* ignore */ }

  // R5-3（账本 U41）：经典阅读页里的作者链接原本指向官方资料页，在那里找不到 TA 的别的帖子。
  // 随包的经典重绘把它改成在新客户端里打开 TA 的资料页——经后台新开一个标签
  // （内容脚本不能直接导航到扩展页面；「查看某楼」一类的链接不受影响）。拦不到时让链接照常打开。
  try {
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];   // 影子 DOM 里的链接也在路径上
      for (const n of path) {
        const href = n && n.tagName === 'A' ? (n.getAttribute('href') || '') : '';
        if (!/mod=space\b/.test(href)) continue;
        const uid = (href.match(/[?&]uid=(\d+)/) || [])[1];
        if (!uid || uid === '0') return;            // 未登录时的「个人中心」链接（uid=0）不拦
        e.preventDefault();
        chrome.runtime.sendMessage({ type: 'sdg2:openClient', hash: 'user/' + uid }, undefined, function () {
          if (chrome.runtime.lastError) void chrome.runtime.lastError.message;
        });
        return;
      }
    }, true);
  } catch (err) { /* 拦不到就让链接照常打开官方资料页 */ }

  // ---- preferences (synced via chrome.storage; fail-open defaults) ----
  // enrich（图文增强，v1.17.0）：列表补图/摘要 + 首页热帖流——后台拉取游客页（预算/缓存见 enrich.js/forumlist.js）
  const PREF_KEYS = ['theme', 'skin', 'lightbox', 'redraw', 'enrich'];
  let prefs = { theme: 'auto', skin: true, lightbox: true, redraw: true, enrich: true };
  try {
    chrome.storage.sync.get(prefs, (stored) => {
      prefs = Object.assign(prefs, stored || {});
      applyTheme();
      applyRedraw();
    });
    chrome.storage.onChanged.addListener((changes, areaName) => {
      // 只响应 sync 区的偏好键（2026-10-08 首页闪烁事故根因：不过滤 area → 40Hz 死循环）。
      if (areaName !== 'sync') return;
      let hit = false;
      let themeOnly = true; // E-07：仅主题变化 → 原地换肤，不重挂载/不重发请求
      for (const k of Object.keys(changes)) {
        if (PREF_KEYS.indexOf(k) >= 0) {
          if (k !== 'theme') themeOnly = false;
          prefs[k] = changes[k].newValue;
          hit = true;
        }
      }
      if (!hit) return;
      applyTheme();
      if (themeOnly && document.querySelector('.sdg-host')) {
        updateThemeOnHosts();
        return;
      }
      applyRedraw();
    });
  } catch (e) {
    applyTheme(); // storage unavailable -> defaults
    applyRedraw();
  }

  function systemDark() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function applyTheme() {
    const root = document.documentElement;
    root.classList.toggle('sdg-theme-dark',
      prefs.skin && (prefs.theme === 'dark' || (prefs.theme === 'auto' && systemDark())));
    root.classList.toggle('sdg-skin-off', !prefs.skin);
    // page-type tag for CSS hooks
    root.classList.toggle('sdg-page-forumlist', SDG.page.isForumList());
    root.classList.toggle('sdg-page-forumdisplay', SDG.page.isForumDisplay());
    root.classList.toggle('sdg-page-viewthread', SDG.page.isViewThread());
    // L3 登录/搜索页（member.php / search.php）：PC 排版注入钩子（theme.css 按此标签限宽居中）
    root.classList.toggle('sdg-page-login', /\/member\.php$/.test(location.pathname));
    root.classList.toggle('sdg-page-search', /\/search\.php$/.test(location.pathname));
    // 用户空间页（home.php?mod=space，D-1 2026-10-09）：bygsjw rem 方案在 PC 视口根字号爆版，
    // theme.css 按此标签套手机壳框架（根字号钳制 112px + body 420px 居中）
    root.classList.toggle('sdg-page-space',
      /\/home\.php$/.test(location.pathname) && /(?:^|[?&])mod=space(?:&|$)/.test(location.search));
  }

  // E-07（v1.18.4）：主题原地更新——所有现存 shadow host 换 dark 类/侧栏静态样式，
  // 不重挂载、不重发请求、不丢滚动位置。手动 light/dark 不响应系统覆盖（保留原语义）。
  function updateThemeOnHosts() {
    const dark = prefs.skin && (prefs.theme === 'dark' || (prefs.theme === 'auto' && systemDark()));
    for (const id of ['sdg-redraw-host', 'sdg-redraw-list', 'sdg-sidebar', 'sdg-rail']) {
      const host = document.getElementById(id);
      if (host) host.classList.toggle('dark', dark);
    }
    // E-14（v1.18.5）：侧栏已令牌化（:host(.dark)），与其它 host 统一 class toggle，无重建例外。
    // 主题钮文案原地刷新（此前由重建顺带完成）。
    try {
      const sb = document.getElementById('sdg-sidebar');
      const btn = sb && sb.shadowRoot.querySelector('button.theme');
      if (btn) {
        const label = { light: '浅色', dark: '深色', auto: '跟随系统' }[prefs.theme] || '跟随系统';
        btn.textContent = '';
        const ns = 'http://www.w3.org/2000/svg';
        const sv = document.createElementNS(ns, 'svg');
        sv.setAttribute('viewBox', '0 0 24 24');
        sv.setAttribute('fill', 'none');
        sv.setAttribute('stroke', 'currentColor');
        sv.setAttribute('stroke-width', '2');
        sv.setAttribute('stroke-linecap', 'round');
        sv.setAttribute('stroke-linejoin', 'round');
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', 'M21 12.8A9 9 0 1111.2 3 7 7 0 0021 12.8z');
        sv.appendChild(path);
        btn.appendChild(sv);
        btn.appendChild(document.createTextNode(label));
      }
    } catch (e) { /* 文案刷新失败不影响主题本身 */ }
  }

  // ---- page-type tag immediately (CSS applies before prefs arrive) ----
  applyTheme();

  // follow system switches while on auto（顶层注册一次，避免叠加）
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (prefs.theme === 'auto') { applyTheme(); updateThemeOnHosts(); } // E-07：原地换肤
    });
  }

  // ---- thread/list-page redraw (Shadow DOM card view; fail-open + 诊断角标) ----
  function showBadge(msg) {
    try {
      let b = document.getElementById('sdg-diag-badge');
      if (!b) {
        b = document.createElement('div');
        b.id = 'sdg-diag-badge';
        b.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483646;background:rgba(176,31,40,.92);color:#fff;font:11px/1.4 system-ui,sans-serif;padding:4px 8px;border-radius:6px;pointer-events:none;';
        (document.body || document.documentElement).appendChild(b);
      }
      b.textContent = msg;
    } catch (e) { /* ignore */ }
  }
  function showShellOverlay(ver) {
    try {
      if (document.getElementById('sdg-shell-overlay')) return;
      const ov = document.createElement('div');
      ov.id = 'sdg-shell-overlay';
      ov.style.cssText = 'position:fixed;inset:0;z-index:2147483600;display:flex;align-items:center;justify-content:center;'
        + 'background:rgba(245,245,244,.96);font-family:system-ui,"Segoe UI","Microsoft YaHei",sans-serif;';
      if (document.documentElement.classList.contains('sdg-theme-dark')) {
        ov.style.background = 'rgba(17,18,20,.97)';
      }
      const card = document.createElement('div');
      card.style.cssText = 'max-width:420px;margin:0 24px;padding:28px 30px;border:1px solid rgba(0,0,0,.1);'
        + 'border-radius:14px;background:#fff;text-align:center;color:#292524;';
      if (document.documentElement.classList.contains('sdg-theme-dark')) {
        card.style.background = '#1a1b1e';
        card.style.borderColor = '#2c2d31';
        card.style.color = '#d6d3d1';
      }
      const h = document.createElement('div');
      h.style.cssText = 'font-weight:700;font-size:17px;margin-bottom:10px;';
      h.textContent = '服务器响应不完整';
      const t = document.createElement('div');
      t.style.cssText = 'font-size:13.5px;line-height:1.7;opacity:.75;margin-bottom:18px;';
      t.textContent = '论坛服务器偶尔不稳定，稍后重试通常可恢复。' + (ver ? '（' + ver + '）' : '');
      const b = document.createElement('button');
      b.style.cssText = 'border:0;border-radius:9px;background:#b01f28;color:#fff;'
        + 'padding:9px 34px;font-size:14px;cursor:pointer;';
      b.textContent = '重试';
      b.addEventListener('click', () => { try { sessionStorage.removeItem('sdg-retry:' + location.href); } catch (e) {} location.reload(); });
      card.appendChild(h); card.appendChild(t); card.appendChild(b);
      ov.appendChild(card);
      document.body.appendChild(ov);
    } catch (e) { /* ignore */ }
  }

  function clearBadge() {
    const b = document.getElementById('sdg-diag-badge');
    if (b) b.remove();
  }

  let lateObserver = null;
  function watchLateContent(cb) {
    if (lateObserver) return; // 单例：同页只观察一次
    try {
      lateObserver = new MutationObserver((muts) => {
        for (const m of muts) {
          for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            const hit = n.matches && (n.matches('ul.byg_threadlist_ul, .postlist, .sub_forum, div.bm, div[id^="pid"]')
              || n.querySelector && n.querySelector('ul.byg_threadlist_ul, .postlist, .sub_forum, div.bm, div[id^="pid"]'));
            if (hit) {
              lateObserver.disconnect();
              lateObserver = null;
              cb();
              return;
            }
          }
        }
      });
      lateObserver.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => {
        if (lateObserver) { lateObserver.disconnect(); lateObserver = null; }
      }, 10000);
    } catch (e) { /* observer 不可用则放弃 */ }
  }

  function applyRedraw() {
    if (!window.SDGRedraw) { showBadge('SDGun ' + (window.SDG_VER || '') + ' redraw.js 未加载'); return; }
    if (!prefs.skin || prefs.redraw === false) { window.SDGRedraw.unmount(); clearBadge(); return; }
    const opts = {
      dark: prefs.theme === 'dark' || (prefs.theme === 'auto' && systemDark()),
      enrich: prefs.enrich !== false,
    };
    const ver = 'v' + (window.SDG_VER || '');
    let ok = false, how = '';
    // 幂等：重挂载前先卸载（主题切换经 onChanged 会重跑本函数，否则 host 叠层）
    try { window.SDGRedraw.unmount(); } catch (e) { /* ignore */ }
    try {
      if (SDG.page.isViewThread()) { ok = window.SDGRedraw.mount(SDG, opts); how = 'viewthread'; }
      else if (SDG.page.isForumDisplay()) { ok = window.SDGRedraw.mountForumDisplay(SDG, opts); how = 'forumdisplay'; }
      else if (SDG.page.isForumList()) { ok = window.SDGRedraw.mountForumList(SDG, opts); how = 'forumlist'; }
    } catch (e) { ok = false; how = 'EXC ' + String(e).slice(0, 160); console.log('[sdg-boot] EXC', (e && e.stack) || e); }
    if (ok) {
      clearBadge();
      const ov = document.getElementById('sdg-shell-overlay');
      if (ov) ov.remove();
      // Batch2：左栏论坛树导航（树取会话缓存；主题切换经重挂载刷新配色/按钮文案）
      try {
        if (window.SDGRedraw.mountSidebar) {
          window.SDGRedraw.mountSidebar({ dark: opts.dark, theme: prefs.theme });
        }
      } catch (e) { /* 侧栏失败不影响主内容 */ }
      // 视觉审计修复：顶栏让位（E-12：mountRail 之后统一重算——此前先读 rt-on 再挂右栏，
      // 首次挂载永远拿不到最终状态；异步公告 rail 完成/卸载后也调用 syncLayout）
      try {
        const applyShift = () => {
          const sbOn = document.documentElement.classList.contains('sdg-sb-on');
          const rtOn = document.documentElement.classList.contains('sdg-rt-on');
          for (const id of ['sdg-redraw-list', 'sdg-redraw-host']) {
            const h = document.getElementById(id);
            if (!h) continue;
            h.classList.toggle('sb-shift', sbOn);
            h.classList.toggle('rt-shift', rtOn);
            // SL-03（批 4R-a，审查报告 §二十七）：挂点在模板容器 #wp 里时记下——左右留白已经由 theme.css
            // 在 #wp 上扣过一次（html.sdg-sb-on #wp { margin-left: 212px }），主体列不再扣第二次
            h.classList.toggle('in-wp', !!(h.parentElement && h.parentElement.closest('#wp')));
          }
        };
        applyShift();
        window.SDGRedraw.syncLayout = applyShift;
      } catch (e) { /* ignore */ }
      // 右栏：帖子页=楼主卡+速览；列表页=公告卡（river 缓存）——v1.15 消灭右侧空白
      try {
        if (window.SDGRedraw.mountRail) {
          if (window.SDGRedraw.mountRail({ dark: opts.dark })) {
            if (window.SDGRedraw.syncLayout) window.SDGRedraw.syncLayout(); // rt-on 此时才真正置位
          }
        }
      } catch (e) { /* 右栏失败不影响主内容 */ }
      // 内容页成功渲染 → 清丢参恢复预算，下一次被服务器踢回时有全额恢复机会
      try {
        Object.keys(sessionStorage).filter((k) => k.indexOf('sdg_rs:') === 0)
          .forEach((k) => sessionStorage.removeItem(k));
      } catch (e) { /* ignore */ }
    }
    else if (how) {
      // 服务器抽风：bygsjw 页面常被截断成骨架/空壳（脚手架在、内容缺——两类形态，v1.7 统一判定）。
      // 自动重载一次重试（sessionStorage 护栏防死循环），仍失败则试论坛树缓存，再失败停回退态。
      const looksEmpty = (window.SDGRedrawBase && window.SDGRedrawBase.util.looksEmpty
        && /mobile=\d/.test(location.search)) ? window.SDGRedrawBase.util.looksEmpty(how) : false;
      const key = 'sdg-retry:' + location.href;
      if (looksEmpty && !sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '1');
        showBadge(ver + ' 服务器响应不完整，自动重试…');
        setTimeout(() => location.reload(), 2500);
        return;
      }
      // P0-2 论坛树缓存：壳态重试耗尽后，用会话内缓存树渲染（标注缓存），不再白屏
      // R3-03（alpha.24）：经 forumlist.js 的 forumListFromCache 读 SDGCache 的 tree 组（与写侧同一个入口）。
      // 以前这里读的是迁移前的旧键 sdg_tree_cache，A1 之后没有人再写它，回退从未进入过。
      if (how === 'forumlist' && window.SDGRedraw.forumListFromCache(SDG, opts)) {
        clearBadge();
        return;
      }
      // 壳态终局覆盖层（同 Android 错误层哲学）：重试与缓存都未救回时，
      // 居中给出人话提示+重试钮，替代裸壳页。挂载成功路径会移除。
      if (looksEmpty) showShellOverlay(ver);
      // P1-3：两段式响应（壳+AJAX）——内容后到，观察容器出现后重挂载一次
      watchLateContent(() => {
        showBadge(ver + ' 内容延迟到达，重新挂载…');
        applyRedraw();
      });
      showBadge(ver + ' 重绘未命中 [' + how + '] 已回退原版');
    }
    else { clearBadge(); }
  }

  // ---- image lightbox (delegated; works for content added later too) ----
  // E-01：与重绘层共用单例灯箱（openLightbox 带白名单类/键盘/焦点/滚动锁）
  function initLightbox() {
    if (!prefs.lightbox || !prefs.skin) return;
    document.addEventListener('click', (ev) => {
      const img = ev.target.closest && ev.target.closest(SDG.common.contentImages);
      if (!img) return;
      if (document.getElementById('sdg-redraw-host') || document.getElementById('sdg-redraw-list')) {
        return; // 重绘页由 wireLightbox（shadow 内 capture）接管，避免双重开启
      }
      ev.preventDefault();
      ev.stopPropagation();
      if (window.SDGRedrawBase && window.SDGRedrawBase.openLightbox) {
        window.SDGRedrawBase.openLightbox(img.src, img.alt);
      }
    }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLightbox);
  } else {
    initLightbox();
  }
  }
})();
