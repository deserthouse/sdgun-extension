// 批 6 ①（审查报告 §三十九）：加入 / 退出板块。官方客户端 JoinCircleDataView：POST circleAttention / circleCancleAttention，
// 表单 circle_id = 板块树节点的 id（不是板块编号 fid）。加入与否从「我的板块」（userCircleList）里读；游客一律「没加入」——
// 按钮照画，点了去登录面，不发请求。
// 乐观：点了先换样子，站方驳回就换回去并写一句；结果未知（超时 / 断连 / 网关 502）锁住、不自动重发——与关注同一条规矩
//（thread.tsx 的 useMutationRun）。成功之后先把「我的板块」那一路的缓存当场改掉（聚焦页的「我的板块」与各处的按钮
// 立刻跟着变），再重取一次以站方为准。
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useEndpoint } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { toast } from './toast';
import { useMutationRun } from './thread';

export const JOIN_TEXT = {
  join: '+ 加入',
  joined: '已加入',
  submitting: '提交中…',
  guestTitle: '登录后可加入（真实写入由你的账号执行）',
  joinedTitle: '已加入，点此退出',
  joinFailed: '没能加入',
  leaveFailed: '没能退出',
  unknown: '结果未知——刷新后确认，不要重复提交',
} as const;

type Circle = { type_value?: unknown; fid?: unknown; [k: string]: unknown };

/** 「我的板块」每一行的板块编号（行 = circle 对象；fid 取 type_value，与板块树同款，兜底 fid） */
export function joinedFidsOf(data: unknown): Set<string> {
  const list = (data as { list?: unknown } | null)?.list;
  const out = new Set<string>();
  if (!Array.isArray(list)) return out;
  for (const c of list as Circle[]) {
    const fid = circleFid(c);
    if (fid) out.add(fid);
  }
  return out;
}

function circleFid(c: unknown): string {
  const o = c as Circle | null;
  return String(o?.type_value ?? o?.fid ?? '');
}

/** 成功之后改「我的板块」的缓存：加入 = 把板块（板块树里的那一行，拿不到就只有编号）放进去，退出 = 拿掉。
 *  同一个板块已经在里面的不重复放。纯函数——套件里拿它核，页面上不直接调。 */
export function patchJoined(data: unknown, circle: unknown, fid: string, joined: boolean): { list: unknown[] } {
  const list = ((data as { list?: unknown } | null)?.list ?? []) as unknown[];
  const rest = list.filter((c) => circleFid(c) !== fid);
  const base = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  return { ...base, list: joined ? [...rest, circle ?? { type_value: fid }] : rest };
}

/** 登录态下读「我的板块」（与聚焦页的 MyBoards 同一个查询键，缓存共用）；游客不发请求、恒为空 */
export function useJoinedFids() {
  const { session } = useSession();
  const authed = session !== 'loading' && session.auth !== null;
  const userId = session === 'loading' ? '' : String(session.auth?.userId ?? '');
  const q = useEndpoint('userCircleList', { uid: userId }, { enabled: authed });
  const data = q.data;
  const fids = useMemo(() => joinedFidsOf(data), [data]);
  return { fids, state: q.state };
}

/**
 * [circleId] = 板块树节点的 id（官方传的就是它：JoinCircleDataView `param("circle_id", getData().getId())`——与发帖时的
 * circle_id 同一个编号，不是板块编号 fid）。树里没有这个板块（拿不到编号）就不画按钮：发不出正确的请求。
 * [circle] = 板块树里的那一行（成功之后放进「我的板块」的缓存）。
 * [note] 驳回 / 结果未知那一句话写在哪：社区卡片上地方小，弹一条（toast）；板块页头里写在按钮下面（inline）。
 */
export function JoinBoardButton({ fid, circleId, circle, note = 'toast' }: {
  fid: string; circleId?: string | number | null; circle?: unknown; note?: 'toast' | 'inline';
}) {
  const { session } = useSession();
  const authed = session !== 'loading' && session.auth !== null;
  const { fids } = useJoinedFids();
  const qc = useQueryClient();
  const { phase, msg, run } = useMutationRun();
  const hasId = circleId !== undefined && circleId !== null && String(circleId) !== '';
  // 乐观值只认这一个板块的：组件被另一个板块复用时，上一次的乐观值不作数；attempt 记这一下做的是加入还是退出
  const [opt, setOpt] = useState<{ fid: string; joined: boolean } | null>(null);
  const [attempt, setAttempt] = useState<{ fid: string; next: boolean } | null>(null);
  const optimistic = opt && opt.fid === fid ? opt.joined : null;
  const joined = optimistic ?? fids.has(fid);
  const locked = phase === 'Submitting' || phase === 'OutcomeUnknown';
  async function toggle() {
    // 落定后两秒内（Confirmed）也不认点击：连点两下不该变成「加入又退出」
    if (locked || phase === 'Confirmed') return;
    const next = !joined;
    setOpt({ fid, joined: next });
    setAttempt({ fid, next });
    const st = await run(next ? 'circleAttention' : 'circleCancelAttention', { circle_id: String(circleId) }, () => setOpt(null));
    if (st === 'Rejected') { setOpt(null); return; }
    // 结果未知：乐观的样子留着（站方可能已经做了），按钮锁着，不在这里改缓存
    if (st !== 'Confirmed') return;
    qc.setQueriesData({ queryKey: ['userCircleList'] }, (old) => patchJoined(old, circle, fid, next));
    setOpt(null);
    void qc.invalidateQueries({ queryKey: ['userCircleList'] });
  }
  if (!hasId) return null;
  const cls = 'btn board-join';
  const text = phase === 'Submitting' ? JOIN_TEXT.submitting : joined ? JOIN_TEXT.joined : JOIN_TEXT.join;
  // 那一句（驳回的理由 / 结果未知）：驳回时乐观值已经撤掉，「没能加入」还是「没能退出」按这一下做的是哪个写
  const wasJoin = attempt && attempt.fid === fid ? attempt.next : !joined;
  const line = phase === 'Rejected' ? (msg || (wasJoin ? JOIN_TEXT.joinFailed : JOIN_TEXT.leaveFailed))
    : phase === 'OutcomeUnknown' ? (msg || JOIN_TEXT.unknown) : '';
  // 社区卡片上地方小：那一句弹一条（同一个相位同一句话只弹一次）
  const toasted = useRef('');
  useEffect(() => {
    const key = `${phase}|${line}`;
    if (line && note === 'toast' && toasted.current !== key) { toasted.current = key; toast(line, 'err'); }
  }, [line, phase, note]);
  return (
    <span className="board-join-wrap" data-test="join-wrap" data-phase={phase} data-joined={joined ? 'true' : 'false'}>
      {!authed ? (
        <a className={cls} data-test="join-board" href="#/my" title={JOIN_TEXT.guestTitle}>{JOIN_TEXT.join}</a>
      ) : (
        <button type="button" className={cls} data-test="join-board" aria-pressed={joined}
          disabled={locked || phase === 'Confirmed'}
          title={phase === 'OutcomeUnknown' ? (msg || JOIN_TEXT.unknown) : joined ? JOIN_TEXT.joinedTitle : undefined}
          onClick={toggle}>{text}</button>
      )}
      {line && note === 'inline' && <span className="board-join-msg" data-test="join-msg" role="status">{line}</span>}
    </span>
  );
}
