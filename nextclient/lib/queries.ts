// TanStack Query 接入（E1-5）：useEndpoint = broker + 九态。
// 契约：读取 staleTime 5min（暖缓存回访零重复请求）；读取只对临时性失败自动重试一次
// （R0-3 起取代「零重试」，策略见 lib/retry.ts）；变更零重试（E1-2 锁定）。
// C3-4 ready 守卫：session 建立前查询不点火——首开时先装游客 UA 规则再放行，首开竞速（首请求裸发被
// WAF 偶发拦）的根治，E24 审计缺口关闭。
// R3-01（alpha.24）：守卫只看 session 建没建立，不另查 epoch——退出登录时换一个新的游客 epoch，
// 规则一直在位（lib/session）；规则装不上的那种失败让请求照发、以可见的错误卡收场，好过页面一直转圈。
import { useEffect } from 'react';
import { keepPreviousData, onlineManager, useQueries, useQuery } from '@tanstack/react-query';
import { callEndpoint, deriveState, isFail, type Fail, type NineState } from './broker';
import { RETRY_DELAY_MS, retryRead } from './retry';
import { useSession } from './session';

// R3-1（账本 U14）：数据层只在「由在线变成离线」的那一刻更新自己的在线状态。页面打开时浏览器就已经离线的话，
// 它仍以为自己在线——请求照发，在模拟里立刻失败，在真实网络里则挂到超时（界面只能一直画骨架）。
// 启动时把浏览器的真实状态同步给它：离线 = 请求暂停，恢复联网后由它自己续上。
if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
  onlineManager.setOnline(navigator.onLine);
}

function isEmptyData(d: unknown): boolean {
  if (d === null || d === undefined) return false;
  const lst = (d as { list?: unknown }).list;
  return Array.isArray(lst) && lst.length === 0;
}

// 查询键的私有部分与「可以发请求了吗」：单个读取（useEndpoint）与成批读取（useEndpoints）共用，
// 键格式必须一致——两边的缓存才对得上
function useQueryScope() {
  const { session } = useSession();
  // W1/E28-01：私有键空间=epoch+owner——身份切换后旧键失活（迟到回填进不了新键），
  // 旧缓存随 SessionProvider 的 removeQueries 整体作废
  const ownKey = `${session === 'loading' ? '' : (session.auth ? `u${session.auth.userId}:` : 'guest:')}${session === 'loading' ? '' : session.epoch ?? ''}`;
  return { session, ready: session !== 'loading', ownKey };
}

type QueryLike = { isPending: boolean; isFetching: boolean; isStale: boolean; data: unknown; error: unknown; fetchStatus: string };

function endpointState(q: QueryLike): NineState {
  return deriveState({
    isPending: q.isPending,
    isFetching: q.isFetching,
    isStale: q.isStale,
    data: q.data,
    isEmpty: isEmptyData(q.data),
    error: q.error,
    isPaused: q.fetchStatus === 'paused',
  });
}

const READ_OPTIONS = {
  // R0-3（账本 U24）：临时性失败（断连、服务器 5xx / 业务码 502）自动重试一次；
  // 解析失败、需登录、无权限、业务明确拒绝不重试。变更请求不走这里，仍然零重试
  retry: retryRead,
  retryDelay: RETRY_DELAY_MS,
} as const;

export function useEndpoint<T>(id: string, params?: Record<string, string | number>,
  opts?: { keepPrev?: boolean; enabled?: boolean; refetchMs?: number; staleMs?: number }) {
  const { session, ready: scoped, ownKey } = useQueryScope();
  const ready = scoped && opts?.enabled !== false; // enabled=false 阻止点火
  const q = useQuery<T>({
    queryKey: [id, params ?? {}, ownKey],
    queryFn: ({ signal }) => callEndpoint<T>(id, { params, signal }),
    enabled: ready,
    ...READ_OPTIONS,
    // R2-1：首页流这类「要新」的读取可以把缓存时间调短（staleMs）；不传就是全局的 5 分钟
    staleTime: opts?.staleMs ?? 5 * 60_000,
    // G1b：可选轮询（未读徽标 60s）——staleTime 之上的显式刷新通道
    ...(opts?.refetchMs ? { refetchInterval: opts.refetchMs } : {}),
    // W2/T3-1：分页类公共读保留上一页数据（翻页不闪骨架）。
    // 私有/身份敏感查询禁用——身份切换时上一身份内容不得残留（E28-01 口径）。
    ...(opts?.keepPrev ? { placeholderData: keepPreviousData } : {}),
  });
  const state: NineState = endpointState(q);
  const fail: Fail | null = isFail(q.error) ? q.error : null;
  // F3-1 1001 重登引导：登录态查询被服务端以 code 1001 拒绝（token 失效）→
  // 全局事件（App 挂重登横幅）。游客态的 AuthRequired=「需登录」不属过期，不触发。
  // 不自动清 session（诚实：token 可能仍被部分端点接受，是否重登由用户决定）。
  useEffect(() => {
    if (fail?.kind === 'AuthRequired' && session !== 'loading' && session.auth !== null) {
      try { window.dispatchEvent(new CustomEvent('sdg2:auth-expired')); } catch { /* 非页面环境 */ }
    }
  }, [fail?.kind, fail?.code, session]);
  return { ...q, state, fail };
}

/** 成批读取（R2-1：首页七个板块各取一页）。键、就绪守卫、重试与缓存时间与 useEndpoint 是同一套；
 *  结果数组与入参一一对应，每一项带 state（与 useEndpoint 同一个九态）。
 *  不走「子组件各取各的、再交给上层」：那样要晚一帧才有数据，缓存还热的时候回到页面会先闪一下骨架。 */
export function useEndpoints<T>(list: ReadonlyArray<{ id: string; params?: Record<string, string | number>; staleMs?: number }>,
  enabled = true) {
  const { ready: scoped, ownKey } = useQueryScope();
  const ready = scoped && enabled;
  const qs = useQueries({
    queries: list.map(({ id, params, staleMs }) => ({
      queryKey: [id, params ?? {}, ownKey],
      queryFn: ({ signal }: { signal: AbortSignal }) => callEndpoint<T>(id, { params, signal }),
      enabled: ready,
      ...READ_OPTIONS,
      staleTime: staleMs ?? 5 * 60_000,
    })),
  });
  return qs.map((q) => ({ ...q, state: endpointState(q) }));
}
