// E1-5 游客阅读链页面：聚焦（四个频道页签下的九路信息流 + 板块速览；批 4，alpha.25）、社区（板块树）、板块（forumView 列表）。
// E1-6：我的（登录表单/账号视图/退出）。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useEndpoint } from '../../lib/queries';
import { AppendRetry, StateBlock, StateBadge } from './StateBlock';
import { PAGE_SIZE, useAccumulatedRows } from '../../lib/append';
import { boardViewState } from '../../lib/boardview';
import { useRememberedHeight, useSkeletonRows } from '../../lib/rowcount';
import { knownBoardNames, recentBoards, rememberBoard, rememberBoardNames } from '../../lib/recent';
import { toast } from './toast';
import { epochStart, epochStop, epochProbe } from '../../lib/epoch';
import { login, fetchAccountInfo, verifyPicSecurityCode, type AuthInfo } from '../../lib/auth';
import { CaptchaImage } from './CaptchaImage';
import { useSession } from '../../lib/session';
import { formatTime, formatCount, textOf, clip, decodeEntities } from '../../lib/format';
import { cardLinkTarget } from '../../lib/linkmap';
import { plainText } from '../../lib/sanitize';
import { webProfileUrl, webUrl } from '../../lib/linkmap';
import { loadHistory, clearHistory, type HistoryEntry, type HistoryOwner } from '../../lib/history';
import { Avatar } from './Avatar';
import { SafeImg } from './SafeImg';
import { rememberRows, resolveDisplayName, useKnownName } from '../../lib/names';
import { failureHint, failureText } from '../../lib/failtext';
import { FollowButton } from './thread';
import { FocusModules, useFocusModules } from './focusModules';
import { JoinBoardButton } from './joinBoard';
import { BlockUserButton } from './blacklist';

/* eslint-disable @typescript-eslint/no-explicit-any */
const row = (d: any) => (d?.list ?? []) as any[];

export function MyPage() {
  const { session, logout: sessionLogout, epochRef } = useSession();
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [info, setInfo] = useState<Record<string, unknown> | null>(null);
  // F01 图形验证码态（code 1009 → 验证后自动重试登录）
  const [captcha, setCaptcha] = useState(false);
  const [capCode, setCapCode] = useState('');
  // 「我的」的分段：null = 这一次还没点过（见下面 return 前的说明）
  const [pickedSeg, setPickedSeg] = useState<MySeg | null>(null);
  const auth = session === 'loading' ? null : session.auth;

  useEffect(() => {
    if (auth && auth.userId) {
      const ep = epochRef.current;
      fetchAccountInfo(auth.userId).then((d) => {
        if (epochRef.current === ep) setInfo(d); // E24-01：epoch 变了不回填
      }).catch(() => {});
    } else {
      setInfo(null);
    }
  }, [auth?.userId]);

  async function attemptLogin(): Promise<void> {
    setErr('');
    setBusy(true);
    try {
      const r = await login(account, password);
      if (!r.ok) {
        if (r.captchaRequired) setCaptcha(true);
        setErr(r.msg ?? '登录失败');
        return;
      }
      setCaptcha(false);
      setCapCode('');
      await epochStart(`auth-${Date.now().toString(36)}`);
      setPassword('');
    } catch (ex) {
      setErr(String((ex as Error).message ?? ex).slice(0, 120));
    } finally {
      setBusy(false);
    }
  }

  async function doLogin(e: React.FormEvent) {
    e.preventDefault();
    await attemptLogin();
  }

  // F01：验证码验证成功 → 原动作重试（官 APK 事件口径：pic_captcha_success → 重发）
  async function doVerifyCaptcha() {
    if (!capCode.trim() || busy) return;
    setBusy(true);
    setErr('');
    try {
      const v = await verifyPicSecurityCode(capCode.trim());
      if (!v.ok) {
        setErr(v.msg ?? '验证码不正确');
        return;
      }
      await attemptLogin();
    } finally {
      setBusy(false);
    }
  }

  async function doLogout() {
    await sessionLogout(); // E24-01：走 SessionProvider（cancel+清缓存+撤规则+清auth）
    setErr('');
    setInfo(null);
  }

  if (session === 'loading') return <p style={{ color: 'var(--text3)' }}>…</p>;
  if (!auth) {
    return (
      <>
        <form data-test="login" onSubmit={doLogin}
          style={{ maxWidth: 380, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label style={{ fontSize: 13, color: 'var(--text2)' }} htmlFor="login-account">账号</label>
          <input id="login-account" value={account} onChange={(e) => setAccount(e.target.value)}
            placeholder="账号" autoComplete="username"
            style={{ padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border2)',
              background: 'var(--surface)', color: 'var(--text)' }} />
          <label style={{ fontSize: 13, color: 'var(--text2)' }} htmlFor="login-password">密码</label>
          <div style={{ position: 'relative' }}>
            <input id="login-password" value={password} onChange={(e) => setPassword(e.target.value)}
              type={showPw ? 'text' : 'password'} placeholder="密码" autoComplete="current-password"
              aria-describedby={err ? 'login-error' : undefined}
              style={{ padding: '10px 44px 10px 12px', borderRadius: 10, border: '1px solid var(--border2)',
                background: 'var(--surface)', color: 'var(--text)', width: '100%', boxSizing: 'border-box' }} />
            <button type="button" data-test="pw-toggle" onClick={() => setShowPw(!showPw)}
              aria-label={showPw ? '隐藏密码' : '显示密码'}
              style={{ position: 'absolute', right: 8, top: 8, border: 'none', background: 'none',
                color: 'var(--text3)', cursor: 'pointer', fontSize: 12 }}>
              {showPw ? '隐藏' : '显示'}
            </button>
          </div>
          {err && <div id="login-error" data-test="login-error" role="alert"
            style={{ color: 'var(--accent)', fontSize: 13 }}>{err}</div>}
          {captcha && (
            <div className="card" data-test="captcha-block"
              style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="card-title" style={{ fontSize: 13.5 }}>图形验证</div>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <CaptchaImage imgTest="captcha-img" />
                <input data-test="captcha-input" value={capCode}
                  onChange={(e) => setCapCode(e.target.value)}
                  placeholder="输入图中字符"
                  aria-label="图形验证码输入框"
                  style={{ flex: 1, padding: '9px 12px', borderRadius: 10,
                    border: '1px solid var(--border2)', background: 'var(--surface)',
                    color: 'var(--text)' }} />
              </div>
              <button className="btn" data-test="captcha-verify"
                disabled={busy || !capCode.trim()} onClick={doVerifyCaptcha}>
                {busy ? '验证中…' : '验证并重试登录'}
              </button>
            </div>
          )}
          <button className="btn btn-primary" data-test="login-submit"
            disabled={busy || !account || !password}
            style={{ width: '100%', justifyContent: 'center', padding: '10px 0', fontSize: 14 }}>
            {busy ? '登录中…' : '登录'}
          </button>
          <p style={{ fontSize: 12, color: 'var(--text3)' }}>
            密码加密后提交，不会明文传输；会话凭证只保存在本浏览器会话中。
          </p>
        </form>
        {/* 官方页面（H5，新标签打开）。批 4R-a（审查报告 §二十七 SL-02）：地址带退出标记 sdgweb=1——
            「论坛链接用客户端打开」开着时，「论坛导读」不再被接成客户端首页 */}
        <p style={{ fontSize: 12, color: 'var(--text3)', marginTop: 14 }}>
          官方页面（H5，新标签打开）：
          <a className="chip" target="_blank" rel="noreferrer"
            href={webUrl('home.php', { mod: 'space', do: 'profile', mobile: 2 })}>个人中心</a>
          <a className="chip" target="_blank" rel="noreferrer"
            href={webUrl('forum.php', { mod: 'guide', mobile: 2 })}>论坛导读</a>
        </p>
        {/* alpha.24：这里原有两个入口「注册账号」「找回密码」，点开是网站自己的「未定义操作」页
            （手机版、电脑版都只回这一页；2026-12-10 实测，见审查报告 20.2 与 21.4）。换成一句说明，
            不给点了到不了地方的入口。 */}
        <p data-test="register-note" style={{ fontSize: 12, color: 'var(--text3)', marginTop: 6 }}>
          注册账号、找回密码请在官方 App 里完成；网站不提供这两个页面。
        </p>
        {/* 批 4R-c（用户 2026-12-21 定）：游客的「我的」页也给「最近浏览」的入口——记录一直在存，
            此前入口只在登录之后才有（审查报告 22.3 末尾）。游客看的是游客名下那一份（R7-20） */}
        <LocalHistory owner={null} />
      </>
    );
  }
  // 批 V1-a（审查报告 §二十八.4 第 7 条；SC-15）：账号卡下面的四组改成分段，每次只画一组。
  // 选了哪一组记在内存里（按账号）：前进 / 后退回到这一页时回到离开时的那一组，App 恢复的滚动位置才落得对；
  // 刷新之后回到「帖子」——没点过「最近浏览」就不画它，浏览记录默认不展开的语义不变
  const seg = pickedSeg ?? (auth?.userId && mySegMemo.owner === auth.userId ? mySegMemo.seg : 'threads');
  const pickSeg = (next: MySeg) => {
    if (auth?.userId) { mySegMemo.owner = auth.userId; mySegMemo.seg = next; }
    setPickedSeg(next);
  };
  return (
    <div data-test="account">
      <AccountCard auth={auth as AuthInfo} info={info} onLogout={doLogout} />
      <div className="chiprow" data-test="my-segs" role="group" aria-label="我的内容" style={{ marginTop: 12 }}>
        {MY_SEGS.map(([key, label]) => (
          <button key={key} type="button" className="chip" data-test={`my-seg-${key}`}
            aria-pressed={seg === key} onClick={() => pickSeg(key)}>{label}</button>
        ))}
      </div>
      {seg === 'threads' && <UserThreadList uid={auth.userId} isSelf={true} />}
      {seg === 'replies' && <MyReplies />}
      {seg === 'collect' && <Collections />}
      {seg === 'history' && <LocalHistory owner={auth.userId} />}
      {seg === 'visitors' && <MyVisitors />}
    </div>
  );
}

// 「我的」的五组（批 V1-a 是四组；批 6 ③（审查报告 §四十）加了「回复」，位置照官方的「帖子 / 回复」）。mySegMemo 只在内存里，不落存储
type MySeg = 'threads' | 'replies' | 'collect' | 'history' | 'visitors';
const MY_SEGS: readonly (readonly [MySeg, string])[] =
  [['threads', '帖子'], ['replies', '回复'], ['collect', '收藏'], ['history', '最近浏览'], ['visitors', '访客']];
const mySegMemo: { owner: string; seg: MySeg } = { owner: '', seg: 'threads' };

// 批 6 ③（审查报告 §四十）：我的回复（userReplyList，type=1）。行 = 我回复的那一楼：回复的文字、说明（reply_info）、板块名 · 时间；
// 点行进帖子并落到这一楼（#/thread/<tid>/<id>——id 是这条回复自己的楼层号，ThreadPage 带 pid 进入时以楼层为准）。
// 所回帖的摘要（content）里只有表情图，不画。没点过这一组就不取（分段每次只画一组）
function replyTime(v: unknown): string {
  const s = String(v ?? '').trim();
  return /^\d{9,}$/.test(s) ? formatTime(Number(s) / (s.length > 11 ? 1000 : 1)) : s;
}
function MyReplies() {
  const [page, setPage] = useState(1);
  const q = useEndpoint('userReplyList', { type: 1, p: page, step: 20 });
  const { rows, canMore, appendFailed } = useAccumulatedRows(q, (r: any) => String(r?.id ?? ''), '', page);
  return (
    <div data-test="my-replies" style={{ marginTop: 16 }}>
      {/* 第 1 页由公共状态组件负责；追加页失败只给就地重试。空态时跳过它——页面自有空态卡即终态 */}
      {(page === 1 || q.state === 'OfflinePaused') && q.state !== 'Empty' && (
        <StateBlock state={q.state} fail={q.fail} onRetry={() => q.refetch()} skeletonRows={2} />
      )}
      {q.state === 'Empty' && page === 1 && <div className="state-card" data-test="replies-empty">还没有回复</div>}
      {rows.map((r: any, i: number) => {
        const tid = String(r?.tid ?? ''), pid = String(r?.id ?? '');
        if (!tid || !pid) return null;
        const text = clip(plainText(String(r?.reply_content ?? '')), 120);
        const info = plainText(String(r?.reply_info ?? ''));
        return (
          <a key={`${pid}-${i}`} className="card reply-row" data-reading data-test="reply-row" href={`#/thread/${tid}/${pid}`}>
            <div className="card-title reply-text" style={{ fontWeight: 400 }}>{text || '（无文字）'}</div>
            {info ? <div className="card-sub">{clip(info, 120)}</div> : null}
            <div className="card-meta">{[String(r?.forumname ?? ''), replyTime(r?.pubdate)].filter(Boolean).join(' · ')}</div>
          </a>
        );
      })}
      {appendFailed && <AppendRetry page={page} onRetry={() => { void q.refetch(); }} />}
      {canMore && (
        <div className="chiprow" style={{ justifyContent: 'center' }}>
          <button className="btn" data-test="replies-more" disabled={q.isFetching}
            onClick={() => setPage((v) => v + 1)}>加载更多</button>
        </div>
      )}
    </div>
  );
}

// G2 本地帖历史（纯客户端，零请求——Android ThreadHistoryStore 同构）。
// 批 4R-c（R7-20）：[owner] = 这一份是谁的（账号编号，游客为 null）；换了身份就重新读自己名下的那一份
function LocalHistory({ owner }: { owner: HistoryOwner }) {
  const [rows, setRows] = useState<HistoryEntry[]>(() => loadHistory(owner));
  const [open, setOpen] = useState(false);
  useEffect(() => { setRows(loadHistory(owner)); }, [owner]);
  return (
    <div data-test="local-history" style={{ marginTop: 16 }}>
      <h2 style={{ fontSize: 15, color: 'var(--text2)', margin: '0 0 8px', display: 'flex',
        alignItems: 'center', gap: 10 }}>
        最近浏览
        <button className="btn" data-test="history-toggle" aria-expanded={open}
          style={{ padding: '2px 10px' }} onClick={() => setOpen(!open)}>
          {open ? '收起' : `展开（${rows.length}）`}
        </button>
        {rows.length > 0 && open && (
          <button className="btn" data-test="history-clear" style={{ padding: '2px 10px' }}
            onClick={() => { clearHistory(owner); setRows([]); }}>清空</button>
        )}
      </h2>
      {open && (rows.length === 0
        ? <div className="state-card" data-test="history-empty">暂无浏览记录</div>
        : rows.slice(0, 30).map((e) => (
          <a key={e.tid} className="card" data-test="history-row" href={`#/thread/${e.tid}`}>
            <div className="card-title">{decodeEntities(e.title)}</div>
            <div className="card-meta">{formatTime(Math.floor(e.ts / 1000))}</div>
          </a>)))}
    </div>
  );
}

// G2 访客列表（myVisitor：谁看过我——登录态读端点，合成验证）
function visitorId(v: any): string {
  // myVisitor 行=嵌套 {user:{…}}；listUserVisitor 行=扁平。两形态都取
  const u = v?.user ?? v;
  return String(u?.user_id ?? u?.userId ?? '');
}
function MyVisitors() {
  // R4/WP7（BU-04）：分页化。追加与去重走共用的 useAccumulatedRows（R3-2，账本 U38）
  const [page, setPage] = useState(1);
  const q = useEndpoint('myVisitor', { p: page, step: 20 });
  const { rows, canMore, appendFailed } = useAccumulatedRows(q, visitorId, '', page);
  return (
    <div data-test="my-visitors" style={{ marginTop: 16 }}>
      <h2 style={{ fontSize: 15, color: 'var(--text2)', margin: '0 0 8px' }}>
        最近访客 <StateBadge state={q.state} />
      </h2>
      {/* 第 1 页由公共状态组件负责；追加页失败只给就地重试，不再叠一张整页错误卡。
          空态时跳过它——页面自有空态卡即终态（账本 U42） */}
      {(page === 1 || q.state === 'OfflinePaused') && q.state !== 'Empty' && (
        <StateBlock state={q.state} fail={q.fail} onRetry={() => q.refetch()} skeletonRows={1} />
      )}
      {q.state === 'Empty' && page === 1 && <div className="state-card" data-test="visitors-empty">暂无访客记录</div>}
      {rows.length > 0 && (
        <div className="chiprow">
          {rows.slice(0, 30).map((v, i) => {
            // soak 实测修正：myVisitor 行=嵌套 {user:{…}, visit_time_str}；
            // listUserVisitor 行=扁平。两形态都取。
            const vu = v.user ?? v;
            const uid = visitorId(v);
            const name = String(vu.name ?? (uid || '(访客)'));
            return uid
              ? <a key={uid + i} className="chip" href={`#/user/${uid}`} data-test="visitor-row"
                  title={v.visit_time_str ? `最近来访 ${String(v.visit_time_str)}` : undefined}>
                  <Avatar src={vu.head} name={name} size={20} />{name}</a>
              : <span key={i} className="chip">{name}</span>;
          })}
        </div>
      )}
      {appendFailed && <AppendRetry page={page} onRetry={() => { void q.refetch(); }} />}
      {canMore && (
        <div className="chiprow" style={{ justifyContent: 'center' }}>
          <button className="btn" data-test="visitors-more" disabled={q.isFetching}
            onClick={() => setPage((v) => v + 1)}>加载更多</button>
        </div>
      )}
    </div>
  );
}

// C4-3 收藏列表（userCollectList）：静态取证形态渲染——标题/分类/时间，
// link 为站方原始链接（H5 新标签打开，不猜客户端路由映射）。
function collectId(c: any): string {
  return String(c?.id ?? '');
}
function Collections() {
  // R3-1 分页化：累积+去重，20/页。追加与去重走共用的 useAccumulatedRows（R3-2，账本 U38）
  const [page, setPage] = useState(1);
  const q = useEndpoint('userCollectList', { p: page });
  const { rows, canMore, appendFailed } = useAccumulatedRows(q, collectId, '', page);
  return (
    <div data-test="collections" style={{ marginTop: 16 }}>
      <h2 style={{ fontSize: 15, color: 'var(--text2)', margin: '0 0 8px' }}>
        我的收藏 <StateBadge state={q.state} />
      </h2>
      {/* S4/F6：Empty 态跳过全局 StateBlock（页面自有空态卡即终态——镜像 messages NA1 互斥） */}
      {(page === 1 || q.state === 'OfflinePaused') && q.state !== 'Empty' && (
        <StateBlock state={q.state} fail={q.fail} onRetry={() => q.refetch()} skeletonRows={2} />
      )}
      {q.state === 'Empty' && page === 1 && (
        <div className="state-card" data-test="collections-empty">暂无收藏</div>
      )}
      {rows.map((c: any, i: number) => {
        // F3-3 深链统一 + R4-03（alpha.24）：站方 link 过统一链接闸——可映射（tid/fid/uid）→ 客户端路由；
        // 站外 http(s) → 外开；其余（javascript:、data:、相对路径、缺）→ 不可点
        const tgt = cardLinkTarget(c.link);
        const inner = (
          <>
            <div className="card-title">{decodeEntities(c.title) || '(收藏项)'}</div>
            <div className="card-meta">
              {String(c.catName ?? '')}{c.createTimeStr ? ` · ${String(c.createTimeStr)}` : ''}
            </div>
          </>
        );
        return tgt
          ? <a key={String(c.id ?? i)} className="card" data-test="collect-row"
              href={tgt.href} {...(tgt.external ? { target: '_blank', rel: 'noreferrer' } : {})}>{inner}</a>
          : <div key={String(c.id ?? i)} className="card" data-test="collect-row">{inner}</div>;
      })}
      {/* R3-2（账本 U37）：追加页失败——已有的行留在原位，底部给一个就地重试。此前什么都不显示 */}
      {appendFailed && <AppendRetry page={page} onRetry={() => { void q.refetch(); }} />}
      {canMore && (
        <div className="chiprow" style={{ justifyContent: 'center' }}>
          <button className="btn" data-test="collect-more" disabled={q.isFetching}
            onClick={() => setPage((v) => v + 1)}>
            {q.isFetching ? '加载中…' : '加载更多'}
          </button>
        </div>
      )}
    </div>
  );
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
function AccountCard({ auth, info, onLogout }: { auth: AuthInfo; info: Record<string, unknown> | null; onLogout: () => void }) {
  // R5-1（账本 U21）：本人主页、粉丝、关注、账号设置原来只能从资料页或设置页绕进去。
  // 账号卡本身（头像和名字）是进本人主页的链接，下面再给一行入口；「退出登录」留在链接外面
  const profile = `#/user/${encodeURIComponent(auth.userId)}`;
  return (
    <>
      <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <a className="account-main" data-test="account-profile-link" href={profile} title="我的主页">
          <Avatar src={info?.head ?? info?.user_head} name={auth.name} size={44} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="card-title" data-test="account-name">{auth.name || auth.userId}</div>
            <div className="card-meta">
              {String(info?.group_name ?? '')}{info?.group_level ? ` · Lv.${info.group_level}` : ''}
              {info?.sign ? ` · ${clip(info.sign, 30)}` : ''}
            </div>
          </div>
        </a>
        <button className="btn" data-test="logout" onClick={onLogout}>退出登录</button>
      </div>
      <div className="chiprow" data-test="my-links" aria-label="账号相关入口" style={{ marginTop: 10 }}>
        <a className="chip" data-test="my-profile" href={profile}>我的主页</a>
        <a className="chip" data-test="my-fans" href={`${profile}/fans`}>粉丝</a>
        <a className="chip" data-test="my-follows" href={`${profile}/follows`}>关注</a>
        <a className="chip" data-test="my-account-settings" href="#/account">账号设置</a>
      </div>
    </>
  );
}

// F2-1 粉丝/关注列表（userFansList/userFollowList v3；self 分流 myFansList/MyFollowsList v1）。
// 行=FansFollowsDataView 消费字段（2026-11-02 静态取证）；行点击→ #/user/{userId}。
function UserFansList({ uid, tab, isSelf }: { uid: string; tab: 'fans' | 'follows'; isSelf: boolean }) {
  // soak 实测修正（2026-11-03）：v1 self 端点需 user_id 参数（无参=code0 拒）——
  // self/他人统一走 v3 双端点（userFansList/userFollowList 均带 user_id 实测通）
  const id = tab === 'fans' ? 'userFansList' : 'userFollowList';
  // R4/WP7（BU-04）：分页化（累积+去重+加载更多——Collections 既有模式）
  // R3-2（账本 U38、U42）：追加与去重走共用的 useAccumulatedRows；空态只留页面自己的卡
  const [page, setPage] = useState(1);
  const q = useEndpoint(id, { user_id: uid, p: page, step: 20 });
  useEffect(() => { setPage(1); }, [uid, tab]);
  const { rows, canMore, appendFailed } = useAccumulatedRows(q,
    (u: any) => String(u.user_id ?? u.userId ?? ''), `${uid}:${tab}`, page);
  useEffect(() => {
    if (q.state === 'Data' || q.state === 'Stale') rememberRows(row(q.data));   // 行里的昵称是明文——记下，资料页用得上
  }, [q.data, q.state]);
  return (
    <div data-test={`user-${tab}`} style={{ marginTop: 14 }}>
      <h2 style={{ fontSize: 15, color: 'var(--text2)', margin: '0 0 8px' }}>
        {tab === 'fans' ? '粉丝' : '关注'} <StateBadge state={q.state} />
        <a className="chip" style={{ marginLeft: 10 }} href={`#/user/${uid}`}>‹ 返回主页</a>
      </h2>
      {/* 第 1 页由公共状态组件负责；追加页失败只给就地重试。空态时跳过它——页面自有空态卡即终态（账本 U42） */}
      {(page === 1 || q.state === 'OfflinePaused') && q.state !== 'Empty' && (
        <StateBlock state={q.state} fail={q.fail} onRetry={() => q.refetch()} skeletonRows={2} />
      )}
      {q.state === 'Empty' && page === 1 && (
        <div className="state-card" data-test={`user-${tab}-empty`}>
          {tab === 'fans' ? '暂无粉丝' : '暂无关注'}
        </div>
      )}
      {rows.map((u: any, i: number) => {
        const ruid = String(u.user_id ?? u.userId ?? u.uid ?? ''); // 真实键=user_id（soak 实测）
        const inner = (
          <>
            <Avatar src={u.head} name={u.name ?? ruid} size={36} />
            {/* 批 V1-a（审查报告 §二十八.4 第 7 条）：头像、名字同一行——行本身是卡片，此前头像和文字上下排、右侧留空（样式见 pages.css 的 fan-row） */}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="card-title">{String(u.name ?? (ruid || '(用户)'))}</div>
              <div className="card-meta">
                {Number(u.status) === 2 ? '互相关注' : ''}
                {u.cert_des ? ` · ${String(u.cert_des)}` : ''}
                {u.distance_info ? ` · ${String(u.distance_info)}` : ''}
              </div>
            </div>
          </>
        );
        return ruid
          ? <a key={`${ruid}-${i}`} className="card" data-test="fan-row" href={`#/user/${ruid}`}>{inner}</a>
          : <div key={i} className="card" data-test="fan-row">{inner}</div>;
      })}
      {appendFailed && <AppendRetry page={page} onRetry={() => { void q.refetch(); }} />}
      {canMore && (
        <div className="chiprow" style={{ justifyContent: 'center' }}>
          <button className="btn" data-test="fans-more" disabled={q.isFetching}
            onClick={() => setPage((v) => v + 1)}>加载更多</button>
        </div>
      )}
    </div>
  );
}

// F2-2 用户帖子列表：self=userContentList（官方「论坛帖子」）；
// 他人=userForumOrShowPage（user_id+config_id=3，官方 tab 链路等价推断——记录在端点 notes）。
function UserThreadList({ uid, isSelf = false }: { uid: string; isSelf?: boolean }) {
  // soak 实测修正（2026-11-03）：userContentList v1 需 type 参数（code0 拒）；
  // userForumOrShowPage 对 self（实测 n=2）与他人（n=20）均通——统一单端点
  const [page, setPage] = useState(1);
  // R3-2（账本 U38、U42）：追加与去重走共用的 useAccumulatedRows；空态只留页面自己的卡
  const q = useEndpoint('userForumOrShowPage',
    { user_id: uid, config_id: 3, p: page, step: 20 });
  useEffect(() => { setPage(1); }, [uid]);
  const { rows, canMore, appendFailed } = useAccumulatedRows(q, (t: any) => String(t.tid ?? t.id ?? ''), uid, page);
  useEffect(() => {
    // 「TA 的帖子」每一行都带作者的明文昵称——资料页昵称的来源之一
    if (q.state === 'Data' || q.state === 'Stale') rememberRows(row(q.data));
  }, [q.data, q.state]);
  return (
    <div data-test="user-threads" style={{ marginTop: 14 }}>
      <h2 style={{ fontSize: 15, color: 'var(--text2)', margin: '0 0 8px' }}>
        {isSelf ? '我的帖子' : 'TA 的帖子'} <StateBadge state={q.state} />
      </h2>
      {/* 第 1 页由公共状态组件负责；追加页失败只给就地重试。空态时跳过它——页面自有空态卡即终态（账本 U42） */}
      {(page === 1 || q.state === 'OfflinePaused') && q.state !== 'Empty' && (
        <StateBlock state={q.state} fail={q.fail} onRetry={() => q.refetch()} skeletonRows={2} />
      )}
      {q.state === 'Empty' && page === 1 && (
        <div className="state-card" data-test="user-threads-empty">暂无帖子</div>
      )}
      {appendFailed && <AppendRetry page={page} onRetry={() => { void q.refetch(); }} />}
      {rows.map((t: any, i: number) => (
        <ThreadPreviewCard key={String(t.tid ?? t.id ?? i)} t={t} testAttr="user-thread-row" />
      ))}
      {canMore && (
        <div className="chiprow" style={{ justifyContent: 'center' }}>
          <button className="btn" data-test="uthreads-more" disabled={q.isFetching}
            onClick={() => setPage((v) => v + 1)}>加载更多</button>
        </div>
      )}
    </div>
  );
}

// R3-3 他人主页：userHome 资料+统计；F2 粉丝/关注/帖子列表接入。
export function UserProfilePage({ uid, tab }: { uid: string; tab?: 'fans' | 'follows' }) {
  const { session } = useSession();
  const myId = session === 'loading' ? '' : String(session.auth?.userId ?? '');
  const isSelf = uid === myId && myId !== '';
  const up = useEndpoint('userHome', { uid });
  const root = (up.data as any) ?? {};
  const d = root.data ?? {};
  // soak 实测修正（2026-11-03）：tab_config 在响应**顶层**（数组形态，非 data 内字符串）——
  // 首版读 data.tab_config 恒 undefined=帖子区块永不渲染（真实缺陷）。兼容字符串旧形态。
  const hasForumTab = useMemo(() => {
    try {
      const tc = root.tab_config ?? d.tab_config;
      const arr = typeof tc === 'string' ? JSON.parse(tc) : tc;
      return Array.isArray(arr) && arr.some((e: any) => String(e?.config_id) === '3');
    } catch { return false; }
  }, [up.data]);
  // R0-4（账本 U03）：站点事实——userHome 返回的 name 是 172 字符的密文，不是昵称。显示名按优先级取：
  // 之前在别处见过的明文 > 本人登录名 > 接口返回的名字（仅当短得像昵称）> 兜底文字。
  // 「TA 的帖子」第一行的作者名属于「见过的明文」——帖子列表到达时会被记下，这里自动跟着更新。
  const known = useKnownName(uid);
  const selfName = isSelf && session !== 'loading' ? String(session.auth?.name ?? '') : '';
  const displayName = resolveDisplayName(uid, selfName, d.name);
  return (
    <section>
      {/* 本人主页多半是从「我的」进来的（R5-1）：返回入口指向「我的」；别人的主页照旧回社区 */}
      <p className="crumb">{isSelf
        ? <a data-test="crumb-my" href="#/my">‹ 我的</a>
        : <a href="#/community">‹ 社区</a>}</p>
      <div className="board-head" data-test="user-head">
        <Avatar src={d.head} name={displayName} size={56} />
        <div style={{ minWidth: 0 }}>
          <div className="card-title" data-test="user-name" style={{ overflowWrap: 'anywhere' }}>{displayName}</div>
          {d.sign ? <div className="card-sub">{clip(d.sign, 60)}</div> : null}
          <div className="card-meta">
            {d.group_name ? `${d.group_name}${d.group_level ? ` · Lv.${d.group_level}` : ''}` : ''}
          </div>
          {/* 账本 U52：游客调资料接口被服务端拒绝（请先登录，业务码 1001）。这一行原先不看资料拿到没有就照画，
              两个链接点进去只是另一个「需要登录后查看」的页面。资料到手才画；没拿到时只留下面那张卡 */}
          {up.data != null && (
            <div className="card-meta" data-test="user-counts">
              {/* soak 实测修正（2026-11-03）：真实计数键=fans_count/follow_count/showTopicNumber
                  （首版 fans_num/follow_num 恒 0——真实缺陷） */}
              {d.showTopicNumber != null && `帖 ${formatCount(d.showTopicNumber)} · `}
              <a data-test="fans-link" href={`#/user/${uid}/fans`}>粉丝 {formatCount(d.fans_count ?? d.fans_num)}</a> ·{' '}
              <a data-test="follows-link" href={`#/user/${uid}/follows`}>关注 {formatCount(d.follow_count ?? d.follow_num)}</a>
            </div>
          )}
        </div>
        {/* R4b/BU-05：主页关注钮——数据就绪后才挂载（initial 随数据一次性定格，
            避免 skeleton 期 initial=null 被 useState 定格——wp6 F1a 实测）。
            relation_status 取值域：**-1=未关注（soak3 真数据实测）**；1/2=已关注/互关
            （jadx 推断，待已关注样本核）；其余=未知态 */}
        {/* B-02（2026-12-05）：别人的主页有「发消息」——进了消息页直接开与这个人的会话（#/messages/<uid>）。
            消息要登录，游客不显示；本人的主页没有（给自己发消息没有意义，站方也是这么做的） */}
        {!isSelf && (d.name || myId !== '') && (
          <div className="user-actions" data-test="user-actions">
            {d.name && (
              <FollowButton userId={uid} name={displayName}
                initial={Number(d.relation_status) === 1 || Number(d.relation_status) === 2 ? true
                  : Number(d.relation_status) === -1 ? false : null} />
            )}
            {myId !== '' && uid !== '0' && (
              <a className="btn" data-test="profile-message" href={`#/messages/${uid}`}>发消息</a>
            )}
            {/* 批 6 ④（审查报告 §四十一）：「拉黑」——与旁边的「关注」同口径：游客也画（是去登录的链接，组件自己处理）；
                资料里没有「是否已拉黑」的字段，从黑名单里读 */}
            {uid !== '0' && <BlockUserButton uid={uid} name={displayName} />}
          </div>
        )}
      </div>
      {/* B-08（2026-12-05）：论坛网页版才看得到的东西（积分、背景图等）从这儿去。单独一行、不挤进头卡——
          375 宽下头卡再塞一个按钮，名字那一列会被压得折成好几行。游客被接口拒了的时候，入口在下面那张卡上 */}
      {up.data != null && (
        <p className="page-sub" data-test="user-web-row" style={{ margin: '6px 2px 0' }}>
          <a data-test="user-web-profile" href={webProfileUrl(uid)} target="_blank" rel="noreferrer">用网页版打开 ↗</a>
        </p>
      )}
      <StateBlock state={up.state} fail={up.fail} onRetry={() => up.refetch()} skeletonRows={2} webUrl={webProfileUrl(uid)}
        authWebUrl={webProfileUrl(uid)} />
      {tab
        ? <UserFansList uid={uid} tab={tab} isSelf={isSelf} />
        // 「更多区块随端点勘定逐步接入」那句是给开发者看的话，已删（账本 U26）
        : (isSelf || hasForumTab) && <UserThreadList uid={uid} isSelf={isSelf} />}
    </section>
  );
}

// ---- 首页的两级页签（批 4，alpha.25；审查报告 §二十五）：与官方客户端一致 ----
// 一级页签四个、带分类的页签下面每个分类一路，一共九路信息流。名字与次序是常量——取自站点的 index/v2/index/pages
// （index_fragment）与 channelConfigById（2026-12-13 实测，tests/review_tickoff_20261209/channel_facts_20261213.json），
// 不在运行时取配置接口；套件与上机检查拿活的接口对屏上（tests/feed_tabs.py、ux_b4_tabs），不拿这里的常量对界面。
// 此前首页是自创的三块：资讯三个 chips（最新 / 评测 / 攻略，cat 7 / 12 / 13）、「最新」合并流、「热议热榜」——
// 一比一就是不另加页签，这一批一并拿掉（合并流与热榜的规则原来在 lib/homefeed.ts，随两块一起退役）。
interface HomeFeed { cat: number; label: string }
interface HomeTab { key: string; label: string; feeds: readonly HomeFeed[] }
const HOME_TABS: readonly HomeTab[] = [
  { key: 'focus', label: '聚焦', feeds: [
    { cat: 1, label: '无余' }, { cat: 2, label: '今日新帖' }, { cat: 3, label: '玩具交易' }, { cat: 4, label: '卫星' }, { cat: 7, label: '引导入门' }] },
  { key: 'nerf', label: '聚焦NERF', feeds: [{ cat: 5, label: 'NERF讨论' }, { cat: 6, label: 'NERF交易' }] },
  { key: 'hot-today', label: '今日热议', feeds: [{ cat: 106, label: '今日热议' }] },
  { key: 'hot-week', label: '本周最热', feeds: [{ cat: 79, label: '本周最热' }] },
];
// 今日热议、本周最热只在 v3 的 info/infoListByCatId 里，其余七路只在 v2 的 channel/infoListByCatId 里——两边各只认自己的
const feedEndpoint = (cat: number): string => (cat === 106 || cat === 79 ? 'infoListByCatIdV3' : 'infoListByCatId');
// 次级的「资讯」块列的是分类 7（引导入门）的第 1 页
const GUIDE_CAT = 7;
/** 主力讨论板块：板块树「玩具讨论」组里的七个（「板块速览」在一个板块都没访问过时退回这一组） */
const HOME_BOARDS = ['153', '175', '176', '198', '194', '190', '195'] as const;

// C4-2 我的板块（userCircleList）：登录态聚焦页区块；行=circle 对象
// （2026-10-21 实采同树形态），fid 取 type_value（树同款）兜底 fid。
// onSettled（R4-1）：这一块到了 / 空了 / 失败了都算到齐，告诉页面可以往下画了
function MyBoards({ userId, onSettled }: { userId: string; onSettled: () => void }) {
  const q = useEndpoint('userCircleList', { uid: userId });
  const rows = row(q.data);
  useEffect(() => { if (q.state !== 'InitialLoading') onSettled(); }, [q.state, onSettled]);
  return (
    <div data-test="my-boards" style={{ marginBottom: 16 }}>
      <h2 style={{ fontSize: 15, color: 'var(--text2)', margin: '0 0 8px' }}>
        我的板块 <StateBadge state={q.state} />
      </h2>
      {/* 空态时跳过公共状态组件——页面自有空态卡即终态（账本 U42） */}
      {q.state !== 'Empty' && (
        <StateBlock state={q.state} fail={q.fail} onRetry={() => q.refetch()} skeletonRows={1} />
      )}
      {q.state === 'Empty' && (
        <div className="state-card" data-test="my-boards-empty">暂无加入的板块</div>
      )}
      {rows.length > 0 && (
        <div className="chiprow" data-test="my-boards-chips" style={{ marginBottom: 0 }}>
          {rows.map((c: any, i: number) => {
            const fid = String(c.type_value ?? c.fid ?? '');
            if (!fid) return null;
            return (
              <a key={`${fid}-${i}`} className="chip" href={`#/board/${fid}`}>
                {c.name ?? fid}{Number(c.new_content) > 0 ? ' · 有新' : ''}
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}

// 资讯行的 from 是「作者 + 空格 + 阅读数阅读」拼成的一串（实网："管理员　68.2万阅读"），也有的只有来源名。
// 拆开：作者归作者，阅读数按统一的计数口径写（R2-2，账本 U29）
function splitInfoFrom(v: unknown): { who: string; views: string } {
  const raw = textOf(v).trim();
  const m = raw.match(/^(.*?)\s+(-?[\d.]+\s*万?阅读)$/);
  if (m) return { who: m[1].trim(), views: formatCount(m[2]) };
  return { who: raw, views: '' };
}

// 统一链接分流 cardLinkTarget 在 lib/linkmap（R4-03 起通知行、搜圈子的行、收藏行与帖子卡片共用）。

/** 说明行里的一段文字包成不许从中间折断的整体（pages.css 的 .nb）。只包短的：最长的是「最后回复 11-29 15:45」，
 *  在 360 宽、带头像和单图缩略图的最窄文字列（约 148 像素）里也放得下；作者名和接口透传的过长文案不包——nowrap 的段落不下会压到缩略图上 */
const nb = (t: string) => (t && t.length <= 18 ? <span className="nb">{t}</span> : t);

// 帖子卡片（R1-4，账本 U09、U33）：板块列表、「TA 的帖子」与首页信息流的行共用同一张卡。
// 只消费行内字段（零 N+1——不为卡片去逐帖请求详情）；无图不渲染占位。
// 缩略图：单图是一张较大的图，2 ~ 3 张并排，超过 3 张显示 3 张加「共 N 图」（接口每行最多给 3 张地址和总图片数）。
// 行上写作者、发表时间、最后回复时间；不是今年的日期带年份（formatTime 已按年份处理）。
function ThreadPreviewCard({ t, className = 'card thread-row', testAttr, avatar, pinned, boardLabel }: {
  t: any; className?: string; testAttr?: string;
  /** 这一行来自哪个板块（首页信息流的行标出所属板块）：宽屏排在头像左边；窄屏一行放不下，挪到说明行开头（见 pages.css） */
  boardLabel?: string;
  /** 板块列表行带头像；「TA 的帖子」每行都是同一个人，不带 */
  avatar?: boolean;
  pinned?: boolean;
}) {
  const tid = String(t.tid ?? '');
  if (!tid) return null;
  const picsAll = (Array.isArray(t.pics) ? t.pics : Array.isArray(t.pics_arr) ? t.pics_arr : [])
    .filter((u: unknown) => typeof u === 'string' && u.startsWith('http')) as string[];
  const shown = picsAll.slice(0, 3);
  // 总图片数取「地址个数」与 pics_count 里大的那个：接口每行最多给 3 张地址，总图数可能更多
  const count = Math.max(picsAll.length, t.pics_count ? Number(t.pics_count) || 0 : 0);
  const videoUrl = typeof t.video_url === 'string' && t.video_url ? t.video_url
    : (Array.isArray(t.videos) && t.videos[0] && (t.videos[0].url || t.videos[0].video_url)) || null;
  const des = typeof t.des === 'string' && t.des.trim() ? clip(plainText(t.des), 60) : '';
  const posted = formatTime(timeStamp(t.create_time));
  // 没有单独的最后回复时间时，lastpost 就是它（接口两种形态并存）；没有回复时它是 0 或空，不写
  const rawLast = t.last_reply_time ?? t.lastpost;
  const lastReply = (rawLast === 0 || rawLast === '0') ? '' : formatTime(rawLast);
  const indent = avatar ? 48 : 0;   // 窄屏上多图折到下一行时，与上面的文字左对齐（带板块标签的行在窄屏由样式归零）
  // 行上的说明：作者、发表、最后回复、回复数、阅读数——空的段不占位
  const segs: { test?: string; text: string }[] = ([
    { test: 'row-author', text: textOf(t.user_name) },
    posted ? { test: 'row-posted', text: `发表 ${posted}` } : null,
    lastReply && lastReply !== posted ? { test: 'row-last-reply', text: `最后回复 ${lastReply}` } : null,
    // 没有回复数的行不写这一段（首页信息流里 v2 的七路没有这个字段，v3 的两路带的是评论数——批 4）
    (t.reply_count ?? t.comment_count) == null || String(t.reply_count ?? t.comment_count).trim() === '' ? null
      : { text: `回 ${formatCount(t.reply_count ?? t.comment_count)}` },
    // 接口的阅读数自带「阅读」二字（"341阅读"、"1.1万阅读"），此前原样接在「看」后面成了「看 341阅读」（R2-2，账本 U29）。
    // 认不出计数（接口给了横线之类）时只显示它本身，不缀「阅读」
    t.click ? { text: /^\d+(?:\.\d+)?[万亿]?$/.test(formatCount(t.click)) ? `${formatCount(t.click)} 阅读` : formatCount(t.click) } : null,
  ] as ({ test?: string; text: string } | null)[]).filter((sg): sg is { test?: string; text: string } => !!sg && !!sg.text);
  // B-06（2026-12-05）：作者入口。编号按实测形态取——板块行、楼层是顶层的 user_id，资讯行是 user.id
  // （安卓端 2026-12 实测）。没有编号的行，署名照常显示、不可点。
  const uid = String(t.user_id ?? t.uid ?? (t.user && t.user.id) ?? '').trim();
  const hasAuthor = uid !== '' && uid !== '0';
  const authorLabel = textOf(t.user_name) || textOf(t.user && (t.user.name ?? t.user.user_name)) || '作者';
  // 整行不再是链接（链接里不能再套链接）：标题是进帖子的链接，用一层透明的伪元素铺满整行，
  // 点行上哪儿都照旧进帖子（pages.css 的 .card-title::after）；头像和署名是进作者页的链接，压在这层上面
  // 批 V1-a（审查报告 §二十八.4 第 1 条）：带板块标签的行（首页信息流）标题的起点固定——标签和头像挪进说明行，
  // 不再占标题左边的一列（标签有长有短，标题跟着左右飘；此前窄屏干脆不画头像）。说明行分两组：
  // 「标签 · 头像 作者」和「发表 / 最后回复 / 回复数 / 阅读数」——第二组是一个整体，这一行放不下时整组挪到下一行，
  // 行末不留一个「·」（两组之间不加点，留一点间距）
  const feed = !!boardLabel;
  const avatarEl = hasAuthor ? (
    // 头像入口不进 Tab 序（同一行里署名链接是键盘入口，不去重），也不因点击获得焦点——所以可以 aria-hidden
    <a className="row-author-link row-avatar-link" href={`#/user/${uid}`} aria-hidden="true" tabIndex={-1}
      onMouseDown={(e) => e.preventDefault()}>
      <Avatar src={t.user_head} name={t.user_name} size={feed ? 20 : 36} />
    </a>
  ) : (
    <Avatar src={t.user_head} name={t.user_name} size={feed ? 20 : 36} />
  );
  // tail：这一段后面接的分隔（「· 」连到下一段、「· 」连到视频标记、或者什么都不接）
  const renderSeg = (sg: { test?: string; text: string }, key: string, tail: string) => (
    <span key={key} data-test={sg.test}>
      {sg.test === 'row-author'
        ? (hasAuthor
          ? <a className="row-author-link" data-test="row-author-link" href={`#/user/${uid}`} aria-label={`${authorLabel}的主页`}>{sg.text}</a>
          : <span data-test="row-author-plain">{sg.text}</span>)
        : nb(sg.text)}
      {/* 分隔点用不换行空格粘在前一段后面：窄屏折行时它不会落在一行的开头（读图发现） */}
      {tail}
    </span>
  );
  const authorSegs = segs.filter((sg) => sg.test === 'row-author');
  const statSegs = segs.filter((sg) => sg.test !== 'row-author');
  return (
    // 批 6 ③：卡片是阅读面——文字跟着「阅读字号」放大（lib/fontscale.ts）
    <div className={className + ' thread-card' + (boardLabel ? ' has-board' : '')} data-test={testAttr} data-reading=""
      style={{ '--row-indent': `${feed ? 0 : indent}px` } as React.CSSProperties}>
      {pinned ? <span className="pin">置顶</span> : null}
      {!feed && avatar && <span>{avatarEl}</span>}
      <div className="thread-main">
        <a className="card-title row-thread-link" href={`#/thread/${tid}`}>{decodeEntities(t.subject) || decodeEntities(t.title)}</a>
        {des ? <div className="card-sub">{des}</div> : null}
        <div className={'card-meta' + (feed ? ' feed-meta' : '')}>
          {feed ? (
            <>
              {/* 标签和它后面的分隔点包在一起（说明行开头是「标签 ·」，之后是头像和作者） */}
              {boardLabel && <span className="feed-board-inline"><span className="feed-board inline">{boardLabel}</span>{'\u00A0· '}</span>}
              {avatar && <span className="feed-avatar-inline">{avatarEl}</span>}
              {/* 作者后面不接分隔点：作者与统计两组之间只留间距（样式表的 .feed-stats） */}
              {authorSegs.map((sg, i) => renderSeg(sg, `a${i}`, statSegs.length === 0 && videoUrl ? '\u00A0·\u00A0' : ''))}
              {/* 窄屏上说明行要折行时，只在段与段之间折：时间、回复数、阅读数各包成一个不许内部折断的整体（.nb）。
                  这一组是一个整体（inline-block）：这一行放不下就整组挪到下一行，行末不留「·」。
                  作者名不加约束——它可以很长，要允许在自己内部折行 */}
              {statSegs.length > 0 && (
                <span className="feed-stats" data-test="row-stats">
                  {statSegs.map((sg, i) => renderSeg(sg, `s${i}`, i < statSegs.length - 1 ? '\u00A0· ' : videoUrl ? '\u00A0·\u00A0' : ''))}
                </span>
              )}
            </>
          ) : (
            /* 窄屏上说明行要折行时，只在段与段之间折：时间、回复数、阅读数各包成一个不许内部折断的整体（.nb）。
               作者名不加约束——它可以很长，要允许在自己内部折行（读 alpha.21 第二版候选的 375 实网截图发现：「回⏎2」「44 阅⏎读」） */
            segs.map((sg, i) => renderSeg(sg, String(i), i < segs.length - 1 ? '\u00A0· ' : videoUrl ? '\u00A0·\u00A0' : ''))
          )}
          {/* B-05（2026-12-05）：标记并进说明行的片段序列——分隔点把它和前面那一段粘在一起，窄屏要折行时
              「阅读数 · ▶ 视频」一起挪到下一行，不再自己孤零零掉下去（实网 C12：帖 4476616，375 宽） */}
          {videoUrl ? <span className="nb" data-test="row-video" style={{ color: 'var(--accent)' }}>{'▶\u00A0视频'}</span> : null}
        </div>
      </div>
      {shown.length > 0 && (
        <span className={'thread-thumbs' + (shown.length === 1 ? ' is-single' : '')} data-test="row-thumb">
          {shown.map((u, i) => (
            <span key={i} className="thread-thumb">
              <SafeImg srcs={[u]} alt="" loading="lazy" referrerPolicy="no-referrer" />
            </span>
          ))}
          {count > shown.length && <i className="thumb-count">共 {count} 图</i>}
        </span>
      )}
    </div>
  );
}

/** 只认 unix 秒（10 位）的时间戳；别的形态（服务端偶有 7 位的 dateline）不当时间用 */
function timeStamp(v: unknown): unknown {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && /^\d{10}$/.test(v.trim())) return v;
  return '';
}

// ---- 首页信息流的行（批 4，alpha.25）----
// 九路信息流的条目是资讯的形态：pics_arr 里每一项带 url / tburl / video_url，publish_time 是 unix 秒，评论数只有 v3 的条目带。
// 行的样子沿用板块列表那一行（头像、缩略图、视频标记、作者入口——卡片版式不动）：换算成帖子行的字段之后交给 ThreadPreviewCard；
// 链接里没有帖子编号的条目（真资讯文章）照资讯卡画
function feedThreadOf(it: any): any | null {
  const link = typeof it.link === 'string' ? it.link : '';
  const m = link.match(/[?&]tid=(\d+)/);
  if (!m) return null;
  const pics = (Array.isArray(it.pics_arr) ? it.pics_arr : []).filter((p: unknown) => !!p && typeof p === 'object') as any[];
  return {
    tid: m[1],
    subject: it.title,
    // 缩略图用站方给的缩略图地址（tburl），没有就用原图地址
    pics: pics.map((p) => String(p.tburl || p.url || '')).filter((u: string) => u.startsWith('http')),
    video_url: pics.map((p) => p.video_url).find((v: unknown) => typeof v === 'string' && v) || null,
    des: it.des,
    create_time: timeStamp(it.publish_time),
    user_id: it.user_id,
    user_name: it.user_name,
    user_head: it.user && it.user.head,
    reply_count: it.comment_count,
    click: it.click,
  };
}

/** 资讯卡：标题、摘要、来源 · 阅读数 · 时间 · 评论数。本站链（帖 / 板块 / 用户）同窗内跳，真资讯外链才外开；
 *  缺 link 是不可点的卡（BU-01）。[test] 是这一张卡的 data-test（不可点的那一张是 `${test}-no-link`） */
function InfoCard({ it, test }: { it: any; test: string }) {
  const tgt = cardLinkTarget(it.link);
  // 时间优先用时间戳：服务端拼好的 publish_time_str 不带年份（"11-25"），往年的资讯看不出是哪年的
  const infoWho = splitInfoFrom(it.from);
  const infoTime = formatTime(timeStamp(it.publish_time) || it.publish_time_str);
  const inner = (
    <>
      <div className="card-title">{decodeEntities(it.title)}</div>
      {it.des ? <div className="card-sub">{clip(it.des, 80)}</div> : null}
      <div className="card-meta">
        {infoWho.who || it.user_name}{infoWho.views ? <> · <span className="nb">{infoWho.views} 阅读</span></> : null} · <span className="nb">{infoTime}</span> · <span className="nb">评 {formatCount(it.comment_count)}</span>
      </div>
    </>
  );
  if (!tgt) {
    return <div className="card info-card" data-test={`${test}-no-link`}>{inner}</div>;
  }
  return tgt.external
    ? <a className="card info-card" data-test={test} href={tgt.href} target="_blank" rel="noreferrer">{inner}</a>
    : <a className="card info-card" data-test={test} href={tgt.href}>{inner}</a>;
}

// 首次加载期间，上面的区块最多等这么久；超过就照常往下画（网络很慢、某个接口卡住时，不让一个请求压住整页）
const INITIAL_BUDGET_MS = 1500;
// 信息流的骨架一旦画出来，至少显示这么久再换成内容（数据来得很快时不闪一下）
const FEED_MIN_SKELETON_MS = 120;
// 第一次打开没有高度记忆时，信息流那一块的骨架按这么多行画（一页 20 条；行数对不上，骨架换成内容时下面的区块会被推走）
const FEED_FALLBACK_ROWS = 20;
// 第一次打开没有高度记忆时，骨架按这个行距（行高加间距）画：照实测评帖子卡的高度取——桌面 88 像素上下、窄屏 108 像素上下
const feedSkeletonPitch = (): number => (typeof window !== 'undefined' && window.innerWidth < 600 ? 108 : 88);

// 批 5（2027-01-01，审查报告 §三十八）：首页的官方模块（轮播、常用工具、横幅、公告）在 entrypoints/client/focusModules——
// 数据驱动（站点的频道配置），画在分类 chips 与信息流之间。原来信息流下面的「工具」宫格（toolsDefaultGetFour 的四个链接
// 画成 chips）由其中的「常用工具」模块取代（同一份数据、照官方的样子画），这一块随之拿掉。

// R6-02（alpha.24）：聚焦页选的是哪个频道不在地址上。后退 / 前进回到聚焦页时恢复成离开时的那一个——
// 批 4（alpha.25）起是「一级页签 + 它下面的分类」。App 那边会把滚动位置也恢复，只恢复位置不恢复频道，就会落在另一个频道的列表中间。
// 点链接进入聚焦页（进入新页面）时回到缺省，由 App 在换页时调 dropFocusChannel。只在内存里：刷新之后照旧是缺省。
interface FocusSel { tab: string; cat: number }
let savedFocus: FocusSel | null = null;
// 批 4 收尾（审查报告 §二十七 SC-07）：离开这一页时翻到了第几页也记着。此前只记页签和分类——从第 2 页的帖子后退回来，
// 列表从第 1 页重建，页面不够高，滚动位置恢复不了（等 5 秒放弃），人落在第一页的中间
let savedFocusPage = 1;
export function dropFocusChannel(): void { savedFocus = null; savedFocusPage = 1; }

export function FocusPage() {
  const [sel, setSelState] = useState<FocusSel>(() => savedFocus ?? { tab: HOME_TABS[0].key, cat: HOME_TABS[0].feeds[0].cat });
  const setSel = (s: FocusSel): void => { savedFocus = s; setSelState(s); };
  // 每个一级页签最后看的分类：换到别的页签再换回来还是它（与安卓 2.7.0 同一个规矩）
  const lastFeed = useRef<Record<string, number>>({ [sel.tab]: sel.cat });
  // E31-05 修复：累积语义（追加去重），换页签 / 换分类重置游标与列表——
  // 上一版「加载更多」实为替换页 + 换频道继承页码（p2 起步显示假空态）。
  // R3-2（账本 U38）：追加与去重走共用的 useAccumulatedRows。接口按分类选版本（feedEndpoint）。
  // 翻到空页：那一页不接进来、「加载更多」收起，已到的行留在原位（这一列是按键翻页，不像板块列表那样自动退回上一页）
  const [page, setPage] = useState(1);
  // 回来时要接到第几页：离开前翻到的页数，只在挂载时读一次。点链接进来（savedFocus 已清）是 1——不从第 1 页往上接
  const [restoreTo] = useState(() => (savedFocus ? Math.max(1, savedFocusPage) : 1));
  savedFocusPage = page;
  const pickTab = (t: HomeTab): void => {
    const first = t.feeds[0];
    if (t.key === sel.tab || !first) return;
    setPage(1);
    setSel({ tab: t.key, cat: lastFeed.current[t.key] ?? first.cat });
  };
  const pickFeed = (f: HomeFeed): void => {
    if (f.cat === sel.cat) return;
    lastFeed.current[sel.tab] = f.cat;
    setPage(1);
    setSel({ tab: sel.tab, cat: f.cat });
  };
  // 批 5：官方模块（配置 + 各块的内容）。画在分类 chips 与信息流之间（见下面 moduleBox 一段：模块在信息流上面，行与骨架怎么等它）。
  // 没有模块的页签（今日热议、本周最热）立刻算到齐。取数写在信息流、板块树之前：首屏的请求过同一道并发闸（同时最多 3 个），
  // 配置很小、后面的内容要等它回来才发——排在最后就得等前三个都回来（2027-01-02 在 ux_r4_skel 的慢夹具上量到 2.5 秒才发出去）
  const modules = useFocusModules(sel.tab);
  const info = useEndpoint(feedEndpoint(sel.cat), { cat_id: sel.cat, step: 20, p: page });
  const { rows: items, canMore: canLoadMore, appendFailed } = useAccumulatedRows(
    info, (it: any) => String(it.id ?? ''), String(sel.cat), page);
  // 后退 / 前进回来：从第 1 页一路接回离开前的那一页——每一页到了就翻下一页（还在缓存里的当场接上，过期的再取一次）。
  // 某一页取不到就停在那里（底部就地重试）；不满一页就是到头了
  useEffect(() => {
    if (page >= restoreTo || (info.state !== 'Data' && info.state !== 'Stale')) return;
    if (row(info.data).length < PAGE_SIZE) return;
    setPage((v) => (v === page ? page + 1 : v));
  }, [page, restoreTo, info.state, info.data]);
  // 分类行单行可滑（批 4 收尾，SC-11）：选中的分类落到行外时把它滚回这一行的视野里——只滚这一行自己，不动页面
  const chipsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = chipsRef.current;
    const on = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !on) return;
    const b = box.getBoundingClientRect();
    const r = on.getBoundingClientRect();
    const delta = r.left < b.left ? r.left - b.left - 8 : r.right > b.right ? r.right - b.right + 8 : 0;
    if (delta) box.scrollTo({ left: box.scrollLeft + delta });
  }, [sel.tab, sel.cat]);
  useEffect(() => {
    if (info.state === 'Data' || info.state === 'Stale') rememberRows(row(info.data));
  }, [info.data, info.state]);
  // 次级的「资讯」块：分类 7 的引导帖，不带 chips。这一路本来就是「聚焦」下面的一个分类（引导入门），正在看它的时候不重复列
  const guide = useEndpoint(feedEndpoint(GUIDE_CAT), { cat_id: GUIDE_CAT, step: 20, p: 1 });
  const tree = useEndpoint('circleTree');
  const { session } = useSession();
  const auth = session === 'loading' ? null : session.auth;

  // R4-1（账本 U15）：首屏自上而下出现。一块从骨架换成内容时高度会变，它下面如果已经有东西就会被推走
  // （实测：资讯 5 条骨架塌成 1 张卡，下面的内容上移 273 像素）。所以首次加载期间，上面的区块没到齐之前，
  // 下面的先不画。最多等 INITIAL_BUDGET_MS：网络很慢、或某个接口卡住时，下面的照常先出，不让一个请求压住整页。
  // 等到预算用完为止；之后的刷新（换分类、加载更多）不再压着下面的区块。
  const [budgetOver, setBudgetOver] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setBudgetOver(true), INITIAL_BUDGET_MS);
    return () => clearTimeout(t);
  }, []);
  // 首屏的请求都要过一道并发闸（同一时刻最多 3 个，lib/broker）。预算用完之后一律放行，不让一个卡住的请求压住整页。
  const [boardsDone, setBoardsDone] = useState(false);
  const boardsSettled = useCallback(() => setBoardsDone(true), []);
  const unlock = (ok: boolean) => budgetOver || ok;
  // 到齐 = 不再是首次加载中（空了、失败了、离线暂停了都算：它们显示的是一张高度不再变的卡）。
  // 信息流那一路的 infoReady 在下面算——要把骨架的最短显示时间算进去
  const treeReady = tree.state !== 'InitialLoading';
  // 「我的板块」在最上面：登录态下要等它到齐，否则它一出来就把下面整页往下推；游客没有这一块。页签、分类、信息流的骨架看这一个
  const topReady = session !== 'loading' && (!auth || boardsDone);
  // 批 5：行等官方模块到齐（模块画在信息流上面，先出行、后出模块会把整列往下推——R4-1）。按页签各等一回（换到一个没取过模块的
  // 页签，它的行同样等它自己的模块），最多等 INITIAL_BUDGET_MS——模块的接口卡住时行照常先出（那时占着的是模块的骨架，内容晚到
  // 原地换掉）。换页签那一下不带上一页签的「等完了」：state 里记着是哪个页签的。骨架不等内容、只等布局（见下面 moduleBox 一段）
  const [moduleWait, setModuleWait] = useState({ tab: sel.tab, over: false });
  useEffect(() => {
    const t = window.setTimeout(() => setModuleWait({ tab: sel.tab, over: true }), INITIAL_BUDGET_MS);
    return () => clearTimeout(t);
  }, [sel.tab]);
  const modulesReady = modules.settled || (moduleWait.tab === sel.tab && moduleWait.over);
  // 模块的槽位记住上次渲染出来的高度（与下面几块同一个办法）：配置还没回来的时候（再来的时候）槽位先占住，骨架照出。
  // 配置一回来模块栈就照配置画骨架（FocusModules：轮播、横幅按高宽比，工具、公告按行高），内容到了原地换掉——谁也不推谁
  const moduleBox = useRememberedHeight<HTMLDivElement>(`home.modules.${sel.tab}`, modules.settled);
  const moduleSlotKnown = moduleBox.height !== null && moduleBox.height > 0;
  const moduleSlotHeld = !modules.laidOut && moduleSlotKnown;      // 槽位按上次的高度占着（配置还没回来）
  // 信息流的脸（骨架 / 空态 / 错误卡）等模块的布局：配置到了（laidOut）、或槽位的高度记着。配置取不到 / 解析不了时 laidOut 永远是 false、
  // 第一次打开又没有记着的高度——脸就永远不画：信息流空着或失败时整块空白、没有重试（2027-01-02 alpha.31 跑 g_batch 的 H1b 看出来的，
  // 批 V2 起就这样）。模块这一页签落定了（配置与各块都不在首次加载中——含失败）脸照常出；配置卡住时与行同一个预算（1.5 秒）之后也出
  const feedFaceReady = modules.laidOut || moduleSlotKnown || modulesReady;
  // 板块编号 → 名称：信息流每一行标出它来自哪个板块（v2 的条目只带板块编号）；「板块速览」也用它。
  // 上次见过的名字打底（lib/recent 的 knownBoardNames）：板块树还没到的时候行上就标得出所属板块——等树到了才出现的话，
  // 窄屏上说明行要多折一行、下面的行被推走（批 4 的 ux_r4_skel S10 在 375 宽量到 0.0226）。树到了以树为准
  const boardNames = useMemo(() => {
    const out: Record<string, string> = {};
    if (tree.state !== 'InitialLoading') {
      for (const g of row(tree.data)) {
        for (const c of (g.circle_list ?? [])) {
          const fid = String(c.type_value ?? '');
          const name = textOf(c.name);
          if (fid && name && !out[fid]) out[fid] = name;
        }
      }
    }
    for (const [fid, name] of Object.entries(knownBoardNames())) if (!out[fid]) out[fid] = name;
    return out;
  }, [tree.state, tree.data]);
  useEffect(() => {
    if (tree.state !== 'Data' && tree.state !== 'Stale') return;
    rememberBoardNames(boardNames);
  }, [tree.state, boardNames]);
  // 「板块速览」= 最近访问过的板块（R2-1，账本 U07）；一个都没访问过时退回主力讨论板块。
  // 进页面时读一次（板块页在挂载时记账，回到首页就是新的列表）
  const recent = useMemo(() => recentBoards().filter((fid) => boardNames[fid]).slice(0, 8), [boardNames]);
  // 露出过就不再收回：自上而下只决定每一块「第一次什么时候出」。出了以后，哪怕上面的块又回到首次加载
  // （预算用完之前切换了分类），也不把下面的块撤掉——撤掉重挂会丢状态，信息流的缩略图会被再取一遍。
  // setShown 写在渲染里，是 React 认可的「按本次渲染的结果更新本组件状态」的写法：条件成立后立刻重画一次。
  const [shown, setShown] = useState({ top: false, rest: false });
  if (!shown.top && unlock(topReady)) setShown((s) => ({ ...s, top: true }));
  const showTop = shown.top || unlock(topReady);
  // 骨架一旦画出来，至少显示 FEED_MIN_SKELETON_MS 再换成内容（数据来得很快时不闪一下——R2-1，账本 U08）。
  // 挂上来的时候数据就已经在了（缓存还热、从别的页面回来）：骨架从头到尾没画过，不用等。
  // 只在第一次加载上等；之后的换分类、加载更多不压着下面的区块（与退役之前首页流的规矩相同）。
  // 骨架等模块的槽位（批 5）：模块画在它上面，先出骨架、模块后到就是把它推走——配置回来了（栈照配置画骨架）或者槽位的高度记下来了
  // （再来的时候）骨架就出；都没到（第一次打开、配置还在路上）信息流这一块先留白、保住骨架的高度
  const skeletonRef = useRef(false);
  const skelShown = skeletonRef.current || (showTop && feedFaceReady && page === 1 && info.state === 'InitialLoading');
  skeletonRef.current = skelShown;
  const [minShown, setMinShown] = useState(false);
  useEffect(() => {
    if (!skelShown || minShown) return;
    const t = window.setTimeout(() => setMinShown(true), FEED_MIN_SKELETON_MS);
    return () => clearTimeout(t);
  }, [skelShown, minShown]);
  // 信息流这一列画完了没有（第 1 页不再首次加载、骨架也停满了最短时间）。骨架要从画出来起一直停到内容出现：
  // 只写「还在加载」的话，数据一到骨架就撤、内容却要等满最短显示时间，中间有一段既没骨架也没内容的空白
  const infoReady = page !== 1 || (info.state !== 'InitialLoading' && (minShown || !skelShown));
  // 行与下面三块还要等官方模块到齐（批 5）
  const rowsReady = infoReady && modulesReady;
  const restReady = rowsReady && treeReady;
  if (!shown.rest && showTop && unlock(restReady)) setShown((s) => ({ ...s, rest: true }));
  const showRest = showTop && (shown.rest || unlock(restReady));
  // 信息流那一块的骨架照上次的画：条数，加上这一块上次渲染出来的高度（行有高有矮，只按条数画不准）
  const feedSkel = useSkeletonRows(`home.feed.${sel.cat}`,
    info.state === 'Data' || info.state === 'Stale' ? items.length : null, FEED_FALLBACK_ROWS);
  // 只在行画出来之后量（infoReady）：数据到了、骨架的最短显示时间还没停满的那一段里，这一块画的是骨架，
  // 量的不是内容的高度——2026-12-14 就是这样死循环的：那时「加载更多」只看数据到没到，画在骨架下面，
  // 量到「骨架 + 按钮行」→ 记下来当骨架的高度 → 骨架变高 → 再量又多出一行 → 每次提交都设一次状态，
  // 到第 50 次被 React 掐断（Minified React error #185，整页卸掉；一页满 20 条的频道才会碰到）
  const feedSettled = page === 1 && rowsReady && (info.state === 'Data' || info.state === 'Stale' || info.state === 'Empty');
  const feedBox = useRememberedHeight<HTMLDivElement>(`home.feed.${sel.cat}`, feedSettled);
  const feedSkelRows = Math.max(feedSkel, feedBox.height ? Math.ceil(feedBox.height / 100) : 0);
  // 骨架这一块的高度：有高度记忆照记忆的；没有（第一次打开）按行数乘行距——两种都让骨架和内容一样高
  const feedSkelH = feedBox.height ?? feedSkelRows * feedSkeletonPitch();
  // 下面的三块同样记住上次渲染出来的高度，加载期间容器保住这个高度（批 4 收尾时 ux_r4_skel 的 S10 在 375 宽量到还剩 0.02 的偏移：
  // 板块速览的两行骨架换成几行 chips、工具到了才出现、资讯的一行骨架换成卡片——都是它们把再下面的内容推了一下）
  const guideReady = guide.state !== 'InitialLoading';
  const treeBox = useRememberedHeight<HTMLDivElement>('home.tree', treeReady);
  const guideBox = useRememberedHeight<HTMLDivElement>('home.guide', guideReady);
  const tab = HOME_TABS.find((t) => t.key === sel.tab) ?? HOME_TABS[0];
  return (
    <section data-test="focus-page" data-tab={sel.tab} data-cat={sel.cat}>
      {auth && <MyBoards userId={auth.userId} onSettled={boardsSettled} />}
      {showTop && (
        <>
          {/* 一级页签：键盘走得到（button）、读屏有选中态（aria-pressed，同消息页的页签）。单列表的两个页签没有第二行 */}
          <div className="tabrow" role="group" aria-label="首页频道" data-test="home-tabs">
            {HOME_TABS.map((t) => (
              <button key={t.key} type="button" className={'tab' + (t.key === sel.tab ? ' on' : '')}
                data-test={`tab-${t.key}`} aria-pressed={t.key === sel.tab} onClick={() => pickTab(t)}>{t.label}</button>
            ))}
          </div>
          {tab.feeds.length > 1 && (
            <div ref={chipsRef} className="chiprow" role="group" aria-label={`${tab.label}的分类`} data-test="feed-chips" style={{ marginBottom: 10 }}>
              {tab.feeds.map((f) => (
                <button key={f.cat} type="button" data-test={`feed-${f.cat}`} aria-pressed={sel.cat === f.cat}
                  className={'chip' + (sel.cat === f.cat ? ' on' : '')}
                  // 重复点当前分类什么都不做——此前会把列表清空再取一遍（R2-1，账本 U07，工单 13）
                  onClick={() => pickFeed(f)}>{f.label}</button>
              ))}
            </div>
          )}
          {/* 批 5（审查报告 §三十八 38.2）：官方模块——轮播、常用工具、横幅、公告，次序照站点的频道配置；只在官方有模块的页签上
              （聚焦、聚焦NERF）。画在分类 chips 与信息流之间，跟页面一起滚；一块都取不到时这里什么都不画。
              容器在配置还没回来时保住上次的高度（moduleBox）：模块在信息流上面，槽位先占住，下面的骨架不被推走；配置回来之后
              栈照配置画骨架、内容到了原地换掉 */}
          <div ref={moduleBox.ref} data-test="focus-modules-slot"
            className={modules.specs.length > 0 || moduleSlotHeld ? 'focus-modules-slot has-modules' : 'focus-modules-slot'}
            style={{ minHeight: moduleSlotHeld ? moduleBox.height ?? undefined : undefined }}>
            <FocusModules stack={modules.stack} specs={modules.specs} settled={modules.settled} loggedIn={auth !== null} />
          </div>
          {/* 第 1 页由公共状态组件负责（失败不当空、有重试）；追加页失败只给就地重试（R3-2，账本 U37），
              画在已到的行之后——与「加载更多」占同一个位置：人停在底部点了「加载更多」，取不到时看得到它
              （批 4 收尾，SC-06：此前画在列表最上面，视口里什么都没变）。
              容器在首次加载期间保住上次的高度：骨架换成内容时，下面的区块不会被推走。
              infoReady 没到之前（数据到了、骨架的最短显示时间还没停满）照旧画骨架、不画行：中间不留一段空白。
              官方模块的槽位没记下高度时（第一次打开）这一块等模块到齐：留白、保住骨架的高度（批 5） */}
          <div ref={feedBox.ref} data-test="feed-state" style={{ minHeight: rowsReady ? undefined : feedSkelH }}>
            {(page === 1 || info.state === 'OfflinePaused') && feedFaceReady && (
              <StateBlock state={page === 1 && !rowsReady ? 'InitialLoading' : info.state === 'Data' ? 'Data' : info.state}
                fail={info.fail} onRetry={() => { void info.refetch(); modules.refetch(); }} skeletonRows={feedSkelRows}
                skeletonHeight={rowsReady ? null : feedSkelH} />
            )}
            {/* 批 V2（审查报告 §三十四 34.5 B1）：首页的行连成一片——一个容器、行间一条细线，行自己不再是卡（pages.css 的 .feed-list）。
                板块页与搜索结果的行不在这条里（它们带头像列和缩进，照旧是卡片） */}
            {rowsReady && items.length > 0 && (
            <div className="feed-list" data-test="feed-list">
            {items.map((it: any) => {
              const t = feedThreadOf(it);
              if (!t) return <InfoCard key={String(it.id)} it={it} test="feed-info" />;
              // 所属板块：v2 的条目只有板块编号（type_value），v3 的条目另带板块名（forum_name）
              const fid = String(it.type_value ?? '').trim();
              return (
                <ThreadPreviewCard key={String(it.id)} t={t} testAttr="feed-row" avatar
                  boardLabel={(fid && boardNames[fid]) || textOf(it.forum_name) || undefined} />
              );
            })}
            </div>
            )}
            {appendFailed && <AppendRetry page={page} onRetry={() => { void info.refetch(); }} />}
            {/* 回来时还在往上接页（page < restoreTo）不画：接完再出现，中间不闪一下 */}
            {rowsReady && canLoadMore && page >= restoreTo && (
              <div className="chiprow" style={{ justifyContent: 'center' }}>
                <button className="btn" data-test="feed-more" disabled={info.isFetching}
                  onClick={() => setPage((v) => v + 1)}>
                  {info.isFetching ? '加载中…' : '加载更多'}
                </button>
              </div>
            )}
          </div>
        </>
      )}
      {showRest && (
        <>
          <div className="section-title">快捷入口</div>
          <div className="chiprow" data-test="tools">
            {/* G9：原生搜索内链（窄屏 navtools 隐藏——聚焦页是窄屏搜索的可达入口） */}
            <a className="chip" data-test="tools-search" href="#/search">搜索板块/圈子</a>
            {/* 批 4R-a（SL-02）：「论坛导读」「个人中心」的地址带退出标记 sdgweb=1（接管脚本见到就放手）；
                「网页版搜索」是 search.php，接管脚本本来就不接 */}
            {[['论坛导读', webUrl('forum.php', { mod: 'guide', mobile: 2 })],
              ['个人中心', webUrl('home.php', { mod: 'space', do: 'profile', mobile: 2 })],
              ['网页版搜索', 'https://bbs.sdgun.com.cn/search.php?mod=forum&mobile=2']].map(([t, href]) => (
              <a key={t} className="chip" target="_blank" rel="noreferrer" href={href}>{t} ↗</a>
            ))}
          </div>
          <div className="section-title">板块速览 <StateBadge state={tree.state} />
            {recent.length > 0 && <span className="section-note">最近访问</span>}
          </div>
          <div ref={treeBox.ref} style={{ minHeight: treeReady ? undefined : (treeBox.height ?? undefined) }}>
            <StateBlock state={tree.state} fail={tree.fail} onRetry={() => tree.refetch()} skeletonRows={2}
              skeletonHeight={treeReady ? null : treeBox.height} />
            {tree.state !== 'InitialLoading' && (recent.length > 0 ? (
              <div className="chiprow" data-test="board-chips" data-recent="true">
                {recent.map((fid) => (
                  <a key={fid} className="chip" href={`#/board/${fid}`}>{boardNames[fid]}</a>
                ))}
              </div>
            ) : (   // 没有访问记录：退回主力讨论板块（板块树里有的才列）
              <div className="chiprow" data-test="board-chips">
                {HOME_BOARDS.filter((fid) => boardNames[fid]).map((fid) => (
                  <a key={fid} className="chip" href={`#/board/${fid}`}>{boardNames[fid]}</a>
                ))}
              </div>
            ))}
          </div>
          {sel.cat !== GUIDE_CAT && (
            <>
              {/* 次级的「资讯」块（批 4）：分类 7 的引导帖，不带 chips；完整的列表在「聚焦」的「引导入门」分类里 */}
              <div className="section-title">资讯 <StateBadge state={guide.state} /></div>
              <div ref={guideBox.ref} style={{ minHeight: guideReady ? undefined : (guideBox.height ?? undefined) }}>
                <StateBlock state={guide.state} fail={guide.fail} onRetry={() => guide.refetch()} skeletonRows={1}
                  skeletonHeight={guideReady ? null : guideBox.height} />
                {guideReady && row(guide.data).map((it: any) => <InfoCard key={String(it.id)} it={it} test="info-card" />)}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}


export function CommunityPage() {
  const tree = useEndpoint('circleTree');
  return (
    <section>
      <StateBlock state={tree.state} fail={tree.fail} onRetry={() => tree.refetch()} />
      {tree.state !== 'InitialLoading' && row(tree.data).map((g: any) => (
        <div key={g.id} style={{ marginBottom: 18 }}>
          <div className="section-title">{g.name}</div>
          <div className="grid2">
            {g.circle_list.map((c: any) => (
              // 批 6 ①（审查报告 §三十九）：卡整张仍是进板块的链接（读它的套件按 a.board-card 找）；「+ 加入 / 已加入」
              // 是另一个可点的东西，不能放在链接里面——摆在链接外面的包装层上，绝对定位到卡的右侧
              <div key={c.id} className="board-card-wrap">
                <a className="card board-card" href={`#/board/${c.type_value}`}>
                  {c.icon_url
                    ? <SafeImg className="board-icon" srcs={[c.icon_url]} alt="" referrerPolicy="no-referrer"
                        fallbackClassName="board-icon-empty" fallbackLabel={`${c.name || '板块'}图标`}>
                        {(c.name || '?')[0]}
                      </SafeImg>
                    : <span className="board-icon board-icon-empty">{(c.name || '?')[0]}</span>}
                  <div>
                    <div className="card-title">{c.name}</div>
                    {c.des ? <div className="card-sub">{clip(c.des, 60)}</div> : null}
                  </div>
                </a>
                {c.type_value ? <JoinBoardButton fid={String(c.type_value)} circleId={c.id} circle={c} /> : null}
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

// C1-1 排序条：forumView order 参数（值域=forumDetail orders 官方枚举，R-A0 实测；
// 默认 lastpost=官方 Android 同款默认）。切排序=换查询游标：页码回 1、EOF 复位。
// S1/F17：官方七种（api_survey/forumDetail orders 枚举）全量——补「默认」与「热帖 hot」
const ORDERS = [
  { key: 'lastpost', label: '最新回复' },
  { key: 'dateline', label: '发帖时间' },
  { key: 'replies', label: '回复数' },
  { key: 'views', label: '查看数' },
  { key: 'heat', label: '热门度' },
  { key: 'hot', label: '热帖' },
] as const;

// E70-03 分页适配器：响应无 total_page 元数据时不得用 rows<step 推定 EOF——
// 允许试探下一页；空页才结束（endReached；E24-02：内容重复不作 EOF 信号）。
// 切 fid 由 App key 重挂载重置。
const boardStateKey = (fid: string) => `sdg2.boardstate.${fid}`;

function readBoardState(fid: string): { page: number; order: string; type: string } {
  try {
    const raw = sessionStorage.getItem(boardStateKey(fid));
    if (raw) {
      const d = JSON.parse(raw);
      if (Number(d.page) >= 1 && typeof d.order === 'string') {
        // type 是 alpha.24 加的：以前存下的状态里没有它，照旧从「全部」开始
        return { page: Number(d.page), order: d.order, type: typeof d.type === 'string' ? d.type : '' };
      }
    }
  } catch { /* 损坏则回默认 */ }
  return { page: 1, order: 'lastpost', type: '' };
}

/** 板块简介（批 V2，B3）：折成两行；量出来确实溢出才给「展开」，展开后写「收起」。窗口大小变了重量一次 */
function ClampedDesc({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, [text, open]);
  return (
    <>
      <div ref={ref} className="card-sub board-desc" data-test="board-desc" data-open={open ? 'true' : 'false'}
        style={{ marginTop: 6 }}>{text}</div>
      {(overflows || open) && (
        <button type="button" className="btn board-desc-toggle" data-test="board-desc-toggle"
          aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起' : '展开'}</button>
      )}
    </>
  );
}

export function BoardPage({ fid }: { fid: string }) {
  const restored = readBoardState(fid);
  const [page, setPage] = useState(restored.page);
  const [order, setOrder] = useState<string>(restored.order);
  // R6-02（alpha.24）：分类筛选也跟着恢复。回到板块页时排序、页码、滚动位置都会恢复，筛选不恢复的话，
  // 恢复出来的位置落在的是另一个列表（没筛的那一个）的中间
  const [activeType, setActiveType] = useState(restored.type);
  const STEP = 20;
  // R2-1（账本 U07）：记下「最近访问过的板块」——首页「板块速览」显示它们
  useEffect(() => { rememberBoard(fid); }, [fid]);
  // S1/F2：activeType 进请求参数（官方 forumView 支持 typeid——api_survey 在册）+ queryKey
  const q = useEndpoint('forumView',
    { fid, p: page, step: STEP, order, ...(activeType ? { typeid: activeType } : {}) },
    { keepPrev: true });
  // R2-1 板块头卡+分类筛选：forumDetail 提供板块名/图标/今日帖/threadtypes
  const detail = useEndpoint('forumDetail', { fid });
  const dData = (detail.data as any)?.data ?? {};
  const boardIconRaw = String(dData.icon ?? '');
  // S1/F9 头图规范化：http→https + 剥 './' 相对前缀拼根域（实证 icon='http://bbs.sdgun.com.cn/./data/...'）
  const boardIcon = useMemo(() => {
    if (!boardIconRaw) return '';
    try {
      const u = new URL(boardIconRaw.replace(/^https?:\/\/[^/]+\/(\.\/)+/, (m, _g) => m.split('/./')[0] + '/'));
      u.protocol = 'https:';
      return u.toString();
    } catch {
      return boardIconRaw.startsWith('https://') ? boardIconRaw : '';
    }
  }, [boardIconRaw]);
  // S1/F5 统计真字段（实证 fid175：post_today/thread/post；today_num/total_num 服务端无此键——恒不渲染的根因）
  // R2-2（账本 U29）：三个数走统一的计数口径——此前原样输出，头卡写着「帖 659766」，旁边列表里是「万」
  const postToday = formatCount(dData.post_today);
  const threadCount = formatCount(dData.thread);
  const postCount = formatCount(dData.post);
// R1-4（账本 U09）：板块简介（forumDetail 的 des；个别形态在 info 里）
const boardDesc = plainText(String(dData.des ?? dData.info ?? ''));
  // S1/F2 分类三形态归一：数组原样/字符串→空/字典 types={typeid→name}→映射（meta/fd_175 实证）
  const typeChips = useMemo(() => {
    const tt = dData.threadtypes;
    if (Array.isArray(tt)) return tt;
    if (tt && typeof tt === 'object' && tt.types && typeof tt.types === 'object') {
      return Object.entries(tt.types).map(([typeid, name]) => ({ typeid, name: String(name) }));
    }
    return [];
  }, [detail.data]);
  // F2-3 角色可见性：forumDetail.moderators 版主徽章（渲染防御：数组取 name/user_name，
  // 字符串按分隔符拆；不识别形态不渲染——不做权限推断）
  const mods = useMemo(() => {
    const m = dData.moderators;
    if (Array.isArray(m)) {
      return m.map((x: any) => String(x?.name ?? x?.user_name ?? '')).filter(Boolean);
    }
    if (typeof m === 'string' && m.trim()) {
      return m.split(/[,，、;；\s]+/).filter(Boolean);
    }
    return [];
  }, [detail.data]);
  // C1-4 板块名映射：circleTree（5min 暖缓存，与社区页/编辑器共享）派生 fid→name
  const tree = useEndpoint('circleTree');
  // S1/F9 破图回退：头卡图标取不到时退到板块树里的图标（icon_tburl 实证在册）。
  // 回退交给 SafeImg 按候选地址依次尝试——此前在这里手写比较「当前地址是否已是回退地址」，
  // 浏览器给出的是规范化后的绝对地址，和原始字符串形式不同时永远判为不相等，于是不断改回去
  const treeNode = useMemo(
    () => ((tree.data as any)?.list ?? []).flatMap((g: any) => g.circle_list ?? [])
      .find((c: any) => String(c.type_value) === fid),
    [tree.data, fid]);
  const treeIcon = useMemo(() => String(treeNode?.icon_tburl ?? treeNode?.icon_url ?? ''), [treeNode]);
  // S1/F18 板块名双源：forumDetail.name=板块自身元数据（权威），circleTree=回退
  //（实证 fid175：detail「NERF讨论区」vs tree「软弹枪讨论区」）
  const boardName = useMemo(() => {
    const dn = String(dData.name ?? '').trim();
    if (dn) return dn;
    for (const g of (tree.data as any)?.list ?? []) {
      for (const c of g.circle_list ?? []) {
        if (String(c.type_value) === fid) return String(c.name);
      }
    }
    return '';
  }, [tree.data, fid]);
  // R1-3（账本 U10）：板块列表接口不返回总页数。此前显示「第 N / 1 页」、「下一页」恒可点，翻到空页就停在空页上。
  // 改成游标式：只显示「第 N 页」；翻到空页自动退回上一页并提示「已是最后一页」，此后「下一页」禁用、
  // 页面上写着「已经是最后一页了」；翻页后视口回到列表顶部。
  // 「满页才允许往后翻」不成立：首页去掉广告行后会不满页，却还有下一页（g1 套件的真实形态反例）。
  const [lastPage, setLastPage] = useState<number | null>(null);
  const lastNonEmpty = useRef(1);
  const pendingScroll = useRef(false);
  const rowsAll = row(q.data);
  // E24-02 修复：替换页语义（每页独立渲染），去重仅在当前响应内（useMemo 不写 ref）。
  // EOF 判定=响应空列表（非 render 后过滤恰好 0——此前 seenRef 全局消耗导致回上页清空）。
  const rows = useMemo(() => {
    const seen = new Set<string>();
    return rowsAll.filter((t: any) => {
      // P0：广告行（_type=pic_ad，无 tid）不进列表（真实投放期实测）
      if (String(t.tid ?? '') === '' || t.tid === null) return false;
      const k = String(t.tid);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [rowsAll]);
  // R0-4（账本 U03）：列表行里的昵称是明文——顺手记下，之后打开这位作者的资料页时用得上
  useEffect(() => { rememberRows(rowsAll); }, [rowsAll]);
  // 换了板块、排序或分类：探明的末页与待执行的回顶都作废
  useEffect(() => { setLastPage(null); lastNonEmpty.current = 1; pendingScroll.current = false; }, [fid, order, activeType]);
  useEffect(() => {
    if (q.isPending || q.isFetching) return;
    if (q.state !== 'Data' && q.state !== 'Empty') return;
    if (rows.length > 0) {
      lastNonEmpty.current = page;
    } else if (page > 1) {
      const back = lastNonEmpty.current;
      if (page === back + 1) {
        // 顺着往后翻翻到了空页：上一页就是最后一页
        setLastPage(back);
        toast('已是最后一页', 'ok');
      } else {
        // 用页码框跳过去的：只能说明这一页没有，真正的末页在它前面
        toast(`没有第 ${page} 页`, 'info');
      }
      setPage(back);
      return;
    }
    if (pendingScroll.current) {
      pendingScroll.current = false;
      requestAnimationFrame(() => document.querySelector('.thread-row')?.scrollIntoView({ block: 'start' }));
    }
  }, [q.data, q.state, q.isPending, q.isFetching, page]);
  // W3/T3-4：返回状态保留（页码+排序+分类筛选；离开板块后再进恢复现场）
  useEffect(() => {
    try { sessionStorage.setItem(boardStateKey(fid), JSON.stringify({ page, order, type: activeType })); } catch {}
  }, [fid, page, order, activeType]);
  const isPinned = (t: any) => Number(t.is_top) > 0;
  // P0 根治（2026-11-06）：BoardPage 此前挂两个 circleTree 钩（tree 板块名+rtree 目录）
  // ——并发挂载竞态下可双请求（c1 N3 门禁间歇红 3 次）。合并为单钩共享。
  const dirBoards = useMemo(() => {
    const out: { fid: string; name: string }[] = [];
    for (const g of (tree.data as any)?.list ?? []) {
      for (const c of g.circle_list ?? []) {
        if (String(c.type_value) !== fid) out.push({ fid: String(c.type_value), name: c.name });
      }
    }
    return out.slice(0, 10);
  }, [tree.data, fid]);
  // R3-2（账本 U11、U12）：板块页「什么状态下显示什么」集中裁决（lib/boardview.ts）——
  // 列表被拒时整页只留一张卡（没权限：说明 +「用网页版打开」，没登录再加「去登录」；需要登录：「去登录」）；
  // 筛选为空时给空态卡并收起翻页器。
  // 此前各块互不感知：无权限的板块同屏有权限卡、失败卡、可点的下一页、整排分类与排序、发帖按钮。
  const visible = rows.filter((t: any) => !activeType || String(t.typeid ?? '') === activeType);
  const { session } = useSession();
  const view = boardViewState({ list: q.state, listFail: q.fail, detail: detail.state, page,
    rowsOnPage: rows.length, visibleRows: visible.length, filterActive: activeType !== '',
    anonymous: session !== 'loading' && !session.auth,
    atLastPage: lastPage !== null && page >= lastPage });
  // 批 V1-a（审查报告 §二十八.4 第 6 条；SC-10）：复位、返回、键盘选中之后把选中的分类滚回这一行的视野里——
  // 只滚这一行自己，不动页面。375 宽放 19 个分类时内容宽 1481：选到靠后的分类再点「查看全部」，这一行停在原处，
  // 「全部」在视野外左边。分类行等板块信息到了才画出来，所以 deps 里带上分类
  const typeBoxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = typeBoxRef.current;
    const on = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !on) return;
    const b = box.getBoundingClientRect();
    const r = on.getBoundingClientRect();
    const delta = r.left < b.left ? r.left - b.left - 8 : r.right > b.right ? r.right - b.right + 8 : 0;
    if (delta) box.scrollTo({ left: box.scrollLeft + delta });
  }, [activeType, typeChips]);
  // 决策 D5：接口连不上时给一个论坛手机版网页的入口（此前这里写死了 fid=54，不管在哪个板块都打开 54）
  // 地址从 lib/linkmap 的 webUrl 出（自动带退出标记 sdgweb=1；批 4R-a，审查报告 §二十七 SL-02）
  const webHref = webUrl('forum.php', { mod: 'forumdisplay', fid, mobile: 2 });
  return (
    <section>
      <div className="page-header">
        <p className="crumb">
          <a href="#/community">‹ 社区</a>
          <span className="dim" data-test="board-name"> · {boardName || `板块 ${fid}`}</span>
        </p>
        {view.showHead && (boardName || boardIcon) && (
          <div className="board-head" data-test="board-head">
            {(boardIcon || treeIcon) && (
              <SafeImg className="board-head-icon" srcs={[boardIcon, treeIcon]} alt="" referrerPolicy="no-referrer"
                fallbackClassName="board-icon-empty" fallbackLabel={`${boardName || '板块'}图标`}>
                {(boardName || '?')[0]}
              </SafeImg>
            )}
            <div>
              <div className="card-title">{boardName || `板块 ${fid}`}</div>
              {(postToday || threadCount || postCount) && (
                <div className="card-meta" data-test="board-stats">
                  {/* 每一项是一个不许内部折断的整体：窄屏下折行只在两项之间，不会把「帖 461万」拆成「帖 461⏎万」（读 375 实网截图发现） */}
                  {postToday && <span className="nb">{`今日 ${postToday}`}</span>}
                  {postToday && (threadCount || postCount) ? ' · ' : ''}
                  {threadCount && <span className="nb">{`主题 ${threadCount}`}</span>}
                  {threadCount && postCount ? ' · ' : ''}
                  {postCount && <span className="nb">{`帖 ${postCount}`}</span>}
                </div>
              )}
              {/* R1-4（账本 U09）：板块简介——接口下发了才显示，没有就不占行 */}
              {/* 批 V2（审查报告 §三十四 34.5 B3）：长简介折成两行，「展开」看全文——量出来确实溢出才给按钮 */}
              {boardDesc && <ClampedDesc text={boardDesc} />}
              {mods.length > 0 && (
                <div className="card-meta" data-test="board-mods">
                  版主：{mods.slice(0, 5).join(' · ')}{mods.length > 5 ? ' 等' : ''}
                </div>
              )}
            </div>
            {/* 批 6 ①（审查报告 §三十九）：加入 / 退出板块——与社区卡片上是同一个按钮 */}
            <span className="board-head-join">
              <JoinBoardButton fid={fid} circleId={treeNode?.id} circle={treeNode} note="inline" />
            </span>
            {view.showCompose && (
              <a className="btn btn-primary board-head-compose" data-test="compose-entry"
                href={`#/editor?fid=${fid}`}>发帖</a>
            )}
          </div>
        )}
      </div>
      {view.permissionCard && (
        <div className="state-card" data-test="list-denied">
          该板块需要登录或额外权限才能查看帖子列表。
          <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {view.loginEntry && <a className="btn btn-primary" data-test="denied-login" href="#/my">去登录 ›</a>}
            <a className="btn" data-test="open-web" href={webHref} target="_blank" rel="noreferrer">用网页版打开 ↗</a>
          </div>
        </div>
      )}
      {/* S1/F2+F21：板块信息自己没加载出来时的反馈。列表无权限时不再画（整页只留那一张卡） */}
      {view.headNotice && detail.state === 'PermissionDenied' && (
        <div className="state-card" data-test="board-denied">该板块元数据无权查看</div>
      )}
      {view.headNotice && detail.state === 'RetryableError' && (
        <div className="state-card" data-test="detail-error" title={failureHint(detail.fail)}>
          板块信息没能加载：{failureText(detail.fail)}
          <button className="btn" style={{ marginLeft: 8 }} onClick={() => detail.refetch()}>重试</button>
        </div>
      )}
      {/* 批 V1-a（审查报告 §二十八.4 第 5、6 条）：选中的样子由样式表按 aria-pressed 画（浅强调底），内联样式撤掉；
          「全部」也带 aria-pressed——此前它没有，读屏听不出当前选的是不是它 */}
      {view.showFilters && typeChips.length > 0 && (
        <div ref={typeBoxRef} className="chiprow" data-test="type-chips" role="group" aria-label="分类筛选">
          <button data-test="type-all" aria-pressed={activeType === ''}
            className={'chip' + (activeType === '' ? ' on' : '')}
            onClick={() => { setActiveType(''); setPage(1); }}>全部</button>
          {typeChips.map((t: any) => {
            const tid = String(t.typeid ?? '');
            return (
              <button key={tid} data-test={`type-${tid}`} aria-pressed={activeType === tid}
                className={'chip' + (activeType === tid ? ' on' : '')}
                onClick={() => { setActiveType(tid); setPage(1); }}>{t.name ?? tid}</button>
            );
          })}
        </div>
      )}
      {/* 批 V1-a（审查报告 §二十八.4 第 6 条）：排序收成一个入口——一行里写「排序　最新回复 ▾」，按下可选其余几种。
          此前是「排序」标题加六个标签，窄屏上把第一条帖子压到 362 像素才起。
          恢复出来的排序值不在枚举里时（旧状态、手改过的会话存储）入口按默认画，请求照旧用原值 */}
      {view.showSort && (
        <label className="sort-entry" data-test="sort-entry">
          <span className="sort-entry-label" aria-hidden="true">排序</span>
          <select data-test="order-select" aria-label="板块排序"
            value={ORDERS.some((o) => o.key === order) ? order : 'lastpost'}
            onChange={(e) => {
              if (e.target.value === order) return;
              setOrder(e.target.value);
              setPage(1);
            }}>
            {ORDERS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
          <span className="sort-caret" aria-hidden="true">▾</span>
        </label>
      )}
      {view.listNotice && <StateBlock state={q.state} fail={q.fail} onRetry={() => q.refetch()} webUrl={webHref} />}
      {/* 筛选出一个没有内容的分类：此前列表区一片空白、翻页器照旧（账本 U11） */}
      {view.filteredEmpty && (
        <div className="state-card" data-test="filter-empty">
          该分类下暂无帖子
          <button className="btn" data-test="filter-clear" style={{ marginLeft: 8 }}
            onClick={() => { setActiveType(''); setPage(1); }}>查看全部</button>
        </div>
      )}
      {q.state !== 'InitialLoading' && visible
        .map((t: any) => (
          // R1-4（账本 U09）：板块列表行与「TA 的帖子」、热榜共用同一张卡
          <ThreadPreviewCard key={String(t.tid)} t={t} avatar pinned={isPinned(t)} />
        ))}
      {view.showPager && (
      <div className="chiprow" data-test="pager" style={{ justifyContent: 'center', marginTop: 14, alignItems: 'center' }}>
        <button className="btn" disabled={page <= 1} onClick={() => { pendingScroll.current = true; setPage(page - 1); }}>上一页</button>
        {/* R1-3（账本 U10）：接口不返回总页数，只显示「第 N 页」 */}
        <span data-test="pager-text" style={{ color: 'var(--text3)', fontSize: 12 }}>第 {page} 页</span>
        <button className="btn" data-test="next-page" disabled={lastPage !== null && page >= lastPage}
          onClick={() => { pendingScroll.current = true; setPage(page + 1); }}>下一页</button>
        <input className="composer-input pager-input" data-test="page-input" type="number" min={1} placeholder="页码"
          aria-label="跳转到指定页"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const v = Math.max(1, parseInt((e.target as HTMLInputElement).value, 10) || 1);
              pendingScroll.current = true;
              setPage(v);
            }
          }} />
      </div>
      )}
      {view.showNoMore && <div className="state-card" data-test="no-more">已经是最后一页了</div>}
      {dirBoards.length > 0 && (
        <aside className="board-dir" data-test="board-dir" aria-label="其他板块">
          <div className="section-title">其他板块</div>
          <div className="chiprow">
            {dirBoards.map((b) => (
              <a key={b.fid} className="chip" href={`#/board/${b.fid}`}>{b.name}</a>
            ))}
          </div>
        </aside>
      )}
    </section>
  );
}
