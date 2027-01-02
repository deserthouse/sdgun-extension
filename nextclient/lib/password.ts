// 批 6 ② 浏览器补充（审查报告 §四十二 42.5）：修改密码的两步（jadx ChangePasswordActivity 同构）。纯函数，离线套件可测。
// ① 给绑定的手机号发验证码：changePswdPhoneCode（表单 country_code / phone；区号 = 站点配置里只有的一项：中国 86，
//    2027-01-02 实取 Index/config 的 country_code）；② 验证码 + 新密码：changePassword（表单 phone / password = encryptPassword(新密码) / code）。
//    成功之后官方即登出。原来那张卡发的是 oldpassword / newpassword（静态推断），对真端点发不成立。

/** 站点配置 Index/config 的 country_code 只有一项：中国 86（2027-01-02 实取）。配置里多了别的国家再做区号选择 */
export const COUNTRY_CODE = '86';

/** 手机号打码（官方同构：11 位 → 前 3 位 + **** + 后 4 位；别的位数留两头、中间打星；太短的全打星） */
export function maskPhone(phone: string): string {
  if (!phone) return '';
  if (phone.length <= 4) return '*'.repeat(phone.length);
  const head = phone.length === 11 ? 3 : Math.min(3, Math.floor(phone.length / 4));
  const tail = phone.length === 11 ? 4 : Math.min(4, Math.floor(phone.length / 4));
  return phone.slice(0, head) + '*'.repeat(phone.length - head - tail) + phone.slice(phone.length - tail);
}

/** 用户资料里的手机号（getUserInfo 的 phone；2027-01-02 登录态实取是 11 位、全数字、不带星号）：全数字才收，别的不收 */
export function phoneOf(info: Record<string, unknown> | null | undefined): string | null {
  const v = info?.phone;
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  return s && /^\d+$/.test(s) ? s : null;
}

/** 用户自己填的手机号：只收数字（去掉空白），5 ~ 20 位 */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D+/g, '');
  return digits.length >= 5 && digits.length <= 20 ? digits : null;
}

/** 发验证码那一步拦着不发的原因（null = 可以发） */
export function codeBlocker(phoneKnown: string | null, typedPhone: string): string | null {
  if (phoneKnown) return null;
  return normalizePhone(typedPhone) ? null : '请输入绑定的手机号';
}

/** 第二步拦着不提交的原因（null = 可以提交）。官方只查三样非空；这里多查一条「两遍一样」 */
export function resetBlocker(code: string, password: string, again: string): string | null {
  if (!code.trim()) return '验证码没填';
  if (!password) return '新密码没填';
  if (password !== again) return '两次输入的密码不一样';
  return null;
}

/** 两个请求的参数（[encrypt] = 密码加密，与登录同一套；测试里换成记录明文的假加密） */
export function codeParams(phone: string): Record<string, string> {
  return { country_code: COUNTRY_CODE, phone };
}
export function changeParams(phone: string, newPassword: string, code: string, encrypt: (plain: string) => string): Record<string, string> {
  return { phone, password: encrypt(newPassword), code: code.trim() };
}
