// 读取请求的自动重试策略（账本 U24）。
// 论坛的图床和接口会偶发断连、偶发回业务错误，以前读取一次失败就出错误卡，要用户手动点重试。
// 现在「过一会儿就好」的失败自动重试一次；重试也没用的失败不重试——只会让用户多等。
import { isFail, type Fail } from './broker';

// 会自动重试的业务码 / HTTP 状态：服务器一侧的临时故障
const TRANSIENT_CODES = new Set([500, 502, 503, 504]);

export const RETRY_DELAY_MS = 600;   // 首次失败后等多久再试

/** 这次失败是不是「过一会儿就好」的那种 */
export function isTransient(fail: unknown): boolean {
  if (!isFail(fail)) return false;
  if (fail.kind === 'NetworkError') return true;            // 断连、重置、超时
  if (fail.kind !== 'RetryableError') return false;         // 解析失败、需登录、无权限、要验证码都不重试
  return fail.code !== undefined && TRANSIENT_CODES.has(fail.code);
}

/** 给 TanStack Query 的 retry 选项：最多自动重试一次，且只对临时性失败 */
export function retryRead(failureCount: number, error: unknown): boolean {
  return failureCount < 1 && isTransient(error);
}
