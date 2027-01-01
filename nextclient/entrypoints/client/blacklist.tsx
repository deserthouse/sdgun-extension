// 批 6 ④（审查报告 §四十一）：拉黑 / 解除拉黑。官方 UserHomeActivity：他人主页「…」菜单里的「拉黑」→ 确认 → POST blackAdd
// 表单 black_id；BlackListActivity：「黑名单」页（从隐私设置进）GET blacks 整份取（p=1、step=1000），每行「解除拉黑」→ 确认 →
// POST blackDelete 表单 black_id。资料数据里没有「是否已拉黑」的字段——已拉黑与否从名单里读（官方把整份名单记在本机，这里走查询缓存）。
// 乐观与锁的规矩同关注 / 加入板块（thread.tsx 的 useMutationRun）：点了先换样子，驳回换回去并写一句；结果未知锁住、不自动重发。
// 两处确认都写在页内（官方是对话框）。写面只对假服务测过，真实写入由用户本人执行。
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useEndpoint } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { Avatar } from './Avatar';
import { StateBlock } from './StateBlock';
import { toast } from './toast';
import { useMutationRun } from './thread';

export const BLACK_TEXT = {
  block: '拉黑',
  blocked: '已拉黑',
  submitting: '提交中…',
  confirmTitle: '拉黑这个用户？',
  // 官方的原话（UserHomeActivity.showHint）
  confirmBody: '拉黑用户后，ta将不能和你聊天、不能评论你的主题、不能访问你的主页',
  confirmOk: '继续拉黑',
  confirmCancel: '取消',
  blockedToast: '已加入黑名单',
  unblockedToast: '已移出黑名单',
  unblock: '解除拉黑',
  unblockBody: '解除后，对方可以再评论你、访问你的主页',
  unblockOk: '确定解除',
  guestTitle: '登录后可拉黑（真实写入由你的账号执行）',
  blockedTitle: '在黑名单里，点此管理',
  blockFailed: '没能拉黑',
  unblockFailed: '没能解除',
  unknown: '结果未知——刷新后确认，不要重复提交',
  empty: '还没有拉黑任何人',
  guest: '黑名单需登录后使用。',
} as const;

type Row = { user_id?: unknown; name?: unknown; head?: unknown; [k: string]: unknown };

function rowId(r: Row): string {
  const v = r?.user_id;
  return v === undefined || v === null ? '' : String(v);
}

/** 名单的每一行（应答里的 list；不是数组 = 空） */
export function blackRowsOf(data: unknown): Row[] {
  const list = (data as { list?: unknown } | null)?.list;
  return Array.isArray(list) ? (list as Row[]).filter((r) => r && rowId(r) !== '') : [];
}

/** 名单里每个用户的编号 */
export function blackIdsOf(data: unknown): Set<string> {
  return new Set(blackRowsOf(data).map(rowId));
}

/** 成功之后改名单的缓存：拉黑 = 把这个人放进去（只有编号与名字时就这么画），解除 = 拿掉。纯函数——套件里拿它核，页面上不直接调 */
export function patchBlacklist(data: unknown, uid: string, row: Row | null, blocked: boolean): unknown {
  const base = data && typeof data === 'object' ? { ...(data as Record<string, unknown>) } : {};
  const rest = blackRowsOf(data).filter((r) => rowId(r) !== uid);
  return { ...base, list: blocked ? [...rest, row ?? { user_id: uid }] : rest };
}

/** 登录态下读整份名单（与黑名单页同一个查询键，缓存共用）；游客不发请求、恒为空 */
export function useBlacklist(enabled: boolean) {
  const { session } = useSession();
  const authed = session !== 'loading' && session.auth !== null;
  const q = useEndpoint('blacks', { p: 1, step: 1000 }, { enabled: enabled && authed });
  const data = q.data;
  const ids = useMemo(() => blackIdsOf(data), [data]);
  // 名单还在路上（离线暂停也算）：这会儿「在不在名单里」还不知道
  const loading = q.state === 'InitialLoading' || q.state === 'OfflinePaused';
  return { q, ids, authed, loading };
}

/**
 * 他人主页的「拉黑」：已在名单里的画成「已拉黑」（点了去黑名单页）；游客画成去登录的链接。
 * 确认框贴着按钮；[name] 成功之后写进名单缓存用（行上画的就是它）。
 */
export function BlockUserButton({ uid, name }: { uid: string; name: string }) {
  const { ids, authed, loading } = useBlacklist(true);
  const qc = useQueryClient();
  const { phase, msg, run } = useMutationRun();
  const [confirming, setConfirming] = useState(false);
  const [opt, setOpt] = useState<boolean | null>(null); // 乐观：点了先当拉黑成功
  const blocked = opt ?? ids.has(uid);
  // 名单还没到的时候不认点击（这会儿画的是「拉黑」，其实可能已经在名单里）
  const locked = phase === 'Submitting' || phase === 'OutcomeUnknown' || (!blocked && loading);
  async function doBlock() {
    setConfirming(false);
    setOpt(true);
    const st = await run('blackAdd', { black_id: uid }, () => setOpt(null));
    if (st === 'Rejected') return;      // 驳回：乐观值已撤掉，下面写站方的理由
    if (st !== 'Confirmed') return;     // 结果未知：乐观的样子留着、锁着
    qc.setQueriesData({ queryKey: ['blacks'] }, (old) => patchBlacklist(old, uid, { user_id: uid, name }, true));
    setOpt(null);
    toast(BLACK_TEXT.blockedToast, 'ok');
  }
  if (!authed) return <a className="btn" data-test="block-user" href="#/my" title={BLACK_TEXT.guestTitle}>{BLACK_TEXT.block}</a>;
  if (blocked) {
    return <a className="btn" data-test="block-user" data-state="blocked" href="#/blacklist" title={BLACK_TEXT.blockedTitle}>{BLACK_TEXT.blocked}</a>;
  }
  const line = phase === 'Rejected' ? (msg || BLACK_TEXT.blockFailed)
    : phase === 'OutcomeUnknown' ? (msg || BLACK_TEXT.unknown) : '';
  return (
    <span className="block-user" data-test="block-wrap" data-phase={phase}>
      <button type="button" className="btn" data-test="block-user" data-state="idle" disabled={locked}
        onClick={() => setConfirming(true)}>{phase === 'Submitting' ? BLACK_TEXT.submitting : BLACK_TEXT.block}</button>
      {confirming && (
        <div className="block-pop confirm-box" data-test="block-confirm" role="alertdialog" aria-labelledby="block-confirm-title">
          <div className="confirm-title" id="block-confirm-title">{BLACK_TEXT.confirmTitle}</div>
          <p className="confirm-body">{BLACK_TEXT.confirmBody}</p>
          <div className="confirm-actions">
            <button type="button" className="btn btn-primary" data-test="block-confirm-ok" onClick={doBlock}>{BLACK_TEXT.confirmOk}</button>
            <button type="button" className="btn" data-test="block-confirm-cancel" onClick={() => setConfirming(false)}>{BLACK_TEXT.confirmCancel}</button>
          </div>
        </div>
      )}
      {line && <span className="block-pop block-msg" data-test="block-msg" role="status">{line}</span>}
    </span>
  );
}

/** 黑名单页：游客 = 「需登录」那张卡（不取）；登录 = 整份名单，每行可解除 */
export function BlacklistPage() {
  const { session } = useSession();
  if (session === 'loading') return <p style={{ color: 'var(--text3)' }}>…</p>;
  if (!session.auth) {
    return (
      <div className="state-card" data-test="blacklist-guest">
        {BLACK_TEXT.guest}
        <div style={{ marginTop: 10 }}><a className="btn" href="#/my">前往登录 ›</a></div>
      </div>
    );
  }
  return <BlacklistList />;
}

function BlacklistList() {
  const { q } = useBlacklist(true);
  const qc = useQueryClient();
  const { phase, msg, run } = useMutationRun();
  const [confirmUid, setConfirmUid] = useState<string | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set()); // 解除中 / 已解除的行先不画
  const rows = blackRowsOf(q.data).filter((r) => !gone.has(rowId(r)));
  const locked = phase === 'Submitting' || phase === 'OutcomeUnknown';
  async function doUnblock(uid: string) {
    setConfirmUid(null);
    setGone((prev) => new Set(prev).add(uid));
    const st = await run('blackDelete', { black_id: uid }, () => setGone((prev) => {
      const next = new Set(prev); next.delete(uid); return next;
    }));
    // 驳回与结果未知都让行回来（结果未知时这一行锁着、写一句；刷新之后解锁）
    if (st !== 'Confirmed') { setGone((prev) => { const next = new Set(prev); next.delete(uid); return next; }); return; }
    qc.setQueriesData({ queryKey: ['blacks'] }, (old) => patchBlacklist(old, uid, null, false));
    setGone((prev) => { const next = new Set(prev); next.delete(uid); return next; });
    toast(BLACK_TEXT.unblockedToast, 'ok');
  }
  const line = phase === 'Rejected' ? (msg || BLACK_TEXT.unblockFailed) : phase === 'OutcomeUnknown' ? (msg || BLACK_TEXT.unknown) : '';
  return (
    <section data-test="blacklist-page">
      <div className="page-header">
        <p className="crumb"><a href="#/account">‹ 账号设置</a></p>
        <h1 className="page-title" data-test="page-title">黑名单</h1>
      </div>
      <StateBlock state={q.state} fail={q.fail} onRetry={() => q.refetch()} skeletonRows={3} />
      {q.data != null && rows.length === 0 && (
        <div className="state-card" data-test="blacklist-empty">{BLACK_TEXT.empty}</div>
      )}
      {rows.length > 0 && (
        <p className="page-sub" style={{ margin: '0 2px 10px' }}>被拉黑的人不能和你聊天、评论你的主题、访问你的主页。</p>
      )}
      {rows.map((r) => {
        const uid = rowId(r);
        const name = String(r.name ?? '') || `用户 ${uid}`;
        return (
          <div key={uid} className="card blacklist-row" data-test="black-row" data-uid={uid} data-state={phase === 'OutcomeUnknown' ? 'locked' : 'idle'}>
            <Avatar src={typeof r.head === 'string' ? r.head : undefined} name={name} size={40} />
            <a className="blacklist-name" data-test="black-name" href={`#/user/${uid}`}>{name}</a>
            {confirmUid === uid ? (
              <span className="blacklist-confirm" data-test="unblock-confirm">
                <span className="blacklist-confirm-text">{BLACK_TEXT.unblockBody}</span>
                <button type="button" className="btn" data-test="unblock-ok" onClick={() => doUnblock(uid)}>{BLACK_TEXT.unblockOk}</button>
                <button type="button" className="btn" data-test="unblock-cancel" onClick={() => setConfirmUid(null)}>{BLACK_TEXT.confirmCancel}</button>
              </span>
            ) : (
              <button type="button" className="btn" data-test="unblock" disabled={locked}
                onClick={() => setConfirmUid(uid)}>{BLACK_TEXT.unblock}</button>
            )}
          </div>
        );
      })}
      {line && <p className="page-sub" data-test="unblock-msg" role="status" style={{ margin: '8px 2px', color: 'var(--accent)' }}>{line}</p>}
    </section>
  );
}
