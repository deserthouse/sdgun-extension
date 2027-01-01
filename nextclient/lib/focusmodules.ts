// 批 5（2027-01-01，审查报告 §三十八 38.2）：聚焦页的官方模块——纯函数。
// 配置 → 模块、各块的内容、槽位的高宽比（官方的算法：jadx 里 PicSlideColorDataView.setViewStyle 与 BannerDataView）、
// 链接怎么走（38.2 那张表）。与安卓那一份（feature/feed/FocusModules.kt）同一张表、同一套算法；
// 真值表在 nextclient/tests/b5_lib_test.ts（tests/b5_lib.py 驱动）。形态是 2027-01-01 以游客身份取的（38.1）。

/** 配置里挑出来的模块（内容还没取）。ratio 是宽比高 */
export type ModuleSpec =
  | { kind: 'carousel'; order: number; place: string; ratio: number }
  | { kind: 'tools'; order: number }
  | { kind: 'banner'; order: number; pic: string; ratio: number; link: string }
  | { kind: 'notice'; order: number; icon: string | null; source: number; limit: number };

export interface CarouselSlide { id: string; title: string; pic: string; link: string }
export interface NoticeLine { id: string; title: string; link: string }
export interface ModuleTool { title: string; pic: string | null; link: string }

/** 「全部工具」那一项（magapp://toollist）在官方里是打开这一页的入口，面板里不列它自己 */
export const TOOL_LIST_LINK = 'magapp://toollist';

/** 文字只写一处：界面、库层单测、离线套件共用 */
export const MODULE_TEXT = {
  toolsTitle: '常用工具',
  toolsAll: '全部',
  toolsSheetTitle: '全部工具',
  toolsLoading: '加载中…',
  toolsFailed: '工具列表加载失败',
  retry: '重试',
  adTag: '广告',
  noticeLabel: '公告',
  appOnlyHint: '仅官方 App',
  ok: '知道了',
  /** 点了官方客户端独有的功能：说明一句 */
  appOnlyNote: (name: string): string => {
    const who = name.trim();
    return `${who ? `「${who}」` : '这一项'}是官方客户端里的功能，这个扩展里做不了。`;
  },
} as const;

const str = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t !== '' && t !== 'null' ? t : null;
};

/** 数字字段：站点把空值写成空串（`sh = ''`）时取不成，连同缺的一律当 0 */
const int = (v: unknown): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'string') {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
};

/** 编号字段：站点给字符串也给数字（轮播的 id 是数字，公告的 id 是字符串），一律收成字符串；空的、null 的收成空串 */
const idOf = (v: unknown): string => str(v) ?? (typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/**
 * 轮播槽位的高÷宽，照官方 PicSlideColorDataView.setViewStyle 的表（jadx 源码，2027-01-01 读的）：
 * show_type_select 为 3 时 style 1 / 2 / 3 / 5 = 156/328、111/328、68/328、自定（sh/sw，缺省同 style 1）；
 * 为 2 时 164/345、117/345、67/345、自定；其余（含 1）7/16、5/16、3/16、自定。style 是别的数按 1 算。
 */
export function carouselHeightOverWidth(showTypeSelect: number, style: number, sh: number, sw: number): number {
  const custom = sh > 0 && sw > 0 ? [sh, sw] : null;
  if (showTypeSelect === 3) {
    if (style === 2) return 111 / 328;
    if (style === 3) return 68 / 328;
    if (style === 5) return custom ? custom[0] / custom[1] : 156 / 328;
    return 156 / 328;
  }
  if (showTypeSelect === 2) {
    if (style === 2) return 117 / 345;
    if (style === 3) return 67 / 345;
    if (style === 5) return custom ? custom[0] / custom[1] : 164 / 345;
    return 164 / 345;
  }
  if (style === 2) return 5 / 16;
  if (style === 3) return 3 / 16;
  if (style === 5) return custom ? custom[0] / custom[1] : 7 / 16;
  return 7 / 16;
}

/**
 * 横幅的高÷宽，照官方 BannerDataView：style "1" = 1:1、"2" = 3:4、"3" = 9:16、"4" = 1:4、"5" = 1:5、
 * "6" = 自定（custom_height_ratio ÷ custom_width_ratio，缺一个按 1:4）；别的、空的按 1:4。眼下站点的是 "5"。
 */
export function bannerHeightOverWidth(style: string | null | undefined, widthRatio: number, heightRatio: number): number {
  switch (style) {
    case '1': return 1;
    case '2': return 3 / 4;
    case '3': return 9 / 16;
    case '4': return 1 / 4;
    case '5': return 1 / 5;
    case '6': return widthRatio > 0 && heightRatio > 0 ? heightRatio / widthRatio : 1 / 4;
    default: return 1 / 4;
  }
}

/**
 * 频道配置（channelConfigById 的回答）→ 要画的模块，次序照配置。show=false 的不画；不认识的类型跳过；
 * 缺关键字段的（轮播没有 place、公告没有 source、横幅没有图）也跳过。没有 operative_config 数组回空表
 * （取不到与「没有模块」在数据层分：那是九态的事，这里只管形态）。
 */
export function moduleSpecs(config: unknown): ModuleSpec[] {
  const data = (config as { data?: { operative_config?: unknown } } | null | undefined)?.data;
  const mods = data?.operative_config;
  if (!Array.isArray(mods)) return [];
  const out: ModuleSpec[] = [];
  mods.forEach((m: unknown, i: number) => {
    if (!m || typeof m !== 'object') return;
    const o = m as Record<string, unknown>;
    if (o.show === false) return;
    const type = str(o._type);
    if (type === 'pic_slide') {
      const place = str(o.place);
      if (!place) return;
      const how = carouselHeightOverWidth(int(o.show_type_select), int(o.style), int(o.sh), int(o.sw));
      out.push({ kind: 'carousel', order: i, place, ratio: 1 / how });
    } else if (type === 'user_tool') {
      out.push({ kind: 'tools', order: i });
    } else if (type === 'banner_component') {
      const first = Array.isArray(o.items) ? o.items[0] as Record<string, unknown> | undefined : undefined;
      const pic = first ? str(first.pic) : null;
      if (!first || !pic) return;
      const how = bannerHeightOverWidth(str(o.style), int(o.custom_width_ratio), int(o.custom_height_ratio));
      out.push({ kind: 'banner', order: i, pic, ratio: 1 / how, link: str(first.link) ?? '' });
    } else if (type === 'rolling_notice') {
      const source = int(o.source);
      if (source <= 0) return;
      out.push({ kind: 'notice', order: i, icon: str(o.pic_tburl), source, limit: Math.max(1, int(o.limit)) });
    }
  });
  return out;
}

/** 轮播位的回答（list）→ 要画的几张：没有图的那几张不画（pic_arr 空的，站点没给地址） */
export function carouselSlides(body: unknown): CarouselSlide[] {
  const list = (body as { list?: unknown } | null)?.list;
  if (!Array.isArray(list)) return [];
  const out: CarouselSlide[] = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const o = it as Record<string, unknown>;
    const arr = Array.isArray(o.pic_arr) ? o.pic_arr[0] as Record<string, unknown> | undefined : undefined;
    const pic = arr ? str(arr.url) : null;
    if (!pic) continue;
    out.push({ id: idOf(o.id), title: str(o.title) ?? '', pic, link: str(o.link) ?? '' });
  }
  return out;
}

/** 公告的回答（信息流那一族的 list）→ 前 limit 条：没有标题的不算 */
export function noticeLines(body: unknown, limit: number): NoticeLine[] {
  const list = (body as { list?: unknown } | null)?.list;
  if (!Array.isArray(list)) return [];
  const out: NoticeLine[] = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const o = it as Record<string, unknown>;
    const title = str(o.title);
    if (!title) continue;
    out.push({ id: idOf(o.id), title, link: str(o.link) ?? '' });
  }
  return out.slice(0, Math.max(1, limit));
}

const toolsOf = (arr: unknown): ModuleTool[] => {
  if (!Array.isArray(arr)) return [];
  const out: ModuleTool[] = [];
  for (const it of arr) {
    if (!it || typeof it !== 'object') continue;
    const o = it as Record<string, unknown>;
    const title = str(o.title);
    if (!title) continue;
    out.push({ title, pic: str(o.pic), link: str(o.link) ?? '' });
  }
  return out;
};

/** 常用工具（toolsDefaultGetFour 的 list） */
export const defaultTools = (body: unknown): ModuleTool[] => toolsOf((body as { list?: unknown } | null)?.list);

/** 全部工具（toolsAllGet 的 data.all[].items，各组接起来）：「全部工具」自己那一项不列 */
export function allTools(body: unknown): ModuleTool[] {
  const groups = (body as { data?: { all?: unknown } } | null)?.data?.all;
  if (!Array.isArray(groups)) return [];
  const out: ModuleTool[] = [];
  for (const g of groups) {
    for (const t of toolsOf((g as { items?: unknown } | null | undefined)?.items)) {
      if (t.link.trim().toLowerCase() !== TOOL_LIST_LINK) out.push(t);
    }
  }
  return out;
}

/** 模块里的一个链接去哪（审查报告 38.2「链接怎么走」）。null = 不可点 */
export type ModuleTarget =
  | { kind: 'thread'; tid: string; pid: string | null }
  | { kind: 'board'; fid: string }
  | { kind: 'user'; uid: string }
  | { kind: 'login' }
  | { kind: 'web'; href: string }
  | { kind: 'external'; href: string }
  | { kind: 'app-only'; name: string };

/** 站方的主机：论坛这一族与接口 / 图床的两个域，加上 magcloud（站点的 H5 功能页挂在它的子域上） */
const SITE_DOMAINS = ['sdgun.com.cn', 'sdgun.net', 'magcloud.net'];
const MAG1 = 'https://mag1.sdgun.net';
const BBS = 'bbs.sdgun.com.cn';

const hostIn = (host: string, domains: string[]): boolean => domains.some((d) => host === d || host.endsWith(`.${d}`));

const positiveInt = (v: string | null | undefined): string | null =>
  (v && /^\d+$/.test(v) && Number(v) > 0 ? v : null);

/** shuidan:// 的三种站点自己也给的形态（帖子 / 板块 / 用户）→ 应用里的页面；其余是官方客户端里的功能 */
function shuidanTarget(body: string, name: string): ModuleTarget {
  const qAt = body.indexOf('?');
  const host = (qAt >= 0 ? body.slice(0, qAt) : body).replace(/\/+$/, '').toLowerCase();
  const q = new URLSearchParams(qAt >= 0 ? body.slice(qAt + 1) : '');
  if (host === 'forumthread') {
    const tid = positiveInt(q.get('tid'));
    return tid ? { kind: 'thread', tid, pid: positiveInt(q.get('pid')) } : { kind: 'app-only', name };
  }
  if (host === 'forumthreadlist') {
    const fid = positiveInt(q.get('fid'));
    return fid ? { kind: 'board', fid } : { kind: 'app-only', name };
  }
  if (host === 'user' || host === 'userhome') {
    const uid = positiveInt(q.get('uid'));
    return uid ? { kind: 'user', uid } : { kind: 'app-only', name };
  }
  return { kind: 'app-only', name };
}

/** http(s) 地址里解析器认得的站内形态 → 应用里的页面；没有回 undefined（往下按主机分流） */
function webNativeTarget(url: string): ModuleTarget | undefined {
  let u: URL;
  try { u = new URL(url); } catch { return undefined; }
  const host = u.hostname.toLowerCase();
  const path = u.pathname;
  const lower = path.toLowerCase();
  const num = (k: string): string | null => positiveInt(u.searchParams.get(k));
  const mod = (u.searchParams.get('mod') ?? '').toLowerCase();
  // 官方接口域（mag1 / app）：只有帖页那两种路径
  if (host === 'mag1.sdgun.net' || host === 'app.sdgun.com.cn') {
    if (lower.endsWith('threadviewpage') || lower.endsWith('threadwappage')) {
      const tid = num('tid');
      return tid ? { kind: 'thread', tid, pid: num('pid') } : undefined;
    }
    return undefined;
  }
  // 论坛域：viewthread / 伪静态短链 / forumdisplay / 个人空间
  if (host === BBS || host.endsWith('.sdgun.com.cn')) {
    const m1 = /(?:^|\/)thread-(\d+)(?:-\d+-\d+)?\.html/i.exec(path) ?? /(?:^|\/)t-(\d+)\.html/i.exec(path);
    if (m1) return { kind: 'thread', tid: m1[1], pid: null };
    if (lower.includes('forum.php') && mod === 'viewthread') {
      const tid = num('tid');
      return tid ? { kind: 'thread', tid, pid: num('pid') } : undefined;
    }
    if (lower.includes('forum.php') && mod === 'forumdisplay') {
      const fid = num('fid');
      return fid ? { kind: 'board', fid } : undefined;
    }
    const m2 = /space-uid-(\d+)\.html/i.exec(path);
    if (m2) return { kind: 'user', uid: m2[1] };
    if (mod === 'space') {
      const uid = num('uid');
      if (uid) return { kind: 'user', uid };
    }
  }
  return undefined;
}

/** 站内的网页在新标签页里开：论坛域的地址带上退出标记 sdgweb=1（lib/linkmap 的 webUrl 同一个口径），接管脚本见到就放手 */
function webHref(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host === BBS || host.endsWith('.sdgun.com.cn')) u.searchParams.set('sdgweb', '1');
    return u.toString();
  } catch {
    return url;
  }
}

/**
 * 判的次序（与安卓的 ModuleLinks.classify 同一张表）：
 * 1. 空的 → null；magapp:// → app-only。
 * 2. shuidan://：帖子 / 板块 / 用户三种走应用里的页面；其余（关注动态、附近频道、官方群聊、卡包）→ app-only——先于 needlogin 判：
 *    登了也开不了，不把人送去登录页。
 * 3. 以 / 开头的相对地址补成 https://mag1.sdgun.net + 路径。
 * 4. http(s)：帖子 / 板块 / 用户（forum.php 的两种、官方接口域的 threadViewPage）走应用里的页面，不带 needlogin 的判断——
 *    帖子页自己有「要登录」的脸。
 * 5. 站方的主机（sdgun.com.cn、sdgun.net、*.magcloud.net）上带 needlogin=1 而现在没登录 → login（先进「我的」的登录表单）；
 *    站方的主机 → web（新标签页）；其余 → external（站外，新标签页）。needlogin 只对站内的页面有意义。
 * 6. 别的协议 → null。
 */
export function moduleLinkTarget(link: unknown, loggedIn: boolean, name = ''): ModuleTarget | null {
  if (typeof link !== 'string') return null;
  const t = link.trim();
  if (!t) return null;
  const lower = t.toLowerCase();
  if (lower.startsWith('magapp://')) return { kind: 'app-only', name };
  if (lower.startsWith('shuidan://')) return shuidanTarget(t.slice('shuidan://'.length), name);
  const url = t.startsWith('/') ? MAG1 + t : t;
  if (!/^https?:\/\//i.test(url)) return null;
  const native = webNativeTarget(url);
  if (native) return native;
  let host: string;
  let needLogin = false;
  try {
    const u = new URL(url);
    host = u.hostname.toLowerCase();
    needLogin = [...u.searchParams].some(([k, v]) => k.toLowerCase() === 'needlogin' && (v === '1' || v.toLowerCase() === 'true'));
  } catch {
    return null;
  }
  if (!hostIn(host, SITE_DOMAINS)) return { kind: 'external', href: url };
  if (needLogin && !loggedIn) return { kind: 'login' };
  return { kind: 'web', href: webHref(url) };
}

/** 链接怎么画：应用里的页面是同窗的 hash 锚（external=false）；站内网页与站外是新标签页（external=true）；这里打不开的没有链接 */
export function moduleHref(t: ModuleTarget | null): { href: string; external: boolean } | null {
  if (!t) return null;
  switch (t.kind) {
    case 'thread': return { href: t.pid ? `#/thread/${t.tid}/${t.pid}` : `#/thread/${t.tid}`, external: false };
    case 'board': return { href: `#/board/${t.fid}`, external: false };
    case 'user': return { href: `#/user/${t.uid}`, external: false };
    case 'login': return { href: '#/my', external: false };
    case 'web': case 'external': return { href: t.href, external: true };
    default: return null;
  }
}

/** 轮播图上写不写「广告」：链接不在站方的主机上就写。看的是登录之后它会去哪——needlogin 不改变「是不是站外」 */
export const carouselIsAd = (link: string): boolean => moduleLinkTarget(link, true)?.kind === 'external';

/** 到末页回第一页 */
export const nextCarouselPage = (current: number, count: number): number => (count <= 1 ? 0 : (current + 1) % count);
