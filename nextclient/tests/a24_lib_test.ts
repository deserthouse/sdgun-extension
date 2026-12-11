/* eslint-disable @typescript-eslint/no-explicit-any */
// alpha.24 · 库层单测（纯函数，离线）。由 tests/a24_lib.py 用 esbuild 打包后交给便携 node 运行。
// 覆盖：
//   L1 R4-03 链接闸 cardLinkTarget：javascript: / data: / 相对路径 / 空 → 不可点；站内可映射 → 路由；其余 http(s) → 外开
//   L2 R6-04 clip：超过上限截到上限、末尾带省略号
//   L3 §十四 decodeEntities：接口标题里的 HTML 实体还原
//   L4 / L5 S10 encryptParams：明文按 117 字节分段（不在字中间切）、密文按 76 列换行、结尾补换行、空明文是空串
//   L6 R3-06 newUtdid：22 位、只用字母数字、各个位置都有足够的取值（没有哪一位是常数）
//   L7 R3-09 VisitorListResp：访客行里 user:null 能过
//   L8 R3-15 loadReplyDraftText：以 { 开头但不是 JSON 的纯文本草稿原样读出来
// 每条输出一行 [PASS] / [FAIL]；有 FAIL 时进程退出码 1。
import { cardLinkTarget } from '../lib/linkmap';
import { clip, decodeEntities } from '../lib/format';
import { splitRsaBlocks, encryptParamsText } from '../lib/rsa';
import { newUtdid } from '../lib/guestua';
import { loadReplyDraftText } from '../lib/draft';
import { VisitorListResp } from '../../contracts/api/schemas';

// lib/draft 在调用时才碰 localStorage；这里给一个内存替身
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  get length() { return store.size; },
  key: (i: number) => [...store.keys()][i] ?? null,
};

const results: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail: unknown = ''): void {
  results.push({ name, ok, detail: JSON.stringify(detail) });
}

// ---- L1 链接闸 ----
const dead = ['javascript:alert(1)', ' data:text/html,x', 'ftp://host/f', '/forum.php?mod=forumdisplay&fid=1',
  'forum.php?x', '', '   ', null, undefined, 42, 'HTTPS://evil.example/x?y=1'];
const deadOut = dead.map((v) => cardLinkTarget(v));
check('L1a javascript: / data: / 相对路径 / 空 / 非字符串 → 不可点（null）',
  deadOut.every((o, i) => (i === dead.length - 1 ? o !== null : o === null)), deadOut.map((o) => o && o.href));
check('L1b 站内可映射的链接 → 客户端路由、不外开',
  JSON.stringify(cardLinkTarget('https://bbs.sdgun.com.cn/forum.php?mod=viewthread&tid=5')) === JSON.stringify({ href: '#/thread/5', external: false })
  && JSON.stringify(cardLinkTarget('https://bbs.sdgun.com.cn/forum.php?mod=forumdisplay&fid=42')) === JSON.stringify({ href: '#/board/42', external: false })
  && JSON.stringify(cardLinkTarget('https://bbs.sdgun.com.cn/home.php?mod=space&uid=7')) === JSON.stringify({ href: '#/user/7', external: false }),
  [cardLinkTarget('https://bbs.sdgun.com.cn/forum.php?mod=viewthread&tid=5'), cardLinkTarget('https://bbs.sdgun.com.cn/home.php?mod=space&uid=7')]);
check('L1c 其余 http(s) → 外开', JSON.stringify(cardLinkTarget('https://example.com/a?b=1')) === JSON.stringify({ href: 'https://example.com/a?b=1', external: true }),
  cardLinkTarget('https://example.com/a?b=1'));

// ---- L2 截断 ----
// 实网（2026-12-11）：加省略号之后资讯摘要的结尾仍是「…按需查看。【…」——半个括号不留；实体先还原再数长度
// 样本要让截断处正好落在开括号上（第 79 个字是「【」）：门禁第三轮的红是样本里括号不在截断处、期望却照
// 「会去掉括号」写的，产品对那一份的处理没有错。截断落在表情这类占两个单位的字中间时，不留前半截
const sample = '请各位用户按需查看。' + '后文'.repeat(34) + '【注】' + '后文'.repeat(60);
const clippedSample = clip(sample, 80);
const clippedEmoji = clip('😀'.repeat(41), 80);
check('L2 clip：超长截到上限、末尾是省略号；不超长原样；数字转文字；空值是空串；截断处不留半个括号、不把表情切成两半；先还原实体',
  clip('x'.repeat(100), 80) === `${'x'.repeat(79)}…` && clip('abc', 80) === 'abc' && clip('a'.repeat(80), 80) === 'a'.repeat(80)
  && clip(12, 5) === '12' && clip(null, 5) === '' && clip({ a: 1 }, 5) === ''
  && clippedSample.length === 79 && clippedSample.endsWith('后文…') && !/[【（《“]/.test(clippedSample.slice(-2))
  && clippedEmoji === `${'😀'.repeat(39)}…` && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(clippedEmoji)
  && clip('a&nbsp;b &quot;c&quot;', 80) === 'a\u00a0b "c"' && clip('&quot;3DG&quot;', 4) === '"3D…',
  [clip('x'.repeat(100), 80).length, clippedSample.slice(-8), clippedEmoji.length, clippedEmoji.slice(-3),
   clip('a&nbsp;b &quot;c&quot;', 80), clip('&quot;3DG&quot;', 4)]);

// ---- L3 实体 ----
check('L3 decodeEntities：常见命名实体与数字实体还原，认不出的原样留着',
  decodeEntities('&quot;3DG&quot;') === '"3DG"' && decodeEntities('a &amp; b') === 'a & b'
  && decodeEntities('&#39;x&#39;') === "'x'" && decodeEntities('&#x4E2D;&#25991;') === '中文'
  && decodeEntities('&lt;b&gt; &nbsp;&hellip;') === '<b> \u00a0…' && decodeEntities('&unknown; a & b') === '&unknown; a & b'
  && decodeEntities('&amp;lt;') === '&lt;' && decodeEntities(null) === '',
  [decodeEntities('&quot;3DG&quot;'), decodeEntities('&lt;b&gt; &nbsp;&hellip;'), decodeEntities('&amp;lt;')]);

// ---- L4 分段 ----
const b64len = (s: string): number => Buffer.from(s.replace(/\n/g, ''), 'base64').length;
const long = encryptParamsText(JSON.stringify({ sign: '签'.repeat(60) }));
const short = encryptParamsText(JSON.stringify({ sign: '短签名' }));
check('L4 splitRsaBlocks：每段不超过 117 字节、不把一个字切成两半、接起来是原文',
  splitRsaBlocks('').length === 0
  && splitRsaBlocks('a'.repeat(117)).length === 1
  && splitRsaBlocks('a'.repeat(118)).map((s) => s.length).join(',') === '117,1'
  && splitRsaBlocks('字'.repeat(40)).map((s) => s.length).join(',') === '39,1'
  && splitRsaBlocks('😀'.repeat(30)).map((s) => [...s].length).join(',') === '29,1'
  && splitRsaBlocks('混合a字b😀c'.repeat(40)).join('') === '混合a字b😀c'.repeat(40)
  && splitRsaBlocks('混合a字b😀c'.repeat(40)).every((s) => new TextEncoder().encode(s).length <= 117),
  [splitRsaBlocks('字'.repeat(40)).map((s) => s.length), splitRsaBlocks('😀'.repeat(30)).map((s) => [...s].length)]);
// 明文的字节数（各段字节相加）
const plainBytes = (s: string): number => splitRsaBlocks(s).reduce((n, b) => n + new TextEncoder().encode(b).length, 0);
check('L5 encryptParamsText：密文是整块（128 字节一块，多段时所有段都在）、每行不超过 76 列、结尾补换行、空明文是空串',
  encryptParamsText('') === '' && b64len(short) === 128 && b64len(long) === 256
  && plainBytes(JSON.stringify({ sign: '签'.repeat(60) })) === 191
  && short.endsWith('\n') && long.endsWith('\n')
  && short.split('\n').every((l) => l.length <= 76) && long.split('\n').every((l) => l.length <= 76)
  && short.split('\n')[0].length === 76
  // 「=」只允许出现在整段的末尾（各段的 Base64 直接拼起来的话，第一个「=」后面还有 172 个字符）
  && [short, long].every((s) => { const t = s.replace(/\n/g, ''); return t.indexOf('=') >= t.length - 2; }),
  { shortBytes: b64len(short), longBytes: b64len(long), shortLines: short.split('\n').map((l) => l.length), longLines: long.split('\n').map((l) => l.length) });

// ---- L6 标识 ----
const ids = Array.from({ length: 400 }, () => newUtdid());
const posDistinct = [0, 5, 12, 21].map((i) => new Set(ids.map((s) => s[i])).size);
check('L6 newUtdid：22 位、只用字母数字、400 个互不相同、抽查的四个位置各有 60 种以上取值',
  ids.every((s) => /^[0-9A-Za-z]{22}$/.test(s)) && new Set(ids).size === 400 && posDistinct.every((n) => n >= 60),
  { posDistinct, unique: new Set(ids).size, sample: ids.slice(0, 3) });

// ---- L7 schema ----
const nullRow = VisitorListResp.safeParse({ success: true, list: [
  { user_id: '', name: '已注销', head: '', visit_time_str: '昨天', visit_des: '', user: null }] });
const okRow = VisitorListResp.safeParse({ success: true, list: [
  { user: { user_id: '7', name: '甲', head: '' }, visit_time_str: '昨天' }] });
const badRow = VisitorListResp.safeParse({ success: true, list: [{ user: { name: 42 } }] });
check('L7 R3-09 VisitorListResp：user:null 的行能过，正常行照旧能过，字段类型不对仍然不过',
  nullRow.success && okRow.success && !badRow.success,
  { nullRow: nullRow.success, okRow: okRow.success, badRow: badRow.success });

// ---- L8 草稿 ----
store.set('sdg2.draft.t.1', '{不是 JSON 的纯文本草稿');
store.set('sdg2.draft.t.2', JSON.stringify({ content: 'JSON 里的正文' }));
store.set('sdg2.draft.t.3', '没有花括号的旧纯文本');
store.set('sdg2.draft.t.4', '[1,2]');
check('L8 R3-15 以 { 开头但不是 JSON 的草稿原样读出来；JSON 的读 content；不以 { 开头的旧文本原样；没有的是空串',
  loadReplyDraftText('sdg2.draft.t.1') === '{不是 JSON 的纯文本草稿' && loadReplyDraftText('sdg2.draft.t.2') === 'JSON 里的正文'
  && loadReplyDraftText('sdg2.draft.t.3') === '没有花括号的旧纯文本' && loadReplyDraftText('sdg2.draft.t.4') === '[1,2]'
  && loadReplyDraftText('sdg2.draft.t.none') === '',
  [loadReplyDraftText('sdg2.draft.t.1'), loadReplyDraftText('sdg2.draft.t.2'), loadReplyDraftText('sdg2.draft.t.4')]);

for (const r of results) console.log(`${r.ok ? '[PASS]' : '[FAIL]'} ${r.name} | ${r.detail}`);
const bad = results.filter((r) => !r.ok);
console.log(`\na24_lib ${bad.length === 0 ? 'PASS' : `FAIL: ${bad.length} red`} / ${results.length}`);
process.exit(bad.length === 0 ? 0 : 1);
