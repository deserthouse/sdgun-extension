// 七牛上传链（批 B「发帖页契约」，2026-12-05）。与安卓端 feature/thread/QiniuUpload.kt 同构：
//  ① GET getQiNiuToken 拿上传令牌（经 broker：走登记表，带登录态 UA，离线套件经测试缝指向夹具）；
//  ② 查区域（七牛公开接口，但要有合法 AK 才应答），把文件传到七牛——不超过 4 MB 表单上传，更大走分片 v1；
//  ③ POST uploadQiNiuPicNew 拿七牛上的 key 换附件编号 aid（发帖内容块里引用的就是它）。
// 本站官方 APK 的资源里 forumCloudStorage=qiniu，发帖的图不走 uploadPicNew（那是「本地存储」模式的契约）。
// 真实的上传与发帖不用真实账号测（写面只做不测）；离线套件用夹具回放整条链。
//
// 两条安全线：
//  - 设置了测试缝（sdg2.hostOverride）时，区域查询与上传都只去夹具指明的地方，查不到就失败——
//    绝不回落到真实的七牛域名（合成会话的令牌不能把文件真的传上去）；
//  - 令牌不跨次缓存：上传凭证绑定账号，切换账号后的两分钟内若复用上一个账号的令牌，图会挂到别人名下。
import { callEndpoint, hostOverrideBase, isFail, type Fail } from './broker';

const PUT_THRESHOLD = 4 * 1024 * 1024;
const BLOCK_SIZE = 4 * 1024 * 1024;
const UC_QUERY = 'https://uc.qbox.me/v4/query';
const FALLBACK_UP_HOST = 'https://upload.qiniup.com';
const NET_DOWN = '连不上上传服务器';
const FILE_GONE = '读不到这个文件了（可能被移动或删除），请重新选择';

/** 上传链上任何一步的失败，message 是给用户看的原因。reason='file-gone'：文件读不到了，重试也没用 */
export class QiniuError extends Error {
  constructor(message: string, readonly reason?: 'file-gone') {
    super(message);
  }
}

/** 选完之后文件读不到了（被移动、删除或被别的程序占着）：只能重新选，不给「重试」 */
export function isFileGone(e: unknown): boolean {
  return e instanceof QiniuError && e.reason === 'file-gone';
}

/** 上传令牌：raw 原样放进请求；accessKey / bucket 用来查区域；deadline 是过期时刻（秒） */
export interface UploadToken {
  raw: string;
  accessKey: string;
  bucket: string;
  deadline: number;
}

export interface PicUploaded {
  aid: string;
  url: string;
  width: number;
  height: number;
  /** 七牛上的对象名（换编号时对账用） */
  key: string;
}

/** getQiNiuToken 的应答：{success:true, data:"AK:签名:编码后的策略"}。拒绝 / 不是认识的形态 = null */
export function parseTokenResponse(body: unknown): UploadToken | null {
  if (!body || typeof body !== 'object') return null;
  const o = body as { success?: unknown; data?: unknown };
  if (o.success !== true || typeof o.data !== 'string') return null;
  return parseToken(o.data);
}

/** 令牌本体（SDK UpToken.parse 同构）：三段——AK、签名、URL-safe Base64 的策略；策略里 scope 冒号前是空间名，deadline 必须有 */
export function parseToken(token: string): UploadToken | null {
  const parts = token.split(':');
  if (parts.length !== 3 || !parts[0]) return null;
  const policy = decodePolicy(token);
  if (!policy) return null;
  const scope = typeof policy.scope === 'string' ? policy.scope : '';
  const deadline = Number(policy.deadline) || 0;
  if (!scope || deadline <= 0) return null;
  return { raw: token, accessKey: parts[0], bucket: scope.split(':')[0], deadline };
}

function decodePolicy(token: string): Record<string, unknown> | null {
  const mid = token.split(':')[2];
  if (!mid) return null;
  try {
    const b64 = mid.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - b64.length % 4) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function firstString(v: unknown): string {
  if (Array.isArray(v)) {
    const s = v.find((x) => typeof x === 'string' && x.trim());
    return typeof s === 'string' ? s : '';
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return firstString(o.main) || firstString(o.backup);
  }
  return typeof v === 'string' && v.trim() ? v : '';
}

/** 某一时刻令牌是否还能用：过期前 60 秒就不再用 */
export function tokenUsable(token: UploadToken, nowMs: number): boolean {
  return token.accessKey !== '' && token.bucket !== '' && token.deadline - nowMs / 1000 > 60;
}

export function withScheme(host: string, https: boolean): string {
  const h = host.trim();
  const full = /^https?:\/\//i.test(h) ? h : `${https ? 'https' : 'http'}://${h}`;
  return full.replace(/\/+$/, '');
}

/**
 * 区域查询应答 → 上传域名。新格式 hosts[0].up.domains[]（实测 z0：upload.qiniup.com、up.qiniup.com），
 * 旧格式 up.old[] 或 up.https.main[] 也认。解不出来 = 空串。
 */
export function upHost(zoneBody: unknown, https = true): string {
  if (!zoneBody || typeof zoneBody !== 'object') return '';
  const hosts = (zoneBody as { hosts?: unknown }).hosts;
  if (!Array.isArray(hosts) || !hosts[0] || typeof hosts[0] !== 'object') return '';
  const up = (hosts[0] as { up?: unknown }).up;
  if (!up || typeof up !== 'object') return '';
  const o = up as Record<string, unknown>;
  const domain = firstString(o.domains) || firstString(o.old) || firstString(o.https) || firstString(o.http);
  return domain ? withScheme(domain, https) : '';
}

/** 七牛上的对象名（官方 QiNiuUploader.onUpload 同构）：`<prefix><yyyyMMdd>/<毫秒><0-999>_<0-999><扩展名>`；日期按本地时区 */
export function objectKey(prefix: string, nowMs: number, r1: number, r2: number, ext: string): string {
  const d = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const c1 = Math.min(999, Math.max(0, Math.floor(r1)));
  const c2 = Math.min(999, Math.max(0, Math.floor(r2)));
  return `${prefix}${day}/${nowMs}${c1}_${c2}${ext}`;
}

/** 请求路径里的参数用 URL-safe Base64（无填充） */
export function urlSafeBase64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 分片上传 v1 的三个地址（SDK 同构） */
export function mkblkUrl(host: string, blockSize: number): string {
  return `${host}/mkblk/${blockSize}`;
}
export function bputUrl(host: string, ctx: string, offset: number): string {
  return `${host}/bput/${ctx}/${offset}`;
}
export function mkfileUrl(host: string, fileSize: number, mime: string, key: string, fileName: string): string {
  return `${host}/mkfile/${fileSize}/mimeType/${urlSafeBase64(mime)}/key/${urlSafeBase64(key)}`
    + `/fname/${urlSafeBase64(fileName)}`;
}

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = -1;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/** mkblk / bput 的应答：{ctx, crc32}；缺 ctx、或 crc32 与发出的块不符 = null（SDK 的判据） */
export function parseCtx(body: unknown, sentChunk: Uint8Array): string | null {
  if (!body || typeof body !== 'object') return null;
  const o = body as { ctx?: unknown; crc32?: unknown };
  if (typeof o.ctx !== 'string' || !o.ctx) return null;
  return Number(o.crc32) === crc32(sentChunk) ? o.ctx : null;
}

/**
 * 上传完成的应答是七牛回调业务服务器的结果。官方客户端读的是 data 里的 w / h / size；
 * 没有包一层的（顶层直接就是回调体）也认。缺哪项哪项就是 0。
 */
export function parseUploadMeta(body: unknown): { width: number; height: number; size: number } {
  const pick = (o: Record<string, unknown>) => ({
    width: Number(o.w) > 0 ? Number(o.w) : 0,
    height: Number(o.h) > 0 ? Number(o.h) : 0,
    size: Number(o.size) > 0 ? Number(o.size) : 0,
  });
  if (!body || typeof body !== 'object') return { width: 0, height: 0, size: 0 };
  const o = body as Record<string, unknown>;
  return o.data && typeof o.data === 'object' ? pick(o.data as Record<string, unknown>) : pick(o);
}

/** 文件的 MIME → 七牛对象名里的扩展名 */
export function extOf(mime: string, name: string): string {
  const byMime: Record<string, string> = {
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'image/bmp': '.bmp',
  };
  if (byMime[mime]) return byMime[mime];
  const m = name.toLowerCase().match(/\.(jpe?g|png|gif|webp|bmp)$/);
  return m ? `.${m[1]}` : '.jpg';
}

function friendly(fail: Fail, prefix: string): QiniuError {
  if (fail.kind === 'AuthRequired') return new QiniuError('登录已过期，请重新登录后再试');
  // 没有权限（业务码 1003）不是登录过期：照实说，带上是哪一步
  if (fail.kind === 'PermissionDenied') return new QiniuError(`${prefix}：${fail.msg || '没有权限'}`);
  if (fail.kind === 'CaptchaRequired') return new QiniuError('站方要求图形验证，请稍后再试上传');
  if (fail.kind === 'NetworkError') return new QiniuError(`${prefix}：网络中断，请重试`);
  return new QiniuError(`${prefix}：${fail.msg || '服务器没有应答'}`);
}

/** 七牛那边的失败原因（给用户看的）。业务服务器拒绝的理由在应答体的 error 里，能读到就带上 */
export function uploadFailReason(status: number, text: string): string {
  let detail = '';
  try {
    const e = JSON.parse(text)?.error;
    if (typeof e === 'string' && e.trim()) detail = `：${e}`;
  } catch { /* 应答不是 JSON */ }
  if (status === 401) return '上传凭证无效或已过期，请重试';
  if (status === 403) return `七牛拒绝了这次上传（文件类型或大小不允许）${detail}`;
  if (status === 413) return '文件太大了';
  if (status === 0) return NET_DOWN;
  return `上传失败（HTTP ${status}）${detail}`;
}

/** 「换编号」那一步失败时给用户看的原因：登录过期、服务器给的拒绝理由、应答不是认识的形态 */
function saveFailReason(status: 'ok' | Fail, body: unknown): string {
  const o = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  const serverMsg = o && typeof o.msg === 'string' && o.msg && o.msg !== 'null' ? o.msg : '';
  if (status !== 'ok') {
    // 应答过不了登记表的形状校验（多半就是缺编号那一栏）：说人话，不说「响应格式不可识别」
    if (status.kind === 'ResponseUnverified') return '服务器没有返回附件编号（应答无法识别）';
    return friendly(status, '上传没有完成').message;
  }
  if (o && Number(o.code) === 1001) return '登录已过期，请重新登录后再试';
  if (serverMsg) return `服务器拒绝了这次上传：${serverMsg}`;
  return '服务器没有返回附件编号（应答无法识别）';
}

function xhr(method: string, url: string, headers: Record<string, string>,
  body: Document | XMLHttpRequestBodyInit | null, onProgress?: (pct: number) => void,
  timeoutMs = 120_000): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url, true);
    x.timeout = timeoutMs;
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => {
      if (onProgress && e.lengthComputable && e.total > 0) onProgress(Math.min(99, Math.round(e.loaded * 100 / e.total)));
    };
    x.onload = () => resolve({ status: x.status, text: x.responseText });
    x.onerror = () => reject(new QiniuError(NET_DOWN));
    x.ontimeout = () => reject(new QiniuError('上传超时，请重试'));
    x.onabort = () => reject(new QiniuError('上传已取消'));
    x.send(body);
  });
}

let cachedHost: { key: string; host: string } | null = null;

/** 区域查询 → 上传域名。测试缝下只认夹具给的（查不到就失败）；真实环境查不到时用 z0 的上传域名 */
async function resolveUpHost(token: UploadToken): Promise<string> {
  // R3-14（alpha.24）：缓存的键带上 host 覆盖——离线套件换一个夹具（合成 AK 相同）时，原先会沿用上一个夹具查到的域名
  const base = hostOverrideBase();
  const cacheKey = `${base ?? ''}/${token.accessKey}/${token.bucket}`;
  if (cachedHost && cachedHost.key === cacheKey) return cachedHost.host;
  const query = base
    ? `${base}/v4/query?ak=${encodeURIComponent(token.accessKey)}&bucket=${encodeURIComponent(token.bucket)}`
    : `${UC_QUERY}?ak=${encodeURIComponent(token.accessKey)}&bucket=${encodeURIComponent(token.bucket)}`;
  let host = '';
  try {
    const resp = await fetch(query, { method: 'GET', signal: AbortSignal.timeout(8000) });
    if (resp.ok) host = upHost(await resp.json());
  } catch { /* 查不到：真实环境用默认域名 */ }
  if (!host) {
    if (base) throw new QiniuError('上传域名不可用（测试夹具没有应答区域查询）');
    host = FALLBACK_UP_HOST;
  }
  cachedHost = { key: cacheKey, host };
  return host;
}

async function getToken(): Promise<UploadToken> {
  let body: unknown;
  try {
    body = await callEndpoint('getQiNiuToken', { timeoutMs: 20_000 });
  } catch (e) {
    if (isFail(e)) throw friendly(e, '取上传凭证失败');
    throw new QiniuError('取上传凭证失败：应答无法识别');
  }
  const token = parseTokenResponse(body);
  if (!token) {
    const o = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
    const rejected = o && typeof o.msg === 'string' && o.msg && o.msg !== 'null' ? o.msg : '';
    throw new QiniuError(rejected ? `取上传凭证失败：${rejected}` : '取上传凭证失败：应答无法识别');
  }
  if (!tokenUsable(token, Date.now())) throw new QiniuError('上传凭证已过期，请重试');
  return token;
}

/** 文件此刻还读得到吗：读一个字节。读不出来 = 选完之后文件没了（或被占着） */
async function fileReadable(file: Blob): Promise<boolean> {
  try {
    await file.slice(0, 1).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

/** 把文件放到七牛上：不超过 4 MB 表单上传，否则分片；返回回调里的图片信息 */
async function put(token: UploadToken, key: string, mime: string, fileName: string, file: Blob,
  onProgress?: (pct: number) => void): Promise<{ width: number; height: number; size: number }> {
  if (file.size <= 0) throw new QiniuError('文件是空的');
  const host = await resolveUpHost(token);
  let reply: { status: number; text: string };
  try {
    reply = file.size <= PUT_THRESHOLD
      ? await formPut(host, key, token.raw, fileName, mime, file, onProgress)
      : await resumablePut(host, key, token.raw, fileName, mime, file, onProgress);
  } catch (e) {
    if (e instanceof QiniuError && e.message !== NET_DOWN) throw e;
    // 表单上传读不出文件时，浏览器报的也是「连不上」；分片读到一半读不出只是个读文件异常。
    // 先看文件还读不读得到（选完之后被移动、删除或被别的程序占着），再说原因
    if (!(await fileReadable(file))) throw new QiniuError(FILE_GONE, 'file-gone');
    if (e instanceof QiniuError) throw e;
    throw new QiniuError('上传失败：网络中断，请重试');
  }
  if (reply.status < 200 || reply.status >= 300) throw new QiniuError(uploadFailReason(reply.status, reply.text));
  try {
    return parseUploadMeta(JSON.parse(reply.text));
  } catch {
    return { width: 0, height: 0, size: 0 };
  }
}

async function formPut(host: string, key: string, token: string, fileName: string, mime: string, file: Blob,
  onProgress?: (pct: number) => void): Promise<{ status: number; text: string }> {
  const fd = new FormData();
  fd.append('key', key);
  fd.append('token', token);
  fd.append('file', file, fileName);
  return xhr('POST', `${host}/`, { Authorization: `UpToken ${token}` }, fd, onProgress);
}

/**
 * 分片上传 v1：每块一次 mkblk（应答里的 crc32 要与发出的块一致），最后 mkfile 把各块的 ctx 用逗号连起来。
 * 一块一块从文件里读，内存里只有当前这一块。
 */
async function resumablePut(host: string, key: string, token: string, fileName: string, mime: string, file: Blob,
  onProgress?: (pct: number) => void): Promise<{ status: number; text: string }> {
  const headers = { Authorization: `UpToken ${token}`, 'Content-Type': 'application/octet-stream' };
  const ctxs: string[] = [];
  let offset = 0;
  while (offset < file.size) {
    const blob = file.slice(offset, Math.min(file.size, offset + BLOCK_SIZE));
    const chunk = new Uint8Array(await blob.arrayBuffer());
    const reply = await xhr('POST', mkblkUrl(host, BLOCK_SIZE), headers, chunk);
    if (reply.status < 200 || reply.status >= 300) return reply;
    const ctx = parseCtx(safeJson(reply.text), chunk);
    if (!ctx) throw new QiniuError('上传中断：七牛返回的块校验不符，请重试');
    ctxs.push(ctx);
    offset += chunk.length;
    onProgress?.(Math.min(99, Math.round(offset * 100 / file.size)));
  }
  return xhr('POST', mkfileUrl(host, file.size, mime, key, fileName), headers, ctxs.join(','));
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** 本地读图片的宽高：七牛回调里没带尺寸时用它 */
export async function imageDims(file: Blob): Promise<{ width: number; height: number } | null> {
  try {
    if (typeof createImageBitmap !== 'function') return null;
    const bmp = await createImageBitmap(file);
    const out = { width: bmp.width, height: bmp.height };
    bmp.close();
    return out;
  } catch {
    return null;
  }
}

/**
 * 传一张图并换附件编号。任何一步失败都抛 QiniuError（message 是给用户看的原因）。
 * [width] / [height] 是本地解码得到的宽高，七牛回调里没带尺寸时用它们。
 */
export async function uploadPicture(file: File, onProgress?: (pct: number) => void,
  localDims: { width: number; height: number } | null = null): Promise<PicUploaded> {
  const token = await getToken();
  const at = Date.now();
  const ext = extOf(file.type, file.name);
  const key = objectKey('pic/', at, Math.random() * 1000, Math.random() * 1000, ext);
  const fileName = key.slice(key.lastIndexOf('/') + 1);
  const meta = await put(token, key, file.type || 'image/jpeg', fileName, file, onProgress);
  const width = meta.width || localDims?.width || 0;
  const height = meta.height || localDims?.height || 0;
  let saved: unknown;
  let saveFail: 'ok' | Fail = 'ok';
  try {
    saved = await callEndpoint('uploadQiNiuPicNew', {
      params: {
        key, width: String(width), height: String(height),
        size: String(meta.size || file.size), time_stamp: String(Math.floor(at / 1000)),
      },
      timeoutMs: 20_000,
    });
  } catch (e) {
    if (isFail(e)) saveFail = e;
    else saveFail = { kind: 'ResponseUnverified', msg: '响应格式不可识别' };
  }
  const aid = saved && typeof saved === 'object'
    ? String((saved as { data?: { aid?: unknown } }).data?.aid ?? '') : '';
  if (!aid || aid === 'undefined') throw new QiniuError(saveFailReason(saveFail, saved));
  const url = String((saved as { data?: { url?: unknown } }).data?.url ?? '');
  return { aid, url: url.startsWith('http') ? url : '', width, height, key };
}
