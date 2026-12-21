// R5-2（账本 U19）：「论坛链接用客户端打开」开着时，论坛的帖子页、板块页、论坛首页在原来这个标签里直接打开客户端。
//
// 这个脚本在 document_start 运行，比 boot.js 早：页面还没画出第一帧，就能换成下面那一屏，然后由后台把这个标签就地导航到客户端。
// 此前的做法是等页面加载完（boot.js，document_end）再停掉加载、另开一个标签——用户看到一个停在半截的页面，每点一个链接多一个标签。
//
// 开关关着（默认）时这里什么都不做，论坛网页照旧是经典重绘。两条边界：
//   - 从历史记录退回来的页面（浏览器的前进 / 后退）不再接管，否则「后退」会被弹回客户端，退不出去；
//   - 页面被浏览器从往返缓存里恢复时也不自动再跳，只留一个「重新打开」的入口。
(function () {
  'use strict';

  // 论坛链接 → 客户端路由。帖子：viewthread 的 tid，或「查看某楼」跳转链接（mod=redirect&goto=findpost）里的 ptid；
  // 板块：forumdisplay 的 fid；个人主页：home.php?mod=space 的 uid；论坛首页。
  // 批 4R-a（审查报告 §二十七 SL-02）：只接这四种，而且认 mod——此前只看有没有 tid / fid，
  // 回帖页（mod=post&action=reply&tid=…）被接成整帖、发帖页（action=newthread&fid=…）被接成板块，撰写意图丢了；
  // 末尾那条「凡是 forum.php 都算首页」把论坛导读（mod=guide）一类也接成了客户端首页。
  // 现在首页只认显式的两种形态（与 selectors.js 的 isForumList 同一个判法），其余 mod 交还网页
  function routeFor(loc) {
    const params = new URLSearchParams(loc.search);
    // B-08（2026-12-05）：客户端自己给出的「用网页版打开」链接带 sdgweb=1——那是用户明说要看网页版，这里放手，
    // 否则开关开着时点了它又被接回客户端的同一页
    if (params.get('sdgweb')) return null;
    const mod = params.get('mod');
    const num = (k) => { const v = params.get(k); return v && /^\d+$/.test(v) ? v : null; };
    const tid = num('tid'), fid = num('fid'), uid = num('uid');
    if (mod === 'viewthread' && tid) return 'thread/' + tid;
    if (mod === 'redirect' && params.get('goto') === 'findpost' && num('ptid')) return 'thread/' + num('ptid');
    if (mod === 'forumdisplay' && fid) return 'board/' + fid;
    if (/^\/home\.php$/.test(loc.pathname) && mod === 'space' && uid) return 'user/' + uid;
    if (/^\/forum\.php$/.test(loc.pathname) && !mod && (params.get('forumlist') === '1' || params.get('mobile'))) return 'focus';
    return null;
  }

  const route = routeFor(location);
  if (!route) return;
  let viaHistory = false;
  try {
    const nav = performance.getEntriesByType('navigation')[0];
    viaHistory = !!nav && nav.type === 'back_forward';
  } catch (e) { /* 读不到就当不是 */ }
  if (viaHistory) return;
  // 告诉 boot.js：这个页面可能由这里接管（它在 document_end 读开关时据此决定不启动旧重绘）
  window.__sdg2TakeoverWillRun = true;

  const SCREEN =
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>正在打开客户端…</title><style>' +
    'html,body{margin:0;min-height:100%}body{min-height:100vh;display:flex;align-items:center;justify-content:center;' +
    'background:#f6f5f4;color:#57534e;font:16px/1.6 system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}' +
    '.t{text-align:center}.h{font-size:17px;color:#1c1917}.n{font-size:13px;margin-top:6px;color:#78716c}.n a{color:#b91c1c;cursor:pointer}' +
    '@media (prefers-color-scheme: dark){body{background:#131417;color:#a8a29e}.h{color:#f5f5f4}.n{color:#8d8880}.n a{color:#ff6b7a}}' +
    '</style></head><body><div class="t"><div class="h" id="sdg2-takeover-title">正在打开客户端…</div>' +
    '<div class="n" id="sdg2-takeover-note">如果没有自动打开，请稍候。</div></div></body>';

  function showScreen() {
    try {
      document.documentElement.classList.add('sdg2-takeover');
      document.documentElement.innerHTML = SCREEN;
    } catch (e) { /* 换不了页面也无妨：后台照样会把标签导航走 */ }
  }

  function offerFallback(reason) {
    const note = document.getElementById('sdg2-takeover-note');
    const title = document.getElementById('sdg2-takeover-title');
    if (title) title.textContent = '没能自动打开客户端';
    if (!note) return;
    note.textContent = (reason ? reason + ' ' : '') + '可以';
    const a = document.createElement('a');
    a.id = 'sdg2-takeover-retry';
    a.textContent = '在新标签里打开';
    a.addEventListener('click', function () {
      chrome.runtime.sendMessage({ type: 'sdg2:openClient', hash: route, inPlace: false }, undefined, function () {
        if (chrome.runtime.lastError) void chrome.runtime.lastError.message;
      });
    });
    note.appendChild(a);
    note.appendChild(document.createTextNode('。'));
  }

  // 从往返缓存里恢复（用户按了后退 / 前进回到这一页）：不自动再跳，留一个手动入口
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    offerFallback('');
    const title = document.getElementById('sdg2-takeover-title');
    const retry = document.getElementById('sdg2-takeover-retry');
    if (title) title.textContent = '已回到论坛页面';
    if (retry) retry.textContent = '重新打开客户端';
  });

  try {
    chrome.storage.sync.get({ 'sdg2.client.enabled': false }, function (st) {
      if (!st || st['sdg2.client.enabled'] !== true) return;      // 开关关着：什么都不做
      showScreen();
      try { window.stop(); } catch (e) { /* 已经停了 */ }
      let answered = false;
      const timer = setTimeout(function () {
        if (!answered) offerFallback('等待超过 5 秒。');
      }, 5000);
      chrome.runtime.sendMessage({ type: 'sdg2:openClient', hash: route, inPlace: true }, undefined, function (r) {
        answered = true;
        clearTimeout(timer);
        const err = chrome.runtime && chrome.runtime.lastError ? String(chrome.runtime.lastError.message) : '';
        if (chrome.runtime && chrome.runtime.lastError) void chrome.runtime.lastError.message;
        if (!r || !r.ok || r.inPlace !== true) offerFallback(err || (r && r.err) || '');
      });
    });
  } catch (e) { /* 读不到开关就当关着，原页面照常 */ }
})();
