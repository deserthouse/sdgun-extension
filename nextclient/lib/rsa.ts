// 协议加密（E1-6）：登录密码密文与 mag-ss-key。与 rsalab/lib/guestua 同一公开常量口径
// （Android SdApi.kt 只读引用）；jsencrypt 打包（E00-2 双向互验通过）。
// 形态定案：密码=76 列换行+尾换行（android.util.Base64.DEFAULT 实测语义）；
// mag-ss-key=单行无换行。
import { JSEncrypt } from 'jsencrypt';

const OFFICIAL_PUBKEY_B64 =
  'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC7qPCn9w81CW7I9dbc+0YReFNEkiP/' +
  'x7nTs5lAw+hLXmLsxNZtE/2kFN2XK3jcFOw6TSq/EbGhC9CD51q6n1B4AyfId+aGgB52ejR' +
  'UrxvK+JOEWJrzXCbIOZg0QLfai+tFkmTi5jK91mQpX2di6xhiMk18gwnBmmNQQrSlEr1YgwIDAQAB';

function rsaEncryptB64(plain: string): string {
  const j = new JSEncrypt();
  j.setPublicKey(OFFICIAL_PUBKEY_B64);
  const out = j.encrypt(plain);
  if (out === false) throw new Error('rsa encrypt failed');
  return out;
}

export function encryptPassword(plain: string): string {
  const b64 = rsaEncryptB64(plain);
  const lines = b64.match(/.{1,76}/g) ?? [];
  return lines.join('\n') + '\n';
}

export function magSsKey(unixSec: number): string {
  return rsaEncryptB64(`shuidan,${unixSec}`);
}

// N-C/G4 updateUser v4 契约（SimpleEditActivity:148 实证）：params=RSA 加密的
// JSON 字符串（contentKey=sign 等）。与登录密码同一公钥基础设施。
// S10（alpha.24，独立复审存疑，核实成立）：明文超过一个 RSA 块（1024 位、PKCS1、117 字节）时加密失败。
// 改签名的输入框允许 60 个字，`{"sign":"…"}` 只要超过约 35 个汉字就超限——点「保存签名」什么也不发生
// （抛出来的错没有接）。官方的算法是分段加密（jadx `StrUtil.encryptData` / `MagRsaEncryptUtil.encrypt`，
// 安卓端 SdApi.encryptParams 同构）：明文按 117 字节一段逐段加密、密文首尾相接，再按 Base64.DEFAULT
// 编码——每 76 字符换行、结尾补换行，与登录密码同一个口径。这里按字符边界分段（每段不超过 117 字节，
// 不把一个字切成两半）：服务端是逐块解密后把明文接起来，段在哪里切开不影响结果。
// 空明文返回空串（官方同）。
export function encryptParams(obj: Record<string, string>): string {
  return encryptParamsText(JSON.stringify(obj));
}

const RSA_BLOCK = 117;

export function splitRsaBlocks(plain: string): string[] {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of plain) {
    const n = enc.encode(ch).length;
    if (curBytes + n > RSA_BLOCK) {
      out.push(cur);
      cur = '';
      curBytes = 0;
    }
    cur += ch;
    curBytes += n;
  }
  if (cur) out.push(cur);
  return out;
}

export function encryptParamsText(plain: string): string {
  if (!plain) return '';
  // 每段的密文先还原成字节、首尾相接，再整体编码一次。不能把各段自己的 Base64 直接拼起来：
  // 一块 128 字节的密文编出来结尾带一个「=」，拼起来之后解码器读到第一个「=」就停了，后面的段全丢
  // （库层单测 L5 量出来的：两段拼完只解得回 128 字节）
  const parts = splitRsaBlocks(plain).map((b) => b64ToBytes(rsaEncryptB64(b)));
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  const lines = bytesToB64(all).match(/.{1,76}/g) ?? [];
  return lines.join('\n') + '\n';
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: Uint8Array): string {
  const CH = 0x8000; // 分段转，免得大段密文把参数个数撑爆
  let bin = '';
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}

export const LOGIN_URL = 'https://mag1.sdgun.net/mag/user/v1/user/login';
export const USERINFO_URL = 'https://mag1.sdgun.net/mag/user/v1/User/getUserInfo';
