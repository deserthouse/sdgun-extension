// API broker（E1-4）：contracts/ 登记表驱动的受控调用面。
// 纪律（总设计 §4）：按 endpointId 调用、不接受页面传任意 URL；GET 也过 schema；
// 超时 20s 全程（AbortController）；全局普通读取并发先限 3；错误归类九态失败面。
// 认证头不由本模块携带——E1-4 起由 SW 的 DNR session 规则按登记 host+path 注入（E00-1 口径）。
import { ENDPOINTS } from '../../contracts/api/endpoints';

export type FailKind =
  | 'RetryableError' | 'AuthRequired' | 'PermissionDenied' | 'Unsupported' | 'NetworkError'
  // E31-03：请求已送达（HTTP 2xx）但响应不可辨——对写链=结果未知（服务器可能已执行），
  // 对读链按可重试错误呈现（deriveState 同映射）
  | 'ResponseUnverified'
  // R4-2：服务端要求图形验证码（官 APK RequestInterceptor 同款 1009 拦截）
  | 'CaptchaRequired';

export interface Fail {
  kind: FailKind;
  msg: string;
  code?: number;
  /** code 是 HTTP 状态码（不是应答体里的业务码）时为 true——非 2xx 的应答才有 */
  http?: boolean;
}

export function isFail(e: unknown): e is Fail {
  return typeof e === 'object' && e !== null && 'kind' in e && 'msg' in e;
}

// ---- R1-5（账本 U05）：列表类读接口的逐行容错 ----
// 反例：一个引用了已删楼层的回帖（引用对象各字段为 null、time 为 false）让 241 条回帖整页消失。
// 信封照旧卡严；问题全出在某几行的「值」上时放行整份响应，渲染层对字段的值本来逐个兜底。
// 但「结构」仍然严格——放开了会让一行把整页弄崩（c3_offline 的夹具实证：板块树的分组缺 circle_list，
// 页面直接 .map 就崩了）。结构指：声明的数组 / 对象字段必须存在且类型正确、行本身必须是对象、
// 标量位置上不能是对象或数组（React 渲染不了对象）。
type Issue = {
  code: string; expected?: string; path: readonly PropertyKey[];
  errors?: readonly (readonly Issue[])[];   // invalid_union：各分支的问题
};

function atPath(obj: unknown, path: readonly PropertyKey[]): unknown {
  let cur = obj;
  for (const k of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[k];
  }
  return cur;
}
const isContainer = (v: unknown): boolean => v !== null && typeof v === 'object';

/** 这个问题是不是只是「值不对」（可以放行）。input 是这条问题的 path 所相对的对象 */
function valueLevel(issue: Issue, input: unknown): boolean {
  if (issue.code === 'invalid_union' && issue.errors) {
    const at = atPath(input, issue.path);
    return issue.errors.some((branch) => branch.every((sub) => valueLevel(sub, at)));
  }
  if (issue.expected === 'array' || issue.expected === 'object') return false;   // 声明的结构缺失或类型不对
  return !isContainer(atPath(input, issue.path));                                 // 标量位置上不是对象 / 数组
}

/** 解析问题是不是全都落在列表的某几行里、而且只是值不对（信封、list 本身与行内结构都没问题） */
function rowValueIssuesOnly(issues: readonly Issue[], body: unknown): boolean {
  return issues.length > 0
    && issues.every((is) => is.path[0] === 'list' && typeof is.path[1] === 'number' && valueLevel(is, body));
}

// 全局并发闸：普通读取先限 3（缺口：认证/变更通道另计，不占普通读取额度）
let active = 0;
const waiters: (() => void)[] = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  // R3-04（alpha.24）：被唤醒之后复查一遍计数——释放槽位和被唤醒者恢复之间若有新调用插进来，
  // 原写法（只等一次、醒来直接 +1）会让并发超过 3。
  while (active >= 3) {
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
  active += 1;
  try {
    return await fn();
  } finally {
    active -= 1;
    waiters.shift()?.();
  }
}

export interface CallOpts {
  params?: Record<string, string | number>;
  timeoutMs?: number;
  /** W1/E28-01：请求信号贯穿——身份切换 cancelQueries 即中止在途旧请求 */
  signal?: AbortSignal;
  /** R4-1 multipart 附件：文件 Blob（配合 paramLocation:'multipart' 端点） */
  file?: Blob;
  fileField?: string;
  fileName?: string;
}

// 测试缝：host 覆盖（离线夹具服务器）。产品代码绝不调用 setter。
// 存 localStorage——reload 存活 + 跨 chunk 实例一致（模块变量/window 都被
// reload 或分包打穿过，E1-4/M1-b 双实证）。
export function setHostOverride(h: string | null): void {
  try {
    if (h === null) localStorage.removeItem('sdg2.hostOverride');
    else localStorage.setItem('sdg2.hostOverride', h);
  } catch { /* 非 extension 页环境忽略 */ }
}

function hostOverride(): string | null {
  try {
    return localStorage.getItem('sdg2.hostOverride');
  } catch {
    return null;
  }
}

/** 测试缝的当前值（只读）：七牛上传链的区域查询要跟着它走——离线套件里连七牛的域名都不能碰（lib/qiniu） */
export function hostOverrideBase(): string | null {
  return hostOverride();
}

// 测试缝：合成端点注册（仅 mutation 离线测试使用；产品构建不调用）。
const syntheticEndpoints: Record<string, typeof ENDPOINTS[string]> = {};

export function registerSyntheticEndpoint(id: string, def: typeof ENDPOINTS[string]): void {
  syntheticEndpoints[id] = def;
}

export async function callEndpoint<T = unknown>(id: string, opts: CallOpts = {}): Promise<T> {
  const def = syntheticEndpoints[id] ?? ENDPOINTS[id];
  if (!def) {
    throw { kind: 'Unsupported', msg: `unregistered endpoint: ${id}` } as Fail;
  }
  const url = new URL((hostOverride() ?? 'https://' + def.host) + def.path);
  // E24-07：form 端点参数不进 query（放 body）；读端点全为 query
  const isForm = def.method === 'POST' && def.paramLocation === 'form';
  // R4-1：multipart 上传（FormData——文件经 CallOpts.file，浏览器自设 boundary）
  const isMultipart = def.method === 'POST' && def.paramLocation === 'multipart';
  const formBody = isForm && opts.params
    ? new URLSearchParams(Object.entries(opts.params).map(([k, v]) => [k, String(v)])).toString()
    : undefined;
  let multipartBody: FormData | undefined;
  if (isMultipart) {
    multipartBody = new FormData();
    for (const [k, v] of Object.entries(opts.params ?? {})) {
      multipartBody.append(k, String(v));
    }
    if (opts.file) {
      multipartBody.append(opts.fileField ?? 'file', opts.file, opts.fileName ?? 'upload.bin');
    }
  }
  if (!isForm && !isMultipart) {
    for (const [k, v] of Object.entries(opts.params ?? {})) {
      url.searchParams.set(k, String(v));
    }
  }
  return withSlot(async () => {
    const ctrl = new AbortController();
    // W1/E28-01：外部 signal（查询取消）与超时组合到同一控制器
    const onOuterAbort = () => ctrl.abort();
    opts.signal?.addEventListener('abort', onOuterAbort);
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20000);
    try {
      const resp = await fetch(url.toString(), {
        method: def.method,
        signal: ctrl.signal,
        headers: def.method === 'POST' && !isMultipart
          ? { 'Content-Type': 'application/x-www-form-urlencoded' }
          : undefined, // multipart 由浏览器自设 boundary
        ...(formBody !== undefined ? { body: formBody } : {}),
        ...(multipartBody !== undefined ? { body: multipartBody } : {}),
      });
      if (!resp.ok) {
        // http: true 标明这是 HTTP 状态码（不是应答体里的业务码）——写链据此把网关类 5xx 归「结果未知」（R7-08）
        throw { kind: 'RetryableError', msg: `HTTP ${resp.status}`, code: resp.status, http: true } as Fail;
      }
      const body: unknown = await resp.json().catch(() => null);
      if (body && typeof body === 'object' && 'code' in (body as Record<string, unknown>)) {
        const code = (body as { code: unknown }).code;
        if (code === 1001) {
          throw { kind: 'AuthRequired', msg: '请先登录', code: 1001 } as Fail;
        }
        if (code === 1003) {
          throw { kind: 'PermissionDenied', msg: '无权限', code: 1003 } as Fail;
        }
        if (code === 1009) {
          // R4-2：写链验证码（官 APK RequestInterceptor 同款拦截）——
          // 调用方（mutation→编辑器）转验证码流程，不得归为普通驳回
          throw { kind: 'CaptchaRequired', msg: '请完成图形验证', code: 1009 } as Fail;
        }
      }
      // W1/E28-03：业务失败信封先于 schema 判定——失败不得被「schema mismatch」
      // 掩盖成解析错误，更不得流入「成功空列表」语义
      if (body && typeof body === 'object'
        && 'success' in (body as Record<string, unknown>)
        && (body as { success: unknown }).success === false) {
        const msg = typeof (body as { msg?: unknown }).msg === 'string'
          ? (body as { msg: string }).msg : '服务器拒绝了该请求';
        // 业务码一并带出：重试策略靠它区分「服务器临时故障（502 之类）」和「业务上明确拒绝」
        const code = (body as { code?: unknown }).code;
        throw { kind: 'RetryableError', msg, ...(typeof code === 'number' ? { code } : {}) } as Fail;
      }
      const parsed = def.response.safeParse(body);
      if (!parsed.success) {
        // R1-5（账本 U05）：列表类读接口——问题全出在某几行的值上时，不让这几行否掉整页，原样放行。
        // 信封、list 本身、行内的结构有问题时仍然按解析失败处理（见文件上方的 rowValueIssuesOnly）
        if (body !== null && typeof body === 'object' && Array.isArray((body as { list?: unknown }).list)
          && rowValueIssuesOnly(parsed.error.issues as unknown as readonly Issue[], body)) {
          return body as T;
        }
        throw { kind: 'ResponseUnverified', msg: '响应格式不可识别' } as Fail;
      }
      return parsed.data as T;
    } catch (e) {
      if (isFail(e)) throw e;
      if (e instanceof DOMException && e.name === 'AbortError') {
        // 外部取消（身份切换/组件卸载）与超时同形——网络态 Fail 由上层忽略静默
        throw { kind: 'NetworkError', msg: '网络中断或已取消，请重试' } as Fail; // S4/F16：内部 token 不直出
      }
      throw { kind: 'NetworkError', msg: String((e as Error)?.message ?? e).slice(0, 120) } as Fail;
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onOuterAbort);
    }
  });
}

// ---- 九态推导（纯函数；TanStack Query 状态 → 九态）----
// OfflinePaused（R3-1，账本 U14）：浏览器离线、数据层把请求暂停、且还没有数据——第十态。
// 此时骨架屏会一直静止（请求根本没发），要换成一句说明；恢复联网后数据层自己续上，所以不给重试。
export type NineState =
  | 'InitialLoading' | 'Data' | 'Empty' | 'Refreshing' | 'Stale'
  | 'RetryableError' | 'AuthRequired' | 'PermissionDenied' | 'Unsupported'
  | 'OfflinePaused';

export interface QueryShape<T> {
  isPending: boolean;
  isFetching: boolean;
  isStale: boolean;
  data: T | undefined;
  isEmpty?: boolean; // 调用方按业务判空（list 长度）
  error: unknown;
  isPaused?: boolean; // 数据层因离线暂停了这次请求（有数据的后台刷新被暂停不算，界面照常显示数据）
}

export function deriveState<T>(q: QueryShape<T>): NineState {
  if (q.error !== null && q.error !== undefined) {
    if (isFail(q.error) && (q.error.kind === 'AuthRequired'
      || q.error.kind === 'PermissionDenied' || q.error.kind === 'Unsupported')) {
      return q.error.kind;
    }
    if (isFail(q.error) && q.error.kind === 'CaptchaRequired') {
      return 'AuthRequired'; // 读链兜底（正常不发生在读端点）
    }
    return 'RetryableError'; // ResponseUnverified/NetworkError 读链同呈现
  }
  if (q.isPending) return q.isPaused ? 'OfflinePaused' : 'InitialLoading';
  if (q.isEmpty) return 'Empty';
  if (q.isFetching) return 'Refreshing';
  if (q.isStale) return 'Stale';
  return 'Data';
}

// 测试缝（rsalab 先例）：离线驱动经 window.__broker 直调
declare global {
  interface Window {
    __broker?: {
      call: typeof callEndpoint;
      deriveState: typeof deriveState;
      setHost: (h: string | null) => void;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      register: (id: string, def: any) => void;
    };
  }
}

// R7-26 / R3-19（alpha.24）：这条缝只在该在的时候在。产品的任何代码都不会写 localStorage 的
// sdg2.hostOverride——它只由离线套件的初始化脚本写。没有覆盖（产品的样子）就不往 window 上挂：
// setHost 能改登录请求的去处、register 能重定义端点，不该留在每个生产页面上。有覆盖（套件的样子）照旧。
export function testSeamsWanted(): boolean {
  return hostOverride() !== null;
}

export function exposeTestSeam(): void {
  if (typeof window !== 'undefined' && testSeamsWanted()) {
    window.__broker = {
      call: callEndpoint,
      deriveState,
      setHost: setHostOverride,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      register: registerSyntheticEndpoint as (id: string, def: any) => void,
    };
  }
}
