import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { useQueryClient } from '@tanstack/react-query';
import { applyTheme, setThemeMode, themeMode, watchSystemTheme, type ThemeMode } from '../../lib/theme';
import { applyFontScale, fontScale, FONT_MAX, FONT_MIN, FONT_STEP, setFontScale } from '../../lib/fontscale';
import { epochProbe, type EpochProbe } from '../../lib/epoch';
import { setTakeoverEnabled, takeoverEnabled } from '../../lib/switch';
import { useEndpoint } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { BoardPage, CommunityPage, dropFocusChannel, FocusPage, MyPage, UserProfilePage } from './pages';
import { MessagesPage } from './messages';
import { IconFocus, IconCommunity, IconMail, IconUser, IconSearch, IconGear } from './icons';
import { EditorPage } from './editor';
import { ThreadPage } from './thread';
import { SearchPage } from './search';
import { AccountSettingsPage } from './account';
import { BlacklistPage } from './blacklist';

const TABS = [
  { id: 'focus', label: '聚焦', icon: IconFocus },
  { id: 'community', label: '社区', icon: IconCommunity },
  { id: 'messages', label: '消息', icon: IconMail },
  { id: 'my', label: '我的', icon: IconUser },
] as const;

function currentRoute(): { name: string; param?: string; param2?: string } {
  const h = location.hash.replace(/^#\/?/, '');
  const board = h.match(/^board\/(\d+)/);
  if (board) return { name: 'board', param: board[1] };
  const thread = h.match(/^thread\/(\d+)(?:\/(\d+))?/);
  if (thread) return { name: 'thread', param: thread[1], param2: thread[2] };
  const user = h.match(/^user\/(\d+)(?:\/(fans|follows))?/); // F2-1：粉丝/关注列表子路由
  if (user) return { name: 'user', param: user[1], param2: user[2] };
  // C1-5：#/editor?tid=N=回复模式；批 4R-a（审查报告 §二十七 SC-05）：#/editor?fid=N=从板块页进来，板块就是进来的那一个
  const editor = h.match(/^editor(?:\?([^#]*))?/);
  if (editor) {
    const eq = new URLSearchParams(editor[1] ?? '');
    return { name: 'editor', param: eq.get('tid') ?? undefined, param2: eq.get('fid') ?? undefined };
  }
  if (h === 'settings') return { name: 'settings' };
  if (h === 'about') return { name: 'about' }; // B-2：关于页
  if (h === 'search') return { name: 'search' }; // G4：原生搜索
  if (h === 'account') return { name: 'account' }; // G5：账号设置
  if (h === 'blacklist') return { name: 'blacklist' }; // 批 6 ④：黑名单（从账号设置的「隐私」进）
  // B-02：#/messages/<uid>=直接开与这个人的会话（资料页「发消息」进来）；页签本身照旧是不带参数的那条
  const messages = h.match(/^messages\/(\d+)/);
  if (messages) return { name: 'messages', param: messages[1] };
  if (TABS.some((t) => t.id === h)) return { name: h };
  return { name: 'focus' };
}

// R6-02（alpha.24，上机黑盒 R6）：回到离开的那一页时滚动位置自己记、自己恢复。
// 原先靠浏览器自带的历史滚动恢复——实测不成立：恢复发生在换页之前，落在要离开的那个页面上、被它的高度
// 截短（聚焦页滚到 2700 → 进一个三层的短帖 → 后退：停在 1301，正是那个帖子页的最大滚动量；帖子页是一张
// 失败卡时每次都回到顶部），随后 React 才换上新页面。现在按地址把离开前的位置记在内存里，后退 / 前进
// 回到那个地址时滚回去；页面这时还不够高（内容陆续到）就等它长高再滚。
// 帖子页不归这里管：它有自己的一套（等内容到齐再恢复、带楼层进入时以楼层为准，见 thread.tsx）。
const RESTORE_BUDGET_MS = 5000;

function routeKey(): string {
  return location.hash || '#/focus';
}

// 三种情况收手：到了；用户自己动了（滚轮 / 触摸 / 按键）；超过预算（内容就是没那么高）。
// 返回收手函数，换页时调用。
function restoreScroll(target: number): () => void {
  let ro: ResizeObserver | null = null;
  let stopped = false;
  const deadline = performance.now() + RESTORE_BUDGET_MS;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    ro?.disconnect();
    window.removeEventListener('wheel', stop);
    window.removeEventListener('touchstart', stop);
    window.removeEventListener('keydown', stop);
  };
  const attempt = () => {
    if (stopped) return;
    window.scrollTo({ top: target, behavior: 'instant' as ScrollBehavior });
    if (Math.abs(window.scrollY - target) < 1 || performance.now() >= deadline) {
      stop();
      return;
    }
    if (!ro) {
      ro = new ResizeObserver(attempt);
      ro.observe(document.documentElement);
    }
  };
  window.addEventListener('wheel', stop, { passive: true });
  window.addEventListener('touchstart', stop, { passive: true });
  window.addEventListener('keydown', stop);
  attempt();
  return stop;
}

export default function App() {
  const [route, setRoute] = useState<{ name: string; param?: string; param2?: string }>(currentRoute);
  const [probe, setProbe] = useState<EpochProbe | null>(null);
  const [mode, setMode] = useState<ThemeMode>(themeMode);
  const [takeover, setTakeover] = useState<boolean | null>(null); // null=未读
  const [cacheMsg, setCacheMsg] = useState('');
  // 批 6 ③：阅读字号（百分比，100 ~ 140）。滑杆每动一格立刻生效、当场记下来（React 的 onChange 对 range 是拖动就发的）
  const [fontPct, setFontPct] = useState<number>(fontScale);
  // R6-05（alpha.24，上机黑盒 R6）：设置页「诊断信息」的展开态记在本标签的会话存储里。
  // 「‹ 设置」是进一个新设置页的链接（不是后退），页面重挂后 <details> 原来回到折叠。
  const [diagOpen, setDiagOpen] = useState(() => {
    try { return sessionStorage.getItem('sdg2.settings.diagOpen') === '1'; } catch { return false; }
  });
  // R3-2 未读徽标：登录态通知摘要（计数含私信+系统+好友申请）
  const { session: navSession } = useSession();
  const navAuthed = navSession !== 'loading' && navSession.auth !== null;
  // S3/F13：60s 自动轮询移除（read-may-mutate 端点后台自动打=未经用户动作的潜在副作用——
  // 三轮复审互证）。保留窗口聚焦刷新+手动（进消息页/显式操作），浏览器关闭不承诺送达口径不变。
  const notifyQ = useEndpoint('userNotifyIndex', {}, { enabled: navAuthed });
  const nd = (notifyQ.data as any)?.data ?? {};
  const msgUnread = (Number(nd.has_letter) || 0) + (Number(nd.system_notify_count) || 0)
    + (Number(nd.friend_apply_count) || 0);
  // F3-1 1001 重登引导：登录态查询被 1001 拒（token 失效）→ 全局横幅。
  // 不自动清 session；用户点「前往登录」或手动关闭消除。
  const [authExpired, setAuthExpired] = useState(false);
  const qc = useQueryClient();
  // R0-1：本次换页是「点击进入新页面」还是「历史前进/后退」（hashchange 时判定，见下）
  const navKind = useRef<'push' | 'pop'>('push');
  // R6-02：每一页离开前的滚动位置（按地址记，只在内存里）；curKey 是现在显示着的那一页的地址
  const scrollMemo = useRef(new Map<string, number>());
  const curKey = useRef(routeKey());
  const cancelRestore = useRef<(() => void) | null>(null);
  // 新页面的 DOM 提交之后、绘制之前回顶。只在地址变化时回顶不够：新内容到达时浏览器的
  // 滚动锚定会把视口重新钉回原处（实测 405 → 1100）。首次挂载不算换页，不干扰刷新后的位置恢复。
  const firstRoute = useRef(true);
  useLayoutEffect(() => {
    curKey.current = routeKey();
    cancelRestore.current?.();
    cancelRestore.current = null;
    if (firstRoute.current) { firstRoute.current = false; return; }
    if (navKind.current === 'push') { window.scrollTo(0, 0); return; }
    if (route.name === 'thread') return;
    const target = scrollMemo.current.get(curKey.current);
    if (target === undefined || target < 1) return; // 没记过（刷新之后）：留给浏览器自己的恢复
    cancelRestore.current = restoreScroll(target);
  }, [route]);

  useEffect(() => { takeoverEnabled().then(setTakeover).catch(() => setTakeover(false)); }, []);

  useEffect(() => {
    applyTheme();
    watchSystemTheme();
    // 批 6 ③：阅读字号记在本机，每次打开都按记下的值放大
    applyFontScale();
    // R0-1（账本 U06）：点击链接触发的换页=进入新页面，从顶部开始。
    // 前进 / 后退回到离开的那一页时滚回离开前的位置（R6-02，见文件头的 restoreScroll）。
    // 区分两种换页不能靠 popstate：实测点击 hash 链接同样会触发它。改用给历史条目打标记：
    // 点击链接产生的新条目没有标记，前进/后退到达的条目之前已被标记过。
    let seq = 0;
    const tagEntry = () => {
      const st = history.state as { sdgId?: number } | null;
      if (st && typeof st.sdgId === 'number') return false;
      seq += 1;
      try { history.replaceState({ ...(st ?? {}), sdgId: seq }, ''); } catch { /* 非常规环境忽略 */ }
      return true;
    };
    tagEntry(); // 起始条目（标记随历史保留，刷新后后退到它仍能识别）
    const onHash = () => {
      // 离开之前记下这一页滚到哪了（此刻页面上还是原来那一页）
      scrollMemo.current.set(curKey.current, window.scrollY);
      navKind.current = tagEntry() ? 'push' : 'pop';
      const nextRoute = currentRoute();
      // 点链接进入聚焦页（不是后退 / 前进回来）是新的一次：频道回到缺省（见 pages.tsx 的 savedFocus；批 4 起是「一级页签 + 分类」）
      if (navKind.current === 'push' && nextRoute.name === 'focus') dropFocusChannel();
      setRoute(nextRoute);
      // 到登录页即消横幅（登录动作本身会走 SessionProvider 刷新）
      if (currentRoute().name === 'my') setAuthExpired(false);
    };
    const onExpired = () => setAuthExpired(true);
    window.addEventListener('hashchange', onHash);
    window.addEventListener('sdg2:auth-expired', onExpired);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('sdg2:auth-expired', onExpired);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    // 诊断探针只读（epochStart 已移入 SessionProvider ready 守卫——C3-4）
    epochProbe()
      .then((p) => { if (alive) setProbe(p); })
      .catch(() => {});
    return () => { alive = false; };
  }, [route]);

  const tab = TABS.find((t) => t.id === route.name) ?? TABS[0];
  const isTab = TABS.some((t) => t.id === route.name);

  // C1-6 清除本机缓存：查询缓存（内存）+ localStorage sdg2.* 残留键。
  // 草稿（sdg2.draft.*，用户内容）与主题（sdg2.theme，偏好）明确保留——
  // 计划原字面「清 sdg2.*」会连用户草稿一起删，收窄（auth/epoch=登出语义不动）。
  // R7-19（alpha.24）：阅读历史（sdg2.history）和最近板块（sdg2.recentBoards.*）也保留——它们是记录，不是缓存；
  // 安卓端的同一功能就不动它们。此前「清除本机缓存」把读过的帖子记录一并删了，提示里还没说。
  // 批 4R-c（R7-20）：阅读历史按身份分了键（sdg2.history.<身份>），整族都留
  const KEEP_LOCAL = (k: string): boolean => k.startsWith('sdg2.draft.') || k === 'sdg2.theme'
    || k.startsWith('sdg2.history') || k.startsWith('sdg2.recentBoards.');
  function clearCache() {
    qc.clear();
    let n = 0;
    try {
      const kill: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && k.startsWith('sdg2.') && !KEEP_LOCAL(k)) {
          kill.push(k);
        }
      }
      kill.forEach((k) => localStorage.removeItem(k));
      n = kill.length;
    } catch { /* 存储不可用时仅清内存缓存 */ }
    setCacheMsg(`已清除查询缓存${n > 0 ? `与 ${n} 项残留键` : ''}（草稿、主题、阅读历史与最近板块保留）`);
  }

  // B-1（E31-06）横幅独立层：fixed 顶栏 + 实测高度变量——侧导航用同一变量
  // 收缩自身高度（100vh - banner），「设置」入口不再依赖滚动露出。
  const bannerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = bannerRef.current;
    if (!el) return;
    const apply = () => {
      try {
        document.documentElement.style.setProperty('--sdg-banner-h', `${el.offsetHeight}px`);
      } catch { /* 非页面环境 */ }
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => {
      ro.disconnect();
      try { document.documentElement.style.setProperty('--sdg-banner-h', '0px'); } catch { /* 同上 */ }
    };
  }, [authExpired]);

  return (
    <>
      <div ref={bannerRef} data-test="banner-stack" className="banner-stack">
        {/* 催人开启「站点接管」的那条横幅不再显示（账本 U26，决策 D1）：它说的是实现细节，用户看不懂也用不上。
            开关本身在设置页；改名与行为调整见 R5-2 */}
        {authExpired && (
          <div data-test="relogin-banner" style={{
            background: 'var(--accent-soft)', color: 'var(--text)', fontSize: 12.5,
            padding: '7px 16px', borderBottom: '1px solid var(--border)',
            display: 'flex', alignItems: 'center', gap: 12,
          }}>
            <span style={{ flex: 1 }}>
              登录已过期：服务端拒绝了会话凭证（code 1001），重新登录后继续使用账号功能。
            </span>
            <a className="btn btn-primary" data-test="relogin-go" href="#/my" style={{ padding: '2px 10px' }}>
              前往登录
            </a>
            <button className="btn" data-test="relogin-dismiss" style={{ padding: '2px 10px' }}
              onClick={() => setAuthExpired(false)}>关闭</button>
          </div>
        )}
      </div>
      <div className="shell">
      <nav className="navcol" aria-label="主导航">
        <div className="navbrand">SDGun<span className="navbrand-sub">客户端</span></div>
        {TABS.map((t) => {
          const Icon = t.icon;
          const unread = t.id === 'messages' ? msgUnread : 0;
          return (
            <a key={t.id} href={`#/${t.id}`} data-tab={t.id} title={t.label}
              className="navlink"
              aria-current={(route.name === t.id
                || (t.id === 'community' && ['board', 'thread', 'editor'].includes(route.name)))
                ? 'page' : undefined}>
              <Icon />
              <span>{t.label}</span>
              {unread > 0 && <i className="navbadge" data-test="nav-unread"
                aria-label={`${unread} 条未读`}>{unread > 99 ? '99+' : unread}</i>}
            </a>
          );
        })}
        <a className="navlink navtools" data-test="search-entry" href="#/search"
          aria-current={route.name === 'search' ? 'page' : undefined}>
          <IconSearch /><span>搜索</span>
        </a>
        <div className="navfoot">
          <a className="navlink" data-test="settings-link" href="#/settings" title="设置"
            aria-current={route.name === 'settings' ? 'page' : undefined}>
            <IconGear /><span>设置</span>
          </a>
        </div>
      </nav>
      <main className="main">
        {route.name === 'board'
          ? <BoardPage key={route.param} fid={route.param!} />
          : route.name === 'thread'
          ? <ThreadPage key={route.param} tid={route.param!} pid={route.param2} />
          : route.name === 'user'
          ? <UserProfilePage key={route.param} uid={route.param!}
              tab={route.param2 as 'fans' | 'follows' | undefined} />
          : route.name === 'editor'
          ? <EditorPage key={route.param ?? 'compose'} tid={route.param} fid={route.param2} />
          : route.name === 'about'
          ? <AboutPage />
          : route.name === 'search'
          ? <SearchPage />
          : route.name === 'account'
          ? <AccountSettingsPage />
          : route.name === 'blacklist'
          ? <BlacklistPage />
          : route.name === 'settings'
          ? (
            <div data-test="settings-page">
              <div className="page-header">
                <h1 className="page-title" data-test="page-title">设置</h1>
              </div>
              <div className="setrow">
                <label htmlFor="theme-select" className="setrow-label">外观主题</label>
                <select id="theme-select" className="setrow-select" data-test="theme" value={mode}
                  onChange={(e) => { const v = e.target.value as ThemeMode; setMode(v); setThemeMode(v); }}>
                  <option value="auto">跟随系统</option>
                  <option value="light">浅色</option>
                  <option value="dark">深色</option>
                </select>
              </div>
              {/* 批 6 ③（审查报告 §四十）：阅读字号——帖子页与列表卡片的文字按比例放大，导航与按钮不动；记在本机 */}
              <div className="setrow setrow-wrap" data-test="fontscale-row">
                <label htmlFor="fontscale" className="setrow-label">阅读字号</label>
                <span className="setrow-value" data-test="fontscale-value">{fontPct}%</span>
                <input id="fontscale" className="setrow-range" data-test="fontscale" type="range"
                  min={FONT_MIN} max={FONT_MAX} step={FONT_STEP} value={fontPct}
                  aria-label="阅读字号"
                  onChange={(e) => setFontPct(setFontScale(Number(e.target.value)))} />
                <button className="btn" data-test="fontscale-reset" disabled={fontPct === FONT_MIN}
                  onClick={() => setFontPct(setFontScale(FONT_MIN))}>恢复默认</button>
              </div>
              <p className="page-sub fontscale-sample" data-reading data-test="fontscale-sample" style={{ margin: '6px 2px 16px' }}>
                样本：帖子里的正文与标题、列表里的卡片标题按上面的比例放大，行高跟着变；导航、按钮、输入框不变。
              </p>
              <div className="setrow">
                <label id="takeover-label" className="setrow-label">论坛链接用客户端打开</label>
                <button id="takeover-check" className="toggle" data-test="takeover"
                  role="switch" aria-checked={takeover === true} aria-labelledby="takeover-label"
                  disabled={takeover === null}
                  onClick={() => { const v = !(takeover === true); setTakeover(v); setTakeoverEnabled(v); }}>
                  <span className="toggle-knob" />
                </button>
              </div>
              {/* R5-2（账本 U19）：说明写成用户看得懂的动作，并交代发生在哪、默认是什么 */}
              <p className="page-sub" data-test="takeover-desc" style={{ lineHeight: 1.6, margin: '6px 2px 16px' }}>
                在论坛网页上点开帖子和板块时，直接用本客户端打开——就在当前标签里，不多开标签。默认关闭；关着时论坛网页照常显示。
              </p>
              <div className="setrow">
                <label className="setrow-label">清除本机缓存</label>
                <button className="btn" data-test="clear-cache" onClick={clearCache}>清除</button>
              </div>
              {cacheMsg && (
                <p data-test="clear-cache-msg" className="page-sub" style={{ margin: '8px 2px' }}>{cacheMsg}</p>
              )}
              <div className="section-title" style={{ color: 'var(--text3)' }}>关于</div>
              <div className="setrow" style={{ alignItems: 'center' }}>
                <span className="setrow-label">版本、数据源与声明</span>
                <a className="btn" data-test="about-entry" href="#/about">查看</a>
              </div>
              <details className="page-sub" data-test="diag-details" open={diagOpen}
                onToggle={(e) => {
                  const v = (e.target as HTMLDetailsElement).open;
                  setDiagOpen(v);
                  try { sessionStorage.setItem('sdg2.settings.diagOpen', v ? '1' : '0'); } catch { /* 存储不可用时只在内存里记 */ }
                }}>
                <summary style={{ cursor: 'pointer' }}>诊断信息</summary>
                <div style={{ marginTop: 8 }}>
                  epoch：{probe ? (probe.epoch ?? '无') : '…'}<br />
                  auth 规则：{probe ? probe.rulesCount : '…'}
                </div>
              </details>
            </div>
          )
          : (
            <>
              {/* 批 V1-a（审查报告 §二十八.4 第 1 条）：聚焦页的 H1 不再重复页签名——导航、H1、第一个频道页签原来都写「聚焦」，
                  H1 改写「首页」。窄屏下侧栏的搜索入口是收起的：聚焦页与社区页的页头右侧给一个搜索图标
                  （此前窄屏只有信息流下面「快捷入口」里的那一个，要滚到底才看得到）；宽屏侧栏里本来就有，这里不重复画 */}
              <div className={'page-header' + (route.name === 'focus' || route.name === 'community' ? ' page-header-main' : '')}>
                <h1 className="page-title" data-test="page-title">{route.name === 'focus' ? '首页' : tab.label}</h1>
                {(route.name === 'focus' || route.name === 'community') && (
                  <a className="page-search" data-test="page-search-entry" href="#/search" aria-label="搜索板块、圈子或用户"
                    title="搜索"><IconSearch /></a>
                )}
              </div>
              {route.name === 'focus' && <FocusPage />}
              {route.name === 'community' && <CommunityPage />}
              {route.name === 'messages' && <MessagesPage peerUid={route.param} />}
              {route.name === 'my' && <MyPage />}
            </>
          )}
      </main>
      </div>
    </>
  );
}

// B-2 关于页（E31-06）：版本（manifest 事实源）、数据源与存储披露、声明入口。
// 文案口径=README「唯一官方分发渠道」+AI 披露既有表述，不新增承诺。
// 批 V1-a（审查报告 §二十八.4 第 8 条）：拆成「版本与获取 / 数据去向 / 账户与责任」三组（原先压在一长段里）；
// epoch 只在设置页的「诊断信息」里显示，这一页不再出现内部词
function AboutPage() {
  let ver = '';
  let verName = '';
  try {
    const m = browser.runtime.getManifest();
    ver = String(m.version ?? '');
    verName = String((m as { version_name?: string }).version_name ?? '');
  } catch { /* 非 extension 环境 */ }
  return (
    <div data-test="about-page">
      <div className="page-header">
        <p className="crumb"><a href="#/settings">‹ 设置</a></p>
        <h1 className="page-title" data-test="page-title">关于</h1>
      </div>
      <section className="about-group" data-test="about-group-version">
        <h2 className="section-title">版本与获取</h2>
        <div className="card">
          <div className="card-title">SDGun 客户端（浏览器版）</div>
          <div className="card-meta" data-test="about-version">
            版本 {verName || ver || '未知'}{verName && ver !== verName ? `（版本号 ${ver}）` : ''}
            {' '}· 预发布通道（alpha）
          </div>
          <p className="page-sub" style={{ lineHeight: 1.7 }}>
            GitHub 仓库是本扩展的唯一官方分发渠道；其他任何来源出现的同名扩展均非官方版本。
          </p>
          <div className="chiprow" style={{ marginTop: 10, marginBottom: 0 }}>
            <a className="chip" data-test="about-repo" target="_blank" rel="noreferrer"
              href="https://github.com/deserthouse/sdgun-extension">GitHub 仓库 ↗</a>
            <a className="chip" data-test="about-releases" target="_blank" rel="noreferrer"
              href="https://github.com/deserthouse/sdgun-extension/releases">版本发布 ↗</a>
            <a className="chip" data-test="about-privacy" target="_blank" rel="noreferrer"
              href="https://github.com/deserthouse/sdgun-extension#readme">说明文档 ↗</a>
          </div>
        </div>
      </section>
      <section className="about-group" data-test="about-group-data">
        <h2 className="section-title">数据去向</h2>
        <div className="card">
          <p className="page-sub" style={{ lineHeight: 1.7 }}>
            本扩展是 SDGun 论坛（bbs.sdgun.com.cn）的第三方非官方客户端：阅读走触屏版网页，
            资讯/帖子数据走官方 App 同源接口（app.sdgun.com.cn / mag1.sdgun.net / picapp.sdgun.net）。
            {/* 上传链换成七牛之后补的一句（2026-12-08，读关于页证据截图时发现这里只列了读取的来源）；措辞同 README */}
            发帖或回复时上传的图片直接传到站方使用的七牛云存储（区域查询与上传域名为 qbox.me / qiniup.com），再由站方记录。
          </p>
          <p className="page-sub" style={{ lineHeight: 1.7 }}>
            偏好与缓存只保存在本浏览器里，无开发者遥测；登录凭证只在本次会话中保存，浏览器关闭即登出。
          </p>
        </div>
      </section>
      <section className="about-group" data-test="about-group-account">
        <h2 className="section-title">账户与责任</h2>
        <div className="card">
          <p className="page-sub" style={{ lineHeight: 1.7 }}>
            本项目与 SDGun 论坛无隶属关系；使用本扩展产生的一切操作（含登录后的发帖、
            点赞、关注等真实写入）由使用者本人账号与责任承担。代码全部由 AI 编写（人类提出需求与验收），
            源码在 GitHub 公开可审计。
          </p>
        </div>
      </section>
    </div>
  );
}
