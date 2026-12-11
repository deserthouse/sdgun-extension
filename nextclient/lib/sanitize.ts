// 正文 HTML 清洗（G2/F-安全红线）：渲染端 DOMPurify（有 DOM 处，绝不在 SW）。
// 白名单：图片只放行站方图域（picapp/bbs 附件），其余协议/脚本/表单一律剥离。
import DOMPurify from 'dompurify';

// 白名单=协议级 http/https（含 data:image/ 例外——由 DOMPurify hook 处理；
// 论坛正文大量外链图床，不做域级限制；渲染统一 referrerpolicy=no-referrer 兜隐私）。
// S6：旧注释「只放行站方图域」与实现不符——已对齐实况。
const ALLOWED_IMG = /^https?:\/\//i;

// R3-10（alpha.24）：正文里的 style 只留文字一类的声明。能抢版面的声明——position 不是 static/relative、
// z-index、top/left/right/bottom/inset、transform、filter、animation、transition、pointer-events、float——
// 一律去掉：否则一条 style="position:fixed;inset:0;z-index:…" 的正文就能盖住整个客户端界面
//（挡住点击、伪装界面）。DOMPurify 放行 style，但不洗 CSS 值。
const LAYOUT_PROPS = /^(z-index|top|left|right|bottom|inset.*|transform.*|translate.*|rotate.*|scale.*|perspective.*|filter|backdrop-filter|mix-blend-mode|pointer-events|animation.*|transition.*|contain|will-change|float|clear)$/i;

function styleWithoutLayout(css: string): string {
  const probe = document.createElement('span');
  probe.style.cssText = css;
  for (let i = probe.style.length - 1; i >= 0; i -= 1) {
    const prop = probe.style[i];
    if (!prop) continue;
    if (prop === 'position') {
      const v = (probe.style.getPropertyValue('position') || '').trim().toLowerCase();
      if (v !== 'static' && v !== 'relative') probe.style.removeProperty('position');
    } else if (LAYOUT_PROPS.test(prop)) {
      probe.style.removeProperty(prop);
    }
  }
  return probe.style.cssText.trim();
}

// img src 域白名单钩子（模块级注册一次；sanitize 时自动生效）
// eslint-disable-next-line @typescript-eslint/no-explicit-any
DOMPurify.addHook('afterSanitizeAttributes', (node: any) => {
  if (node?.getAttribute && node.hasAttribute('style')) {
    const kept = styleWithoutLayout(node.getAttribute('style') || '');
    if (kept) node.setAttribute('style', kept);
    else node.removeAttribute('style');
  }
  if (node?.tagName === 'IMG') {
    const v = node.getAttribute('src') || '';
    if (!ALLOWED_IMG.test(v) && !v.startsWith('data:image/')) {
      node.removeAttribute('src');
    }
    // W3/批B：CLS 缓解——懒加载+异步解码（无服务端尺寸，无法彻底消除跳动）
    if (node.getAttribute('src')) {
      node.setAttribute('loading', 'lazy');
      node.setAttribute('decoding', 'async');
    }
    return;
  }
  // F1-4 视频/音频消费：媒体元素 src 同协议级白名单（禁 data:/javascript: 等）；
  // 不放行 autoplay（站方内容不得抢占用户媒体控制权）
  if (node?.tagName === 'VIDEO' || node?.tagName === 'AUDIO' || node?.tagName === 'SOURCE') {
    const v = node.getAttribute('src') || '';
    if (v && !ALLOWED_IMG.test(v)) {
      node.removeAttribute('src');
    }
  }
});

// 懒加载归一化（E70-02 修复，清洗前执行）：站方正文 img 常把真图放在
// data-original/data-src/data-lazy-src 而 src 为占位/缩略——清洗白名单剥属性会
// 导致全部图片丢失可加载 src（60 图主楼零图实证）。归一化规则：
//   懒加载属性即显示图 → 无条件提升为 src；旧 src（常为占位 none.gif/缩略）留
//   data-sdg-thumb。首版"占位才提升"的规则被回归抓出：占位 gif 本身是合法
//   https，按协议判定会把真图留在 data-original 永不显示。
const LAZY_ATTRS = ['data-original', 'data-src', 'data-lazy-src'];

// B-01（2026-12-05）：表情图——地址含 /smiley 或 /emotion/，与安卓端 ThreadContent 同一口径。
// 它们不进灯箱（thread.tsx 的候选过滤），高度压到一个字高（pages.css）。
export const SMILEY_SRC = /\/(smiley|emotion)\//i;
const FORUM_ORIGIN = 'https://bbs.sdgun.com.cn';

/** 在惰性文档里解析一段 HTML。DOMParser 解析出来的文档不加载任何资源、不执行脚本。
 *  R5c-02（alpha.24，把 S6 探针接到产品路径上时实测）：此前归一化是在活着的文档里建一个脱离树的 div、
 *  再赋 innerHTML——Chromium 照样为脱离树里的 svg image、video source 发请求。正文里藏一个
 *  <svg><image href=统计地址>，客户端一打开帖子就替它报了一次信，而 svg 随后是被清洗删掉的。 */
function inertFragment(html: string): HTMLElement {
  return new DOMParser().parseFromString(html, 'text/html').body;
}

export function normalizeLazyImages(html: string): string {
  const body = inertFragment(html);
  body.querySelectorAll('img').forEach((im) => {
    const lazy = LAZY_ATTRS.map((a) => im.getAttribute(a) || '').find((v) => ALLOWED_IMG.test(v));
    if (lazy) {
      const oldSrc = im.getAttribute('src') || '';
      im.setAttribute('src', lazy);
      if (oldSrc && oldSrc !== lazy) im.setAttribute('data-sdg-thumb', oldSrc);
    }
    LAZY_ATTRS.forEach((a) => im.removeAttribute(a));
    // B-01：相对写法的表情地址挂在论坛域名下（static/image/smiley/…、/static/image/smiley/…、
    // //bbs…/static/image/smiley/…）。不补的话过不了 http(s) 白名单，src 被剥掉，表情不显示。
    // 只补表情：正文里的照片都是绝对地址，相对的多半是占位图，补了反而把占位图取回来。
    const cur = im.getAttribute('src') || '';
    if (cur && SMILEY_SRC.test(cur) && !ALLOWED_IMG.test(cur)) {
      im.setAttribute('src', cur.startsWith('//') ? `https:${cur}` : `${FORUM_ORIGIN}/${cur.replace(/^\.?\//, '')}`);
    }
  });
  return body.innerHTML;
}

export function sanitizeContent(html: string): string {
  return DOMPurify.sanitize(normalizeLazyImages(html), {
    ALLOWED_TAGS: ['p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'blockquote',
      'ul', 'ol', 'li', 'img', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'code', 'span', 'div', 'font',
      'strike', 'hr', 'sub', 'sup',
      // F1-4 视频/音频消费（src 协议守卫见上方钩子；autoplay 不入白名单属性）
      'video', 'audio', 'source'],
    ALLOWED_ATTR: ['src', 'href', 'alt', 'class', 'style', 'colspan', 'rowspan',
      'color', 'size', 'referrerpolicy', 'data-sdg-idx', 'data-sdg-orig', 'data-sdg-thumb',
      'controls', 'poster', 'preload', 'type', 'loop'],
    ALLOW_DATA_ATTR: false,
  });
}

// 从清洗后的正文提取内容图（灯箱索引用）。同样在惰性文档里解析（地址虽然都过了白名单，也没必要在这里取一遍）
export function extractImages(sanitizedHtml: string): string[] {
  return [...inertFragment(sanitizedHtml).querySelectorAll('img')]
    .map((im) => (im as HTMLImageElement).getAttribute('src') || '')
    .filter((s) => s.startsWith('http'));
}

// 纯文本化（R1-4）：标题、简介一类的字符串字段里偶有 HTML 实体（&amp; 之类）和零星标签，按本义显示。
// 用 DOMParser 解析成惰性文档再取文字——不会为里面的图片发请求（与 sanitizeContent 同一理由）；
// 这类字符串永远不直接当 HTML 渲染。
export function plainText(s: string): string {
  if (!s) return '';
  return new DOMParser().parseFromString(s, 'text/html').documentElement.textContent?.trim() ?? '';
}
