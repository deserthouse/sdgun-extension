// 批 6 ③（审查报告 §四十）：阅读字号。记在本机（localStorage），作用在阅读面——帖子页与列表卡片的文字按比例放大，
// 行高是无单位的，字号变了行高自己跟着变；导航、按钮、输入框、页头不动（安卓的「原生阅读字号」同口径）。
// 放大靠 CSS 变量：根元素上的 --read-k 是倍数，[data-reading] 的容器里 --fs-xs ~ --fs-2xl = 基础值 × --read-k（pages.css）。
export const FONT_KEY = 'sdg2.fontScale';
export const FONT_MIN = 100;
export const FONT_MAX = 140;
export const FONT_STEP = 5;
export const FONT_DEFAULT = 100;

/** 夹到 100 ~ 140、取整到 5：不是数字、超界的都回到默认（存坏了不该把页面放大到看不了） */
export function clampFontScale(v: unknown): number {
  const n = Math.round(Number(v) / FONT_STEP) * FONT_STEP;
  if (!Number.isFinite(n) || n < FONT_MIN || n > FONT_MAX) return FONT_DEFAULT;
  return n;
}

export function fontScale(): number {
  try {
    const raw = localStorage.getItem(FONT_KEY);
    if (raw === null) return FONT_DEFAULT;
    return clampFontScale(JSON.parse(raw));
  } catch {
    return FONT_DEFAULT;
  }
}

/** 把倍数写到根元素上（启动时与每次改动之后）。返回实际生效的值（夹过的） */
export function applyFontScale(pct: number = fontScale()): number {
  const v = clampFontScale(pct);
  document.documentElement.style.setProperty('--read-k', String(v / 100));
  return v;
}

/** 记下来并立刻生效。返回实际生效的值 */
export function setFontScale(pct: number): number {
  const v = clampFontScale(pct);
  try { localStorage.setItem(FONT_KEY, JSON.stringify(v)); } catch { /* 存储不可用时只在这一次有效 */ }
  return applyFontScale(v);
}
