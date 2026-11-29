// 失败说明文案（账本 U13）：错误卡上给人看的一句话。
// 此前直接把失败对象里的原话印在卡上：网络失败的英文原话「Failed to fetch」、解析失败的内部说法
// 「响应格式不可识别」、服务器对 502 的措辞「您的网络有些问题」（明明是服务器的事，读起来却像在怪用户的网络）。
import type { Fail } from './broker';

export const NET_TEXT = '无法连接论坛，请检查网络后重试';
export const SERVER_TEXT = '论坛暂时无法响应，请稍后重试';
export const PARSE_TEXT = '论坛返回的数据暂时无法读取';

/** 服务器一侧的临时故障：业务码 500 / 502 / 503 / 504，或 HTTP 5xx */
function isServerHiccup(code: number | undefined): boolean {
  return code !== undefined && code >= 500;
}

/** 接口「连不上，或者站点故障」：网络层失败（断网、证书异常、超时、重置），或服务器一侧的临时故障。
 *  这种时候错误卡上给一个「用网页版打开」——论坛网页走的是另一个域名，接口出问题时它往往还能用
 *  （R3-2，决策 D5）。站点故障在线上最常见的样子是 HTTP 200 配业务码 502（站点事实 S2），
 *  所以不能只认网络层失败。业务上的明确拒绝（帖子不存在、无权限）不算——那种情况网页版同样看不到 */
export function isApiDown(fail: Fail | null | undefined): boolean {
  if (!fail) return false;
  return fail.kind === 'NetworkError' || (fail.kind === 'RetryableError' && isServerHiccup(fail.code));
}

/** 这句原因能不能直接给用户看：服务器用中文把事情说清了（如「板块不存在」），而且不是服务器临时故障 */
function sayable(msg: string, code: number | undefined): boolean {
  return !isServerHiccup(code) && /[\u4e00-\u9fff]/.test(msg) && msg.length <= 40;
}

/** 错误卡上的正文 */
export function failureText(fail: Fail | null | undefined): string {
  if (!fail) return '加载失败，请重试';
  switch (fail.kind) {
    case 'NetworkError': return NET_TEXT;
    case 'ResponseUnverified': return PARSE_TEXT;
    case 'RetryableError': return sayable(fail.msg, fail.code) ? fail.msg : SERVER_TEXT;
    default: return fail.msg || '操作没有完成';
  }
}

/** 悬浮提示里放服务器原话——只在正文没有照原样显示、而且确实是服务器说了话的时候才需要
 *  （网络失败的「Failed to fetch」、解析失败的内部说法不是给用户看的，不放进提示） */
export function failureHint(fail: Fail | null | undefined): string | undefined {
  if (!fail || fail.kind !== 'RetryableError' || failureText(fail) === fail.msg) return undefined;
  return fail.msg || undefined;
}
