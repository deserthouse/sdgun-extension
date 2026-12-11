// W2 推广批（T1-1）：基础格式化层——相对时间与计数。
// 口径：unix 秒（10 位）识别为时间戳；已格式化字符串原样透传（服务端
// lastpost 等字段形态混排，R-A0/账本既有认知）。

const NL = 10 ** 9; // 2001-09-09：低于此值不是合理 unix 秒

/** 当文字显示的字段：字符串原样、有限的数字转成字符串，别的（null、false、对象、数组、NaN）一律当空。
 * R1-5（账本 U05）起列表行的字段值不再被接口层卡严——`String(false ?? '')` 会把 false 显示成 "false"，
 * 所以显示用的字段都走这里，不直接 String()。 */
export function textOf(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}

/** 截断处不留下半个括号：切完之后结尾要是开括号一类的字（【（《“「『），连同它前面的空白一起去掉再加省略号。
 * 实网（2026-12-11）：加省略号之后资讯摘要的结尾仍是「…按需查看。【…」。 */
const DANGLING_OPEN = /[\s【（《“‘「『[(<{]+$/u;

/** 预览一类的文字最多显示 max 个字：超了就截到 max - 1 个字再加「…」。
 * R6-04（alpha.24，上机黑盒 R6）：资讯卡的摘要原先是 `slice(0, 80)` 硬切，结尾停在「…按需查看。【注」，
 * 看不出是被截的还是原文就这样。各处预览行（资讯摘要、板块说明、签名、通知与私信预览、搜索结果说明）同一个写法。
 * 先还原实体再数长度（接口给的这类文字里会带 `&nbsp;`、`&quot;`）。
 * 截断处不把一个占两个单位的字（表情这一类）切成两半：切完末尾落单的前半截去掉。 */
export function clip(v: unknown, max: number): string {
  const t = decodeEntities(textOf(v));
  if (t.length <= max) return t;
  const cut = Math.max(1, max - 1);
  let room = t.slice(0, cut).replace(DANGLING_OPEN, '') || t.slice(0, cut);
  const last = room.charCodeAt(room.length - 1);
  if (room.length > 1 && last >= 0xD800 && last <= 0xDBFF) room = room.slice(0, -1);
  return `${room}…`;
}

/** 接口给的标题有时带 HTML 实体（板块 198 的一行标题里是 &quot;3DG&quot;），页面上原来原样显示。
 * 显示用的标题、板块名走这里还原：常见的那几个命名实体与数字实体；认不出的原样留着。 */
const ENTITY_RE = /&(?:#(\d+)|#x([0-9a-f]+)|(quot|amp|lt|gt|apos|nbsp|hellip|mdash|ndash|ldquo|rdquo|lsquo|rsquo));/gi;
const NAMED_ENTITY: Record<string, string> = {
  quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: '\u00a0', hellip: '…',
  mdash: '—', ndash: '–', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
};

export function decodeEntities(v: unknown): string {
  return textOf(v).replace(ENTITY_RE, (m, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name) return NAMED_ENTITY[name.toLowerCase()] ?? m;
    const cp = parseInt(dec ?? hex ?? '', dec ? 10 : 16);
    return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
  });
}

export function formatTime(input: unknown, now = Date.now()): string {
  if (input === null || input === undefined || input === '') return '';
  if (typeof input === 'boolean') return '';   // 没有时间时接口偶尔回 false（账本 U05 的实测形态）
  if (typeof input === 'number' || (typeof input === 'string' && /^\d{10}$/.test(input.trim()))) {
    const n = Number(input);
    if (n >= NL) {
      const ms = n * 1000;
      const diff = now - ms;
      if (diff < 0) return formatAbs(ms);
      if (diff < 60_000) return '刚刚';
      if (diff < 3600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
      if (diff < 86_400_000) return `${Math.floor(diff / 3600_000)} 小时前`;
      if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
      return formatAbs(ms);
    }
    if (typeof input === 'number') return '';  // 不够长的数字不是时间戳，不当时间显示
  }
  // 服务端已经拼好的带年份的日期串（楼层是 "2026-8-12 23:13:50"）：按时间戳同一个写法排——今年的写月日时分，
  // 往年的只写年月日（R2-2，账本 U29）。别的字符串（"昨天19:06"、"7小时前"、只有月日的 "11-25"）原样透传——
  // 没有年份的信息，这里补不出来；列表行与资讯行都另带时间戳，页面优先用时间戳
  if (typeof input === 'string') {
    const m = input.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) return formatAbs(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0)).getTime());
  }
  return String(input);
}

function formatAbs(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (d.getFullYear() === now.getFullYear()) {
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return ymd;
}

// 计数的显示口径（R2-2，账本 U29）：不足一万写完整数字；一万到一亿用「万」（不足一百万保留一位小数，往上取整）；一亿及以上用「亿」。
//
// 接口给的计数有四种形态（2026-11-29 实网）：数字（128）、数字串（"8493"）、带单位（"3.6万"）、
// 带单位或数字再加「阅读」二字（"341阅读"、"1.1万阅读"——帖子行的阅读数全是这一种）。
// S2/F1 当时的契约是「带字的字符串原样透传」，为的是不再把 "67.8万阅读" 截成 "看 3.6"（三轮 P1 互证）。
// 现在改成：认得出的一律按同一个口径重写——此前原样透传让同一屏里既有「帖 659766」又有「68.2万阅读」、
// 每一行都写着「看 341阅读」；认不出的（空、横线、别的文字）仍然原样透传，绝不截掉后半截。
const COUNT_UNIT = { 万: 1e4, 亿: 1e8 } as const;
const COUNT_RE = /^(-?\d+(?:\.\d+)?)\s*(万|亿)?\s*(阅读|回复|评论|次|人|个|帖|条|粉丝|关注)?$/;
const GROUPED_RE = /^-?\d{1,3}(,\d{3})+(?:\.\d+)?$/;

/** 把接口给的计数解析成数值（形态见上面）；认不出返回 null */
function parseCount(input: unknown): number | null {
  if (input === null || input === undefined || input === '') return null;
  const str = String(input).trim();
  if (/^-?\d+(?:\.\d+)?$/.test(str)) return Number(str);
  if (GROUPED_RE.test(str)) return Number(str.replace(/,/g, ''));      // 已经带千分位的，照旧认
  const m = str.match(COUNT_RE);
  if (m) return Math.round(Number(m[1]) * (m[2] ? COUNT_UNIT[m[2] as keyof typeof COUNT_UNIT] : 1));
  return null;
}

export function formatCount(input: unknown): string {
  if (input === null || input === undefined || input === '') return '';
  const n = parseCount(input);
  if (n === null || !Number.isFinite(n)) return String(input).trim();
  return formatNumber(n);
}

function formatNumber(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e8) return `${Math.round(n / 1e7) / 10}亿`;
  if (a >= 1e4) {
    const w = n / 1e4;
    return `${a >= 1e6 ? Math.round(w) : Math.round(w * 10) / 10}万`;
  }
  return String(n);
}

// S2/F1 配套：热榜排序用数值解析，认的和 formatCount 是同一批形态，认不出一律 0。
// 此前这里只认纯数字和「N万」——真实站点的阅读数是 "9612阅读"，不带「万」的被当成 0
// （2026-11-29 实网复验：热榜因此只按回复数和「万级」阅读排）
export function parseCountNum(input: unknown): number {
  const n = parseCount(input);
  return n !== null && Number.isFinite(n) ? n : 0;
}
