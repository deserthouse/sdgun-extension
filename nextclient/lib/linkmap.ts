// F3-3 深链统一：站方 URL → 客户端 hash 路由的唯一映射器。
// 纪律：只映射已登记路由（thread/board/user）；不认识的 URL 返回 null=调用方走外开，
// 不猜板块/用户参数语义。映射器是纯函数（深链契约测试直接打它）。
const SDGUN_HOSTS = new Set(['bbs.sdgun.com.cn', 'app.sdgun.com.cn']);

export function internalRouteFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (!SDGUN_HOSTS.has(u.hostname)) return null;
    const q = u.searchParams;
    // 帖子：viewthread tid / threadWapPage tid（H5 分享页，单 tid 服务端自解析板块）
    const tid = q.get('tid');
    if (tid && /^\d+$/.test(tid)) return `#/thread/${tid}`;
    // 板块：forumdisplay fid（两种官方形态：forumdisplay.php 直 path 与
    // forum.php?mod=forumdisplay——soak 实测圈子 link 为后者，首版只查 pathname 漏映射）
    const fid = q.get('fid');
    if (fid && /^\d+$/.test(fid)
      && (u.pathname.includes('forumdisplay') || q.get('mod') === 'forumdisplay')) {
      return `#/board/${fid}`;
    }
    // 用户：home.php?mod=space&uid=N
    if (q.get('mod') === 'space' && q.get('uid') && /^\d+$/.test(q.get('uid')!)) {
      return `#/user/${q.get('uid')}`;
    }
    return null;
  } catch {
    return null;
  }
}

/** 统一链接分流（R2/WP1-B，BU-01）：站内可映射→同窗 hash 锚（零新标签）；
 *  外站 http(s)→外开；缺 link / 异常协议→null（调用方渲染非链接卡，禁 '#'空页）。
 *  R4-03（alpha.24）：帖子卡片之外的行——通知行、搜圈子的行、收藏行——原先各自拼 href（只判空、或只认
 *  `startsWith('http')`）。站方回 javascript:、data: 或相对路径的 link 时也渲染成可点的链接：相对路径会把
 *  扩展页带到 chrome-extension://<id>/forum.php 的破页。现在都走这一个函数。 */
export function cardLinkTarget(link: unknown): { href: string; external: boolean } | null {
  if (typeof link !== 'string' || !link.trim()) return null;
  if (!/^https?:\/\//i.test(link)) return null; // javascript:/data: 等→不可点
  const route = internalRouteFromUrl(link);
  if (route) return { href: route, external: false };
  return { href: link, external: true };
}

/** B-08（2026-12-05）：「用网页版打开」的个人空间地址。带上 sdgweb=1——这是客户端自己给出的网页版入口，
 *  不再被「论坛链接用客户端打开」接回客户端（takeover.js 见到这个参数就放手），否则开关开着时点了等于没点。 */
export function webProfileUrl(uid: string): string {
  return `https://bbs.sdgun.com.cn/home.php?mod=space&uid=${uid}&sdgweb=1`;
}

/** 批 4R-a（审查报告 §二十七 SL-02）：客户端给出的「网页版」入口都从这里出地址——自动带退出标记 sdgweb=1。
 *  此前各处各拼各的：帖子页 / 板块页错误卡上的「用网页版打开」、登录页与首页的「个人中心」「论坛导读」都不带，
 *  开关开着时点了被接回同一张错误卡、或被当成论坛首页（takeover.js 见到这个参数就放手）。 */
export function webUrl(path: string, params: Record<string, string | number> = {}): string {
  const u = new URL('https://bbs.sdgun.com.cn/' + path.replace(/^\//, ''));
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  u.searchParams.set('sdgweb', '1');
  return u.toString();
}
