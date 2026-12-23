// G3/M6-A 消息真实路由：游客=登录提示；登录态=通知摘要+会话组列表+详情面板。
// C4-4：详情面板接 userMessageList 会话历史（静态取证；read-may-mutate 如实披露）。
// B-02（2026-12-05）：#/messages/<uid> 直接开与这个人的会话（资料页「发消息」进来）——
// 此前详情面板只能从会话列表的行进入，没给这个人发过消息就没有入口。
import { Fragment, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useEndpoint } from '../../lib/queries';
import { AppendRetry, StateBlock, StateBadge } from './StateBlock';
import { useAccumulatedRows } from '../../lib/append';
import { useSession } from '../../lib/session';
import { runMutation, type MutationState } from '../../lib/mutation';
import { Avatar } from './Avatar';
import { formatTime, clip, decodeEntities } from '../../lib/format';
import { cardLinkTarget } from '../../lib/linkmap';
import { knownName } from '../../lib/names';

/* eslint-disable @typescript-eslint/no-explicit-any */

// 批 4 收尾（审查报告 §二十七 SC-01）：没发出去的草稿按会话分开记，只在内存里。此前草稿是详情面板自己的状态，
// 面板跟着「打开的是谁」换对象、不重建：在甲的会话里写了字、换到乙，输入框里还是甲的那段，点发送就发给了乙
const msgDrafts = new Map<string, string>();

// 批 V1-a：气泡按「同一天的连续同一个人」分组用的时间读法。只认 10 位的 unix 秒（楼层与消息的 dateline 形态），
// 别的形态不分组、气泡里也不写时间
function msgDayKey(v: unknown): string {
  if (typeof v !== 'number' && !(typeof v === 'string' && /^\d{10}$/.test(v.trim()))) return '';
  const d = new Date(Number(v) * 1000);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}
/** 日期那一行：今天 / 昨天 / 几月几日（不是今年的带年份） */
function msgDayLabel(v: unknown, now = Date.now()): string {
  const d = new Date(Number(v) * 1000);
  const t = new Date(now);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(t) - start(d)) / 86_400_000);
  if (diff === 0) return '今天';
  if (diff === 1) return '昨天';
  const md = `${d.getMonth() + 1}月${d.getDate()}日`;
  return d.getFullYear() === t.getFullYear() ? md : `${d.getFullYear()}年${md}`;
}
function msgClock(v: unknown): string {
  const d = new Date(Number(v) * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// C4-4 会话历史（userMessageList，静态取证 LetterChatActivity：参数 uid+page）。
// peer uid 键名以真实分组行形态为准前取三兜底；read-may-mutate 披露在面板内。
function MsgHistory({ peer, myId }: { peer: any; myId: string }) {
  const qc = useQueryClient();
  // R1/E28-05：peerUid 必须来自会话行的用户 id 字段——缺 uid 不发请求
  //（不得把会话 id 当用户 id），显式受限态
  const uid = String(peer.uid ?? peer.user_id ?? '');
  const hasTarget = uid !== '';
  // R3-4 发送（合成全态：真实端点 userMessageSendMsg，agent 只走 override 夹具）
  const [sendText, setSendTextState] = useState(() => msgDrafts.get(uid) ?? '');
  const setSendText = (v: string): void => { msgDrafts.set(uid, v); setSendTextState(v); };
  const [sendPhase, setSendPhase] = useState<MutationState | 'idle'>('idle');
  const [sendMsg, setSendMsg] = useState('');
  // R3-1 分页化：累积+去重，20/页。追加与去重走共用的 useAccumulatedRows（R3-2，账本 U38）；
  // 换了会话对象从第 1 页重新来（此前页码会沿用上一个会话的）
  const [page, setPage] = useState(1);
  const q = useEndpoint('userMessageList', { uid, p: page }, { enabled: hasTarget });
  useEffect(() => { setPage(1); }, [uid]);
  const { rows, canMore, appendFailed } = useAccumulatedRows(q, (m: any) => String(m.mid ?? m.id ?? ''), uid, page);
  const msgs = rows.filter((m: any) => String(m.content ?? '').trim());
  const sameRun = (a: any, b: any): boolean => !!a && !!b && String(a.uid) === String(b.uid)
    && msgDayKey(a.dateline) === msgDayKey(b.dateline);
  return (
    <div data-test="msg-history" className="msg-history">
      {/* 批 V1-a（审查报告 §二十八.4 第 3 条）：这句说明挪到历史列表的最上面——打开一个会话就看得见，不用滚到底；
          措辞去掉内部用语，意思不变（可能触发站方的已读上报） */}
      {hasTarget && (
        <p className="page-sub" data-test="msg-read-note" style={{ margin: '0 0 var(--sp-2)' }}>
          打开会话后可能触发站方已读上报。
        </p>
      )}
      {/* 批 V1-a：会话详情是一栏三段——收件人在详情头（外面那张卡）、历史区自己滚（.msg-scroll）、输入区贴着这一栏的底。
          此前整页跟着滚，20 条消息时输入框在 2152 像素以下才看得到 */}
      <div className="msg-scroll" data-test="msg-scroll">
      {!hasTarget && (
        <div className="state-card" data-test="msg-history-unsupported">
          该会话缺少用户标识，暂不支持查看历史（已阻止无目标请求）。
        </div>
      )}
      {/* 第 1 页由公共状态组件负责；追加页失败只给就地重试。空态时跳过它——页面自有空态卡即终态 */}
      {hasTarget && (page === 1 || q.state === 'OfflinePaused') && q.state !== 'Empty' && (
        <StateBlock state={q.state} fail={q.fail} onRetry={() => q.refetch()} skeletonRows={2} />
      )}
      {hasTarget && appendFailed && <AppendRetry page={page} onRetry={() => { void q.refetch(); }} />}
      {hasTarget && q.state === 'Empty' && page === 1 && (
        <div className="state-card" data-test="msg-history-empty">无更多历史消息</div>
      )}
      {hasTarget && canMore && (
        <div className="chiprow" style={{ justifyContent: 'center' }}>
          <button className="btn" data-test="msg-more" disabled={q.isFetching}
            onClick={() => setPage((v) => v + 1)}>
            {q.isFetching ? '加载中…' : '加载更多'}
          </button>
        </div>
      )}
      {/* 批 V1-a：连续同一个人的消息只在第一组写名字；换了一天在前面单起一行日期（.msg-day），气泡里只写时分。
          此前每条都重复名字、日期和气泡框 */}
      {hasTarget && msgs.map((m: any, i: number) => {
        const mine = String(m.uid) === myId;
        const day = msgDayKey(m.dateline);
        const first = !sameRun(msgs[i - 1], m);
        const last = !sameRun(m, msgs[i + 1]);
        const prevDay = i > 0 ? msgDayKey(msgs[i - 1].dateline) : null;
        return (
          <Fragment key={String(m.mid ?? i)}>
            {day && day !== prevDay && <div className="msg-day" data-test="msg-day">{msgDayLabel(m.dateline)}</div>}
            <div data-test="msg-row"
              className={'msg-bubble-row' + (mine ? ' mine' : '') + (first ? ' first' : '') + (last ? ' last' : '')}>
              <div className="msg-bubble">
                {!mine && first && (
                  <div className="msg-name" data-test="msg-name">
                    <strong>{String(m.name ?? peer.name ?? uid)}</strong>
                  </div>
                )}
                <div className="msg-text">{String(m.content ?? '')}</div>
                {m.dateline ? (
                  <div className="msg-time" data-test="msg-time">{msgClock(m.dateline)}</div>
                ) : null}
              </div>
            </div>
          </Fragment>
        );
      })}
      </div>
      {hasTarget && (
        // 批 V1-a（§二十八.4 第 3 条）：输入区收成「输入框 + 发送」一行加一行小字——此前是标签、输入框、按钮行、提示
        // 四段摞着，高 211 像素，把历史区挤得很矮。标签只给读屏（占位文字写给眼睛）
        <div className="composer msg-composer" data-test="msg-send" style={{ marginTop: 12 }}>
          <label className="composer-label" htmlFor="msg-send-input"
            style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' }}>发送私信</label>
          <div className="msg-send-row">
            <textarea id="msg-send-input" className="composer-area" data-test="msg-send-input" value={sendText}
              placeholder="写一句私信" style={{ minHeight: 44 }}
              disabled={sendPhase === 'Submitting'}
              onChange={(e) => { setSendText(e.target.value); }} />
            <button className="btn btn-primary" data-test="msg-send-btn"
              disabled={sendPhase === 'Submitting' || !sendText.trim()}
              onClick={async () => {
                if (sendPhase === 'Submitting' || !sendText.trim()) return;
                setSendPhase('Submitting');
                const r = await runMutation({
                  endpointId: 'userMessageSendMsg',
                  params: { uid, content: sendText },
                  timeoutMs: 15000,
                });
                setSendPhase(r.state);
                setSendMsg(r.msg ?? '');
                if (r.state === 'Confirmed') {
                  setSendText('');
                  setTimeout(() => setSendPhase('idle'), 2000);
                  // R4-02（alpha.24）：发出去了就把历史重取一遍——回到第 1 页并让会话历史的查询失效，
                  // 刚发的这条才会出现在气泡流里；会话列表的「最近一句」跟着失效重取。
                  // 此前只清输入框、显示「已发送 ✓」，气泡里没有这条，列表里还是旧的。
                  setPage(1);
                  void qc.invalidateQueries({ queryKey: ['userMessageList'] });
                  void qc.invalidateQueries({ queryKey: ['userMessageGroupList'] });
                }
              }}>
              {sendPhase === 'Submitting' ? '发送中…' : '发送'}
            </button>
          </div>
          <div className="msg-send-note">
            {sendPhase === 'Confirmed' && (
              <span data-test="msg-send-ok" style={{ fontSize: 13, color: 'var(--accent)' }}>已发送 ✓</span>
            )}
            {sendPhase === 'OutcomeUnknown' && (
              <span data-test="msg-send-unknown" style={{ fontSize: 12.5, color: 'var(--accent)' }}>
                {sendMsg || '结果未知，请勿重复发送'}
              </span>
            )}
            {sendPhase === 'Rejected' && (
              <span data-test="msg-send-rej" style={{ fontSize: 12.5, color: 'var(--text3)' }}>{sendMsg}</span>
            )}
            <span className="page-sub">点「发送」即以你的账号真实私信对方。</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function MessagesPage({ peerUid }: { peerUid?: string }) {
  // W1/E28-01：身份走 SessionProvider（onChanged 跨标签广播），不再单次读取
  const { session } = useSession();
  const auth = session === 'loading' ? 'loading' : session.auth;

  if (auth === 'loading') return <p style={{ color: 'var(--text3)' }}>…</p>;
  if (!auth) {
    return (
      <div data-test="messages-guest">
        <div className="state-card" data-test="messages-guest-prompt">
          消息需登录后查看。
          <div style={{ marginTop: 10 }}>
            <a className="btn" href="#/my" data-test="messages-goto-login">前往登录 ›</a>
          </div>
        </div>
      </div>
    );
  }
  return <MessagesAuthed peerUid={peerUid} />;
}

function MessagesAuthed({ peerUid }: { peerUid?: string }) {
  const { session } = useSession();
  const myId = session === 'loading' ? '' : String(session.auth?.userId ?? '');
  const [tab, setTab] = useState<'msg' | 'notify'>('msg');
  // B-02：带着编号进来时直接开与这个人的会话。会话列表里可能还没有这一行（没聊过），所以对象按编号造一个——
  // 历史面板只认编号；名字取会话列表里的行、这个标签里见过的昵称、都没有就只剩编号
  const [openGroup, setOpenGroup] = useState<any | null>(() => (peerUid ? { uid: peerUid } : null));
  const pendingGroup = useRef<any | null>(null);
  useEffect(() => {
    setOpenGroup(peerUid ? { uid: peerUid } : pendingGroup.current);
    pendingGroup.current = null;
  }, [peerUid]);
  const [openCat, setOpenCat] = useState<string | null>(null); // R4/WP6 通知分类入口
  const msg = useEndpoint(tab === 'msg' ? 'userMessageGroupList' : 'userNotifyIndex',
    tab === 'msg' ? { p: 1 } : {});
  const items = (msg.data as any)?.list ?? [];
  const notify = (msg.data as any)?.data ?? null;
  // 地址上带着编号、而用户在列表里点了别的会话（或按了返回列表）：先把选择存下来，
  // 地址改回不带编号的页签，上面那个 effect 读到编号变了再把它打开
  function leavePeer(next: any | null) {
    if (!peerUid) { setOpenGroup(next); return; }
    pendingGroup.current = next;
    location.hash = '#/messages';
  }
  // 会话列表里有这个人的那一行时，名字、头像、最近一句都以它为准（带着编号进来时对象只有编号）
  const peerKey = openGroup ? String(openGroup.uid ?? openGroup.user_id ?? '') : '';
  const shown = (peerKey ? items.find((m: any) => String(m.uid ?? m.user_id ?? '') === peerKey) : undefined) ?? openGroup;
  const openName = shown ? knownName(shown.uid ?? shown.user_id) : '';
  const openTitle = shown
    ? String(shown.name || shown.title || shown.user_name || openName || '(会话)')
    : '';
  // 历史面板里对方气泡上的名字：会话行带的名字，其次是这个标签里见过的昵称
  const openPeer = { ...shown, name: shown?.name || openName || undefined };

  return (
    <div data-test="messages-authed" data-tab={tab} data-peer={peerUid ?? undefined}>
      {/* R4-10（alpha.24）：页签带选中语义——原来只靠底色和边框色表达，读屏听不出当前在哪一页 */}
      <div className="chiprow">
        <button className={'btn' + (tab === 'msg' ? ' on' : '')} data-test="tab-msg"
          aria-pressed={tab === 'msg'}
          style={tab === 'msg' ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : {}}
          onClick={() => { setTab('msg'); leavePeer(null); }}>消息</button>
        <button className={'btn' + (tab === 'notify' ? ' on' : '')} data-test="tab-notify"
          aria-pressed={tab === 'notify'}
          style={tab === 'notify' ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : {}}
          onClick={() => { setTab('notify'); leavePeer(null); }}>通知</button>
      </div>
      {/* NA1/XV-2：Empty 态跳过全局 StateBlock——页面自有「暂无消息会话」卡即终态，
          两者并存=空态双卡堆叠（E31-04 家族第三次，wp6 NA1 反例在册） */}
      {msg.state !== 'Empty' && (
        <StateBlock state={msg.state} fail={msg.fail} onRetry={() => msg.refetch()} skeletonRows={3} />
      )}

      {tab === 'msg' && msg.state === 'Empty' && !openGroup && (
        <div className="state-card" data-test="empty">暂无消息会话</div>
      )}
      {/* N-B2：宽屏双栏列容器（CSS grid ≥1024；窄屏顺序流） */}
      {tab === 'msg' && <div data-test="msg-list-col"
        style={openGroup ? undefined : undefined}
        className={openGroup ? 'msg-list-col has-detail' : 'msg-list-col'}>
      {/* §十四 后续项（alpha.24）：带着编号进来而会话列表是空的——左栏原来是一片空白，给一张卡 */}
      {msg.state === 'Empty' && openGroup && (
        <div className="state-card" data-test="list-empty-with-peer">暂无其他会话</div>
      )}
      {tab === 'msg' && items.map((m: any) => {
        // 打开的那个会话在左栏标出来（批 4 收尾，SC-01）：读屏有 aria-current，看得见的是强调色边框——
        // 此前几行长得一模一样，分不清右栏的会话属于哪一个
        const mUid = String(m.uid ?? m.user_id ?? '');
        const isOpen = mUid !== '' && mUid === peerKey;
        return (
          <button key={String(m.id)} className={'card msg-group' + (isOpen ? ' on' : '')} data-test="msg-group"
            aria-current={isOpen ? 'true' : undefined}
            style={isOpen ? { borderColor: 'var(--accent)' } : undefined}
            onClick={() => leavePeer(m)}>
            <Avatar src={m.user_head ?? m.head} name={m.name ?? m.title ?? m.user_name} size={40} />
            <span className="msg-main">
              <span className="card-title">{m.name ?? m.title ?? m.user_name ?? '(会话)'}</span>
              {m.last_summary ?? m.content ? (
                <span className="card-sub">{clip(m.last_summary ?? m.content, 60)}</span>
              ) : null}
            </span>
            {m.time ? <span className="card-meta">{formatTime(m.time)}</span> : null}
          </button>
        );
      })}
      </div>}
      {tab === 'msg' && openGroup && (
        <div data-test="msg-detail-col">
        <div className="card" data-test="msg-detail">
          <div className="card-meta">
            <button className="btn" data-test="detail-back"
              onClick={() => leavePeer(null)}>‹ 返回列表</button>
          </div>
          <div className="card-title" style={{ marginTop: 8 }} data-test="msg-peer-title">
            {openTitle}
          </div>
          {shown.last_summary ?? shown.content ? (
            <div className="card-sub">{String(shown.last_summary ?? shown.content ?? '')}</div>
          ) : null}
          {/* 按会话重建（SC-01）：换了人会话，面板里的草稿、发送状态、页码都从这个人自己的来 */}
          <MsgHistory key={peerKey} peer={openPeer} myId={myId} />
        </div>
        </div>
      )}

      {tab === 'notify' && msg.state !== 'InitialLoading' && notify && (
        <>
          {/* R4-4（账本 U43）：通知页签也走「左列表 + 右内容」——分类入口留左栏，通知历史放右栏。
              此前两者是同一个子元素，全挤在左栏 380 像素里、右边整片空白（F24 的同族：网格子元素各归其位）。
              窄屏是顺序流，顺序和以前一样：分类在前、历史在后 */}
          <div data-test="notify-summary" className="notify-summary">
            {(() => {
              // R4/WP6（BU-04）：分类入口（code=jadx ConversationFragment 实证：
              // at=@我的/focus=关注/applaud=点赞/comment=评论）
              // S2/F10：摘要 v1 没有分类计数——原先每张卡右侧写「—」。批 V1-a（§二十八.4 第 3 条）：不写计数，
              // 四个分类收成一行紧凑的分段（宽屏在左栏竖排）；选中的带强调色描边和 aria-current（R4-4）
              const cats: [string, string][] = [['at', '@我的'], ['focus', '关注'], ['applaud', '点赞'], ['comment', '评论']];
              return (
                <div className="notify-cats" role="group" aria-label="通知分类">
                  {cats.map(([code, label]) => (
                    <button key={code} type="button" className={'notify-cat' + (openCat === code ? ' on' : '')}
                      data-test={`notify-cat-${code}`}
                      aria-current={openCat === code ? 'true' : undefined}
                      onClick={() => setOpenCat(code)}>{label}</button>
                  ))}
                </div>
              );
            })()}
            {notify.service ? (
              <div className="card notify-service">
                <div className="card-title">{String(notify.service.name ?? '官方客服')}</div>
                <div className="card-sub">{String(notify.service.content ?? '')}</div>
              </div>
            ) : null}
          </div>
          <div data-test="notify-detail-col" style={{ minWidth: 0 }}>
            <NotifyHistory cat={openCat} onClose={() => setOpenCat(null)} />
          </div>
        </>
      )}
    </div>
  );
}

// C4-1/R4-WP6 通知历史：分类驱动（code=入口选择；read-may-mutate 披露不变）。
function NotifyHistory({ cat, onClose }: { cat: string | null; onClose: () => void }) {
  // R3-2（账本 U38）：追加与去重走共用的 useAccumulatedRows；切分类重置游标与列表
  const [page, setPage] = useState(1);
  const q = useEndpoint('notifyList', { code: cat ?? '', p: page }, { enabled: cat !== null });
  useEffect(() => { setPage(1); }, [cat]);
  const { rows, canMore, appendFailed } = useAccumulatedRows(
    q, (n: any) => String(n.id ?? n.notifyId ?? ''), cat ?? '', page);
  if (cat === null) {
    return (
      // 引导语不写「上方」：宽屏时分类在左边，不在上方（账本 U43）
      <div data-test="notify-history" className="notify-history">
        <div className="state-card" data-test="notify-history-gated">
          选一个分类（@我的 / 关注 / 点赞 / 评论），这里显示对应的通知历史。
        </div>
      </div>
    );
  }
  return (
    <div data-test="notify-history" className="notify-history">
      <h2 style={{ fontSize: 15, color: 'var(--text2)', margin: '0 0 8px' }}>
        通知历史（{({at:'@我的',focus:'关注',applaud:'点赞',comment:'评论'})[cat] ?? cat}）<StateBadge state={q.state} />
        <button className="btn" data-test="notify-cat-back" style={{ marginLeft: 10, padding: '2px 10px' }}
          onClick={onClose}>‹ 返回分类</button>
      </h2>
      {/* 批 V1-a（§二十八.4 第 3 条）：说明放在标题下面第一眼的位置，去掉内部用语 */}
      <p className="page-sub" data-test="notify-read-note" style={{ margin: '0 0 var(--sp-2)' }}>
        打开通知列表可能触发站方已读上报。
      </p>
      {/* 空的分类只留页面自己的空态卡（账本 U39：此前「暂无内容」和「该分类暂无通知」叠在一起）；
          追加页失败只给就地重试 */}
      {(page === 1 || q.state === 'OfflinePaused') && q.state !== 'Empty' && (
        <StateBlock state={q.state} fail={q.fail} onRetry={() => q.refetch()} skeletonRows={2} />
      )}
      {q.state === 'Empty' && page === 1 && (
        <div className="state-card" data-test="notify-history-empty">该分类暂无通知</div>
      )}
      {appendFailed && <AppendRetry page={page} onRetry={() => { void q.refetch(); }} />}
      {rows.map((n, i) => {
        // F3-2/F3-3 目标导航 + R4-03（alpha.24）：link 过统一链接闸（cardLinkTarget）——站内可映射→客户端路由；
        // 站外 http(s)→外开；javascript:、data:、相对路径、没有 link→不可点（此前只判空，原样放进 href）
        const tgt = cardLinkTarget(n.link);
        const inner = (
          <>
            <div className="card-title">{decodeEntities(n.title) || '(通知)'}</div>
            {n.content ? <div className="card-sub">{clip(n.content, 80)}</div> : null}
            <div className="card-meta">{String(n.time ?? '')}</div>
          </>
        );
        return tgt
          ? <a key={String(n.id ?? n.notifyId ?? i)} className="card" data-test="notify-row"
              href={tgt.href} {...(tgt.external ? { target: '_blank', rel: 'noreferrer' } : {})}>{inner}</a>
          : <div key={String(n.id ?? n.notifyId ?? i)} className="card" data-test="notify-row">{inner}</div>;
      })}
      {canMore && (
        <div className="chiprow" style={{ justifyContent: 'center' }}>
          <button className="btn" data-test="notify-more" disabled={q.isFetching}
            onClick={() => setPage((v) => v + 1)}>加载更多</button>
        </div>
      )}
    </div>
  );
}
