// 设计令牌（E1-2）：暖白/墨色基底 + 暖红强调，对齐项目既有重绘令牌口径
// （extension/content/redraw/rightrail.js 的 surface/text/accent 体系）。
// 明/暗/跟随系统三态：data-theme 由 theme.ts 解析写入（auto 跟随 matchMedia 并监听变化）。
export const TOKENS = `
  /* R4-3（账本 U34）：次要文字 --text3 加深到在它出现的每一种底色上都不低于 4.5:1（整页扫描实测，见 tests/ux_r4_contrast.py）。
     浅色：卡片 5.65、页面底色 5.18、次级底色 4.93（此前 #a8a29e 是 2.52 / 2.32 / 2.20）。
     深色：卡片 5.35、次级底色 4.67（此前 #8d8880 在卡片上 4.79 达标，但引用的说明行落在次级底色上只有 4.19）。
     --on-accent 是压在强调色上的字：浅色的强调色深，用白字（6.83）；深色的强调色是浅红，要用深字（6.70，白字只有 2.75）。 */
  :root, :root[data-theme='light'] {
    --bg: #f6f5f4; --surface: #ffffff; --surface2: #f1efee;
    --border: rgba(0,0,0,.08); --border2: rgba(0,0,0,.14);
    --text: #1c1917; --text2: #57534e; --text3: #6d6660;
    --accent: #b01f28;
    --accent-soft: rgba(176,31,40,.08);
    --on-accent: #ffffff;
    --ok: #1a7f4f; --warn: #9a6700;
    --focus-ring: 0 0 0 2px #f6f5f4, 0 0 0 4px rgba(176,31,40,.55);
    /* 批 V2（审查报告 §三十四 34.2 表 2）：状态令牌。--hover：悬停一律是这一层中性的浅色，不再变强调色（强调色只给选中与主操作）；
       --hover-strong：实心的主按钮上的那一层；骨架的两色也从这里取（原来写在 .skel-row 里） */
    --hover: rgba(0,0,0,.04); --hover-strong: rgba(0,0,0,.10);
    --skel-base: var(--surface2); --skel-hi: var(--surface);
  }
  :root[data-theme='dark'] {
    --bg: #131417; --surface: #1b1d21; --surface2: #26282e;
    --border: #2a2c32; --border2: #3a3c43;
    --text: #e7e5e4; --text2: #a8a29e; --text3: #96908a; /* B批曾把 R2 声称而未落码的提亮补到 #8d8880；R4-3 再提亮一档，见上 */
    --accent: #ff6b7a;
    --accent-soft: rgba(255,107,122,.10);
    --on-accent: #131417;
    --ok: #4ade80; --warn: #fbbf24;
    --focus-ring: 0 0 0 2px #131417, 0 0 0 4px rgba(255,107,122,.55);
    --hover: rgba(255,255,255,.06); --hover-strong: rgba(255,255,255,.14);
    --skel-base: var(--surface); --skel-hi: #35373d;
  }
  /* W2 设计令牌：字阶/行高/间距/圆角（语义类在 pages.css 消费） */
  :root {
    --fs-2xs: 12px; --lh-2xs: 1.45;
    --fs-xs: 13px;  --lh-xs: 1.5;
    --fs-sm: 14px;  --lh-sm: 1.55;
    --fs-md: 15.5px; --lh-md: 1.6;
    --fs-lg: 17px;  --lh-lg: 1.45;
    --fs-xl: 20px;  --lh-xl: 1.35;
    --fs-2xl: 24px; --lh-2xl: 1.3;
    --sp-1: 4px; --sp-2: 8px; --sp-3: 12px; --sp-4: 16px;
    --sp-5: 20px;   /* 页头与内容的间距一直引用它，此前没有定义——标题和内容贴在一起（账本 U27） */
    --sp-6: 24px; --sp-8: 32px;
    --r-xs: 6px; --r-sm: 8px; --r-md: 12px; --r-lg: 16px; --r-full: 999px;
    --nav-w: 232px;
    --content-w: 760px;
    --tabbar-h: 58px;
    /* 动效令牌（批 V2，审查报告 §三十四 34.2 表 4）：状态切换的颜色过渡用 fast；系统要减少动效时全部关掉（见 pages.css 末尾） */
    --dur-fast: 120ms; --dur-base: 200ms; --ease: cubic-bezier(.2, 0, 0, 1);
  }
`;

export type ThemeMode = 'auto' | 'light' | 'dark';
const KEY = 'sdg2.theme';

export function themeMode(): ThemeMode {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'auto';
}

export function setThemeMode(m: ThemeMode): void {
  localStorage.setItem(KEY, m);
  applyTheme();
}

export function applyTheme(): void {
  const m = themeMode();
  const resolved =
    m === 'auto'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : m;
  document.documentElement.dataset.theme = resolved;
}

export function watchSystemTheme(): void {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (themeMode() === 'auto') applyTheme();
  });
}
