// G2 帖子纵向链：主楼（threadView）+ 楼层（commentList）+ 分页 + 只看楼主 + 灯箱。
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useEndpoint } from '../../lib/queries';
import { callEndpoint } from '../../lib/broker';
import { sanitizeContent, SMILEY_SRC } from '../../lib/sanitize';
import { originalUrl } from '../../lib/images';
import { rememberName, rememberRows } from '../../lib/names';
import { StateBlock, StateBadge } from './StateBlock';
import { getAuth } from '../../lib/auth';
import { draftKey, loadReplyDraftText, saveReplyDraftText, useDraftOwner } from '../../lib/draft';
import { runMutation, type MutationState } from '../../lib/mutation';
import { formatTime, formatCount, textOf, clip, decodeEntities } from '../../lib/format';
import { Avatar } from './Avatar';
import { toast } from './toast';
import { useSession } from '../../lib/session';
import { recordHistory } from '../../lib/history';
import { internalRouteFromUrl, webUrl } from '../../lib/linkmap';
import { currentFloor } from '../../lib/railpos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// E70-06 重构：Radix Dialog 承担焦点陷阱/Esc/回焦/可访问名。
// R0-2（账本 U02、U30、U31、U32、U36）：先显示正文里那张压缩图，原图到了再换（原图地址=去掉压缩
// 参数，见 lib/images）；遮罩不透明；单图不出翻页按钮，多图到头的一侧禁用；滚轮缩放（以光标处
// 为中心）、双击放大、放大后拖拽平移、触屏横滑切图；操作说明只在第一次打开时出现。
// F1-2/F1-3：下载原图=fetch blob（host_permissions 域内直取）→ a[download]，失败降级新标签打开。
const HINT_KEY = 'sdg2.lightbox.hint.v1';
const ORIG_SLOW_MS = 150;    // 原图超过这么久没到，才显示加载提示
const ORIG_RETRY_MS = 800;   // 原图取不到时的自动重试间隔（只重试一次）
const HINT_HIDE_MS = 6000;
// 批 V2：楼层速览里「当前楼层」多久算一次（滚动中）；值见 lib/railpos 的 currentFloor
const RAIL_INTERVAL_MS = 150;
const CLICK_WAIT_MS = 220;   // 单击延迟生效，给双击留出识别时间

// 缩放只有一个基准：mag = 相对「适配尺寸」的倍数（1 = 适配态，mag = fit 即原图 100% 像素）。
// 放大态里图片的布局盒是原图尺寸，所以 CSS 上的 scale = mag / fit——两个基准混用会让
// 「以光标处为中心」算错（首版实测：光标下 0.75 的点放大后跑到了 0.59）。
interface View {
  zoomed: boolean;
  mag: number;
  fit: number;               // 适配尺寸 → 原图像素 的倍数
  pan: { x: number; y: number };
  base: { cx: number; cy: number };   // 图片布局盒中心在视口里的位置（缩放绕它进行）
}
const FIT_VIEW: View = { zoomed: false, mag: 1, fit: 1, pan: { x: 0, y: 0 }, base: { cx: 0, cy: 0 } };
// 至少放大到原图像素；小图再放大到适配尺寸的 1.5 倍，保证「放大」看得出来
const minMag = (fit: number) => Math.max(fit, 1.5);
const maxMag = (fit: number) => Math.max(fit, 1.5) * 8;

function Lightbox({ srcs, index, onClose }: { srcs: string[]; index: number; onClose: () => void }) {
  const origs = useMemo(() => srcs.map(originalUrl), [srcs]);
  const n = srcs.length;
  const [i, setI] = useState(index);
  const [orig, setOrig] = useState<'loading' | 'ok' | 'fail'>('loading');
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [hint, setHint] = useState(() => {
    try { return !localStorage.getItem(HINT_KEY); } catch { return false; }
  });
  const imgRef = useRef<HTMLImageElement | null>(null);
  const hintRef = useRef(hint);
  hintRef.current = hint;
  const hintTimer = useRef(0);
  const clickTimer = useRef(0);
  const drag = useRef<{ sx: number; sy: number; ox: number; oy: number; moved: boolean; touch: boolean; t0: number } | null>(null);
  const lastMoved = useRef(false);
  const origUrl = origs[i];
  const needOrig = origUrl !== srcs[i];

  // 视图状态以 ref 为准（滚轮、拖拽是高频事件），force 只负责触发重绘
  const view = useRef<View>({ ...FIT_VIEW });
  const [, force] = useReducer((c: number) => c + 1, 0);
  const resetView = () => { view.current = { ...FIT_VIEW, pan: { x: 0, y: 0 }, base: { cx: 0, cy: 0 } }; force(); };

  const dismissHint = () => {
    clearTimeout(hintTimer.current);
    if (!hintRef.current) return;
    setHint(false);
    try { localStorage.setItem(HINT_KEY, '1'); } catch { /* 存储异常时下次还会提示，无害 */ }
  };
  useEffect(() => {
    if (!hint) return;
    hintTimer.current = window.setTimeout(dismissHint, HINT_HIDE_MS);
    return () => clearTimeout(hintTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hint]);

  // 换图：回到适配态
  useEffect(() => { resetView(); }, [i]);

  // 原图：先显示压缩图，原图到达后替换；超过 150 毫秒才给加载提示；取不到自动重试一次后保留压缩图并说明
  useEffect(() => {
    setSlow(false);
    if (!needOrig) { setOrig('ok'); return; }
    let cancelled = false;
    let retryTimer = 0;
    let tries = 0;   // 「已重试过」必须记在闭包里：每次加载都新建图片对象，记在对象上等于永远没重试过
    const slowTimer = window.setTimeout(() => { if (!cancelled) setSlow(true); }, ORIG_SLOW_MS);
    const load = () => {
      tries += 1;
      const im = new Image();
      im.referrerPolicy = 'no-referrer';
      im.onload = () => { if (!cancelled) setOrig('ok'); };
      im.onerror = () => {
        if (cancelled) return;
        if (tries < 2) {
          retryTimer = window.setTimeout(load, ORIG_RETRY_MS);   // 瞬时失败：只自动重试一次
          return;
        }
        setOrig('fail');
      };
      im.src = origUrl;
    };
    setOrig('loading');
    load();
    return () => { cancelled = true; clearTimeout(slowTimer); clearTimeout(retryTimer); };
  }, [origUrl, needOrig, attempt, i]);

  // 原图到达时图片尺寸会变：此刻若已放大，布局盒跟着变会把画面突然撑大，回到适配态最不意外
  const origNow = orig;
  useEffect(() => { if (view.current.zoomed) resetView(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [origNow]);

  // ---- 缩放与平移 ----
  const fitBox = () => {
    const el = imgRef.current;
    if (!el || !el.naturalWidth) return null;
    const r = el.getBoundingClientRect();
    return { fit: el.naturalWidth / r.width, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  };
  // 从适配态放大（以光标处为中心）。已在放大态时调用 zoomBy，不要走这里
  const zoomIn = (cx: number, cy: number) => {
    const box = fitBox();
    if (!box) return;
    const target = minMag(box.fit);
    view.current = { zoomed: true, mag: target, fit: box.fit, base: { cx: box.cx, cy: box.cy },
      pan: { x: (cx - box.cx) * (1 - target), y: (cy - box.cy) * (1 - target) } };
    force();
  };
  const zoomBy = (factor: number, cx: number, cy: number) => {
    const v = view.current;
    if (!v.zoomed) { if (factor > 1) zoomIn(cx, cy); return; }
    const m = Math.min(maxMag(v.fit), v.mag * factor);
    if (m <= 1.001) { resetView(); return; }
    // 光标下的那个图像点保持不动（p 以适配尺寸为单位）
    const px = (cx - v.base.cx - v.pan.x) / v.mag;
    const py = (cy - v.base.cy - v.pan.y) / v.mag;
    v.mag = m;
    v.pan = { x: cx - v.base.cx - px * m, y: cy - v.base.cy - py * m };
    force();
  };
  // 滚轮缩放要 preventDefault（否则透传成页面滚动），React 的 onWheel 是被动监听，必须原生非被动绑定
  useEffect(() => {
    const el = imgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      dismissHint();
      zoomBy(Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, orig]);

  const go = (d: number) => setI((v) => Math.min(n - 1, Math.max(0, v + d)));

  function download() {
    const src = origUrl;
    let name = `sdgun-image-${i + 1}.jpg`;
    try {
      const seg = new URL(src).pathname.split('/').filter(Boolean).pop();
      if (seg) name = seg;
    } catch { /* 保默认名 */ }
    fetch(src).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.blob();
    }).then((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast('已开始下载', 'ok');
    }).catch(() => {
      toast('下载失败——已尝试新标签打开', 'err');
      try { window.open(src, '_blank'); } catch { /* 弹窗被拦时仅提示 */ }
    });
  }

  const v = view.current;
  const showThumb = orig !== 'ok';
  // 操作提示按输入设备说话：触屏 / 窄屏没有滚轮和方向键
  const coarse = (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) || innerWidth <= 640;
  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay data-test="lightbox-overlay" style={{ position: 'fixed', inset: 0, background: '#000', zIndex: 2147483000 }} />
        <Dialog.Content aria-label={`图片 ${i + 1} / ${n}`} data-test="lightbox"
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') { e.preventDefault(); dismissHint(); go(1); }
            if (e.key === 'ArrowLeft') { e.preventDefault(); dismissHint(); go(-1); }
            if (e.key === '+' || e.key === '=') { e.preventDefault(); dismissHint(); zoomBy(1.5, innerWidth / 2, innerHeight / 2); }
            if (e.key === '-') { e.preventDefault(); dismissHint(); zoomBy(1 / 1.5, innerWidth / 2, innerHeight / 2); }
            if (e.key === '0') { e.preventDefault(); dismissHint(); resetView(); }
          }}
          style={{ position: 'fixed', inset: 0, zIndex: 2147483001, background: 'transparent', outline: 'none' }}>
          <Dialog.Title style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
            图片 {i + 1} / {n}
          </Dialog.Title>
          {/* 舞台铺满、图片居中；图片放大到超出屏幕也不会把操作栏顶出屏幕（操作栏固定在底部） */}
          <div className="lb-stage" data-test="lightbox-stage"
            onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <img ref={imgRef} src={showThumb ? srcs[i] : origUrl} alt={`图片 ${i + 1} / ${n}`} referrerPolicy="no-referrer"
              data-test="lightbox-img" draggable={false}
              onClick={(e) => {
                if (lastMoved.current) { lastMoved.current = false; return; }
                // 单击延迟生效：随后的双击由 onDoubleClick 处理，避免「放大→复位→放大」抖一下
                clearTimeout(clickTimer.current);
                clickTimer.current = window.setTimeout(() => {
                  if (view.current.zoomed) resetView(); else zoomIn(e.clientX, e.clientY);
                }, CLICK_WAIT_MS);
              }}
              onDoubleClick={(e) => {
                clearTimeout(clickTimer.current);
                dismissHint();
                if (view.current.zoomed) resetView(); else zoomIn(e.clientX, e.clientY);
              }}
              onPointerDown={(e) => {
                drag.current = { sx: e.clientX, sy: e.clientY, ox: v.pan.x, oy: v.pan.y, moved: false,
                  touch: e.pointerType !== 'mouse', t0: performance.now() };
                if (!v.zoomed) return;
                lastMoved.current = false;
                try { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* 已释放时忽略 */ }
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (!d || !view.current.zoomed) return;
                const dx = e.clientX - d.sx;
                const dy = e.clientY - d.sy;
                if (Math.abs(dx) > 4 || Math.abs(dy) > 4) d.moved = true;
                view.current.pan = { x: d.ox + dx, y: d.oy + dy };
                force();
              }}
              onPointerUp={(e) => {
                const d = drag.current;
                drag.current = null;
                if (!d) return;
                if (view.current.zoomed) { lastMoved.current = d.moved; if (d.moved) dismissHint(); return; }
                // 适配态的触屏横滑 = 切图（纵向滑动不算，留给系统返回手势之外的滚动习惯）
                const dx = e.clientX - d.sx;
                const dy = e.clientY - d.sy;
                if (d.touch && Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) * 2 && performance.now() - d.t0 < 800) {
                  dismissHint();
                  go(dx < 0 ? 1 : -1);
                }
              }}
              onPointerCancel={() => { drag.current = null; }}
              style={v.zoomed
                ? { maxWidth: 'none', maxHeight: 'none', cursor: 'grab', touchAction: 'none',
                    transform: `translate(${v.pan.x}px, ${v.pan.y}px) scale(${v.mag / v.fit})` }
                : { maxWidth: '94vw', maxHeight: 'calc(100vh - 144px)', objectFit: 'contain', cursor: 'zoom-in', touchAction: 'pan-y' }} />
          </div>
          <div className="lb-bar" data-test="lightbox-bar">
            {(orig === 'loading' && slow) && (
              <span className="lb-status" data-test="lightbox-loading" role="status">
                <span className="lb-spin" aria-hidden="true" />正在加载原图…
              </span>
            )}
            {orig === 'fail' && (
              <span className="lb-status" data-test="lightbox-orig-failed" role="status">
                原图暂时取不到，先显示压缩图
                <button className="btn" data-test="lightbox-orig-retry" onClick={() => setAttempt((a) => a + 1)}>重试原图</button>
              </span>
            )}
            {n > 1 && <span data-test="lightbox-counter">{i + 1} / {n}</span>}
            {/* 到头的一侧用 aria-disabled 而不是 disabled：置灰、点了没反应，但仍可聚焦。
                用真 disabled 的话，键盘翻到末张时「下一张」被禁用、浏览器把焦点从它身上拿走，
                之后的方向键就没人处理了（既有套件 c3_keyboard 抓到） */}
            {n > 1 && <button className="btn" data-test="lightbox-prev" aria-label="上一张" aria-disabled={i === 0}
              onClick={() => go(-1)}>←</button>}
            {n > 1 && <button className="btn" data-test="lightbox-next" aria-label="下一张" aria-disabled={i === n - 1}
              onClick={() => go(1)}>→</button>}
            <button className="btn" data-test="lightbox-download" onClick={download}>下载原图</button>
            <button className="btn" data-test="lightbox-close" onClick={onClose}>关闭 (Esc)</button>
          </div>
          {hint && (
            <div className="lb-hint" data-test="lightbox-hint">
              {coarse ? '双击放大，放大后可拖动；左右滑动切换图片' : '滚轮或双击放大，放大后可拖动；左右方向键切换图片'}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// E70-06 重构：图片组=本容器清洗后的稳定序列，索引=容器内序号（此前属性挂在 div 上、
// img 查询落空 → 任意图触发多回调且索引恒 0）。
/**
 * 取不到的表情图不画。B-01 起表情是正文里的行内图片：加载失败的 <img> 浏览器会给它画一个破图图标，夹在字里比字还显眼。
 * 表情是装饰，缺了不影响读——出错就收起来。照片不在这里处理（它有查看按钮，灯箱里有自己的重试与说明）。
 * 返回撤销函数。
 */
function hideFailedSmileys(el: HTMLElement): () => void {
  const bound: { im: HTMLImageElement; onError: () => void }[] = [];
  for (const im of el.querySelectorAll('img')) {
    if (!SMILEY_SRC.test(im.getAttribute('src') || '')) continue;
    const onError = () => { im.style.display = 'none'; };
    im.addEventListener('error', onError);
    // 监听挂上之前就已经失败了的（缓存里的失败结果一挂上就是 complete）
    if (im.complete && im.naturalWidth === 0) onError();
    bound.push({ im, onError });
  }
  return () => { for (const b of bound) b.im.removeEventListener('error', b.onError); };
}

// E24-05 修复：统一候选图模型——只收有效 src 的 img，过滤和索引来自同一集合。
// R0-2（账本 U36）：可放大的图片包进一个有名称的原生按钮（「查看大图 N」），键盘 Tab 能到、
// 回车 / 空格能开，鼠标点图不变。本来就带链接的图片保留链接，另给一个查看按钮；
// 表情图（地址含 /smiley 或 /emotion/，B-01）和非 http 地址的图不是候选，不包。
function ContentView({ html, onImg }: {
  html: string;
  onImg: (srcs: string[], i: number, trigger: HTMLElement) => void;
}) {
  const clean = useMemo(() => sanitizeContent(html), [html]);
  const ref = useRef<HTMLDivElement | null>(null);
  // 父组件每次重渲染都会传入新的回调；经 ref 取最新的，监听只挂一次
  const onImgRef = useRef(onImg);
  onImgRef.current = onImg;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const unhide = hideFailedSmileys(el);
    // 只取有有效 src 的 img，构建稳定候选数组
    const candidates: HTMLImageElement[] = [...el.querySelectorAll('img')]
      .filter((im) => (im.getAttribute('src') || '').startsWith('http') && !SMILEY_SRC.test(im.getAttribute('src') || ''));
    const srcs = candidates.map((c) => c.getAttribute('src') || '');
    const added: { btn: HTMLButtonElement; wrap: HTMLElement | null; link: HTMLAnchorElement | null }[] = [];
    const failed: { im: HTMLImageElement; onError: () => void }[] = [];
    candidates.forEach((im, idx) => {
      // §十四 后续项（alpha.24）：照片加载失败时不露浏览器的破图图标——换成一行说明。
      // 挂载前就已经失败的（浏览器记着上一次的结果）和之后才失败的都走 fail。说明仍能点开灯箱
      // （灯箱里有自己的重试）；带链接的图换成不可点的说明（按钮不能放进链接里）。表情图不在这里（上面已经收起）。
      const link = im.closest('a');
      const fail = () => {
        if (im.dataset.failed === '1') return;
        im.dataset.failed = '1';
        const note = document.createElement(link ? 'span' : 'button');
        if (!link) {
          (note as HTMLButtonElement).type = 'button';
          note.addEventListener('click', (e) => {
            e.preventDefault();
            onImgRef.current(srcs, idx, note);
          });
        }
        note.className = 'img-failed';
        note.dataset.test = 'img-failed';
        note.textContent = link ? '图片没能加载' : '图片没能加载 · 点这里重试';
        // 包进查看按钮之后才失败的：换掉整个查看按钮（说明不放回按钮里——按钮里不能再有按钮）
        const holder = !link && im.parentElement && im.parentElement !== el
          && im.parentElement.classList.contains('img-view') ? im.parentElement : im;
        holder.replaceWith(note);
      };
      im.addEventListener('error', fail);
      failed.push({ im, onError: fail });
      if (im.complete && im.naturalWidth === 0) { fail(); return; }
      im.style.maxWidth = '100%';
      im.style.cursor = 'zoom-in';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.test = `view-image-${idx + 1}`;
      btn.setAttribute('aria-label', `查看大图 ${idx + 1}`);
      btn.title = '查看大图';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        onImgRef.current(srcs, idx, btn); // 索引和数组来自同一集合
      });
      if (link && link.parentElement) {
        // 带链接的图片：链接保留（点图仍走链接），查看按钮叠在图片右上角——
        // 按钮不能放进链接里面（嵌套的交互元素，点按钮会连带触发跳转），所以外面套一层定位容器
        const wrap = document.createElement('span');
        wrap.className = 'img-view-wrap';
        link.replaceWith(wrap);
        wrap.append(link, btn);
        btn.className = 'img-view img-view-chip';
        btn.textContent = '查看大图';
        added.push({ btn, wrap, link });
      } else if (im.parentElement) {
        btn.className = 'img-view';
        im.replaceWith(btn);
        btn.appendChild(im);
        added.push({ btn, wrap: null, link: null });
      }
    });
    return () => {
      for (const f of failed) f.im.removeEventListener('error', f.onError);
      unhide();
      for (const a of added) {
        if (a.wrap && a.link) {
          a.btn.remove();
          a.wrap.replaceWith(a.link);
        } else {
          const inner = a.btn.querySelector('img');
          if (inner) a.btn.replaceWith(inner); else a.btn.remove();
        }
      }
    };
  }, [clean]);
  return <div ref={ref} className="content-html" dangerouslySetInnerHTML={{ __html: clean }} />;
}

// C1-2 引用块：to_comment 真实形态（tests/probe_out/to_comment_sample_2026-10-25.json）。
// content 同楼层正文一样过 DOMPurify。
// R1-6（账本 U18）：引用块本身不可点——跳转是说明行里一个真正的按钮「跳到 N 楼」，键盘到得了
// （原先整块只有 onClick，Tab 走不到）。按钮放在说明行里、不嵌进引用正文：正文里可能有链接，链接里不能包按钮。
function QuoteBlock({ q, onJump }: { q: any; onJump: (q: any) => void }) {
  const clean = useMemo(() => sanitizeContent(textOf(q?.content)), [q?.content]);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => (ref.current ? hideFailedSmileys(ref.current) : undefined), [clean]);
  // R1-5（账本 U05）：引用的是已删楼层时，引用对象的字段全是 null / false。没有任何可显示的内容就不画
  // （读图发现：原先会画出一条空的引用条）
  const hasAny = [q?.content, q?.user_name, q?.floor, q?.time, q?.id]
    .some((v) => v !== null && v !== undefined && v !== false && v !== '');
  if (!hasAny) return null;
  const floor = textOf(q?.floor);
  const pid = textOf(q?.id);
  // 第 1 楼是楼主那一楼（不是普通楼层），同样算有楼号
  const hasFloor = Number(floor) >= 1;
  const canJump = hasFloor || (pid !== '' && pid !== '0');
  return (
    <blockquote className="quote-block" data-test="quote-block">
      <div className="quote-meta">
        <span>{[textOf(q.user_name), floor ? `${floor}#` : '', q.time ? formatTime(q.time) : '']
          .filter(Boolean).join(' · ')}</span>
        {canJump && (
          <button className="btn quote-jump" data-test="quote-jump" data-quote-id={pid || undefined} data-quote-floor={floor || undefined}
            aria-label={hasFloor ? `跳到第 ${floor} 楼` : '跳到被引用的楼层'}
            onClick={() => onJump(q)}>{hasFloor ? `跳到 ${floor} 楼` : '跳到被引用楼层'}</button>
        )}
      </div>
      <div ref={ref} className="content-html quote-content" dangerouslySetInnerHTML={{ __html: clean }} />
    </blockquote>
  );
}

// C2-1/C2-2 互动按钮状态机（点赞/关注）：写面封存——产品构建禁用（title 诚实标注）；
// 测试经 __floors.enableSyntheticMutations() 缝启用，走 runMutation 合成端点：
// 乐观 +1 → Confirmed 落定 / Rejected 回滚 / OutcomeUnknown 保留+1 且禁点
// （结果未知不自动重发，防双写——总设计 §4 与 M6-B 同口径）。
// R4-01（alpha.24）：Confirmed 是「落定」，不是「进行中」——落定两秒后相位回到 idle，按钮才认下一次点击
// （取消赞 / 取关之后再关注）。此前相位停在 Confirmed 不复位：点赞成功之后再点没有反应
// （aria-label 却写着「点击取消」），取关成功之后再点「关注」没有反应。
// 批 6 ①：导出——加入 / 退出板块（joinBoard.tsx）与关注走同一条状态机
export function useMutationRun() {
  const [phase, setPhase] = useState<MutationState | 'idle'>('idle');
  const [msg, setMsg] = useState('');
  const settleTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(settleTimer.current), []);
  async function run(endpoint: string, params: Record<string, string | number>,
    onRejected?: (m: string) => void): Promise<MutationState> {
    window.clearTimeout(settleTimer.current);
    setPhase('Submitting');
    setMsg('');
    const r = await runMutation({ endpointId: endpoint, params, timeoutMs: 8000 });
    setPhase(r.state);
    if (r.state === 'Rejected') {
      setMsg(r.msg ?? '已驳回');
      onRejected?.(r.msg ?? '已驳回');
    } else if (r.state === 'OutcomeUnknown') {
      setMsg(r.msg ?? '结果未知');
    } else if (r.state === 'Confirmed') {
      settleTimer.current = window.setTimeout(() => setPhase('idle'), 2000);
    }
    return r.state;
  }
  return { phase, msg, run, setPhase, setMsg };
}

const SEALED_TITLE = '登录后可用（真实写入由你的账号执行）';

function ApplaudButton({ pid, count, isLiked }: {
  pid: string; count: number; isLiked: boolean;
}) {
  const { session } = useSession();
  const authed = session !== 'loading' && session.auth !== null;
  const [liked, setLiked] = useState(isLiked);
  const [n, setN] = useState(count);
  const { phase, msg, run } = useMutationRun();
  // W7-1 取消赞 toggle：Confirmed 落定后再点=取消（contentCancelApplaud）
  const settledLiked = liked && (phase === 'Confirmed' || phase === 'idle' || phase === 'Draft');
  const done = settledLiked || phase === 'OutcomeUnknown';
  async function onClick() {
    if (phase === 'Submitting' || phase === 'Confirmed' || phase === 'OutcomeUnknown') return;
    if (settledLiked) {
      setLiked(false);
      setN((v) => Math.max(0, v - 1));
      const st = await run('contentCancelApplaud', { content_id: pid }, () => {
        setLiked(true);
        setN((v) => v + 1);
      });
      if (st === 'Rejected') setN((v) => Math.max(count, v));
      return;
    }
    setLiked(true); // 乐观
    setN((v) => v + 1);
    const st = await run('contentAddApplaud', { content_id: pid }, () => {
      setLiked(false); // Rejected 回滚
      setN((v) => v - 1);
    });
    if (st === 'Rejected') setN((v) => Math.max(count, v)); // 回滚后不低于初始计数
  }
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <button className="btn" data-test={`applaud-${pid}`}
        disabled={!authed || phase === 'Submitting' || phase === 'OutcomeUnknown'}
        aria-label={liked ? `已点赞（${n}），点击取消` : `点赞（${n}）`}
        title={authed ? (liked ? '点击取消点赞' : undefined) : '登录后可点赞（真实写入由你的账号执行）'}
        onClick={onClick}>
        👍 {n}{liked && phase !== 'Submitting' ? ' · 已赞' : phase === 'Submitting' ? ' · 提交中…' : ''}
      </button>
      {phase === 'OutcomeUnknown' && (
        <span style={{ fontSize: 11.5, color: 'var(--accent)' }} data-test={`applaud-unknown-${pid}`}>
          {msg || '结果未知——请勿重复提交'}
        </span>
      )}
      {phase === 'Rejected' && (
        <span style={{ fontSize: 11.5, color: 'var(--text3)' }} data-test={`applaud-rejected-${pid}`}>
          {msg}
        </span>
      )}
    </span>
  );
}

// N-A3/G1 收藏动作：userCollectAdd（Android MainActivity.doCollect 同构实参：
// title=帖题/url=触屏版帖链/content_type=thread/id=fid/content_id=tid）；
// 初值未知诚实态（forumView/threadView 均无收藏字段——soak 实证）；
// 取消=收藏列表管理（collectDelete 需记录 id，帖内无——按钮只管添加，已添加提示入口）
// R7-10（alpha.24，浏览器部分）：这一个页面会话里收藏过的帖子按（用户, 帖子）记在模块级。原来只记在按钮
// 自己的状态里：收藏完离开帖子页再回来，按钮又是「收藏」，再点会再发一条添加。赞不需要——楼层数据里
// 带着当前用户有没有赞过（is_applaud）。页面刷新后这份记录归零，按钮回到「收藏」（接口读不出初值）。
const collectedMemo = new Set<string>();

function CollectButton({ tid, title, fid }: { tid: string; title: string; fid: string }) {
  const { session } = useSession();
  const authed = session !== 'loading' && session.auth !== null;
  const ckey = `${session === 'loading' ? '' : String(session.auth?.userId ?? '')}:${tid}`;
  const { phase, msg, run } = useMutationRun();
  const [collected, setCollected] = useState(() => collectedMemo.has(ckey));
  const done = collected || phase === 'Confirmed' || phase === 'OutcomeUnknown';
  async function onClick() {
    if (done || phase === 'Submitting') return;
    setCollected(true); // 乐观
    collectedMemo.add(ckey);
    const st = await run('userCollectAdd', {
      title, url: `https://bbs.sdgun.com.cn/forum.php?mod=viewthread&tid=${tid}`,
      content_type: 'thread', id: fid, content_id: tid,
    }, () => { setCollected(false); collectedMemo.delete(ckey); });
    if (st === 'Rejected') { setCollected(false); collectedMemo.delete(ckey); }
  }
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <button className="btn" data-test="collect-op"
        disabled={!authed || phase === 'Submitting' || done}
        title={authed ? (done ? '已收藏——管理/取消请到「我的」页收藏列表' : undefined)
          : '登录后可收藏（真实写入由你的账号执行）'}
        onClick={onClick}>
        {collected && phase !== 'Submitting' ? '已收藏 ✓' : phase === 'Submitting' ? '收藏中…' : '收藏'}
      </button>
      {phase === 'OutcomeUnknown' && (
        <span style={{ fontSize: 11.5, color: 'var(--accent)' }} data-test="collect-unknown">
          {msg || '结果未知——请勿重复提交'}
        </span>
      )}
      {phase === 'Rejected' && (
        <span style={{ fontSize: 11.5, color: 'var(--text3)' }} data-test="collect-rejected">{msg}</span>
      )}
    </span>
  );
}

export function FollowButton({ userId, name, initial }: {
  userId: string; name: string; initial?: boolean | null;
}) {
  // W7-2/R4b（BU-05）：fansAdd+fansRemove 双向 toggle（removeRelation uid+remove_his=0，
  // W7-2 勘定）；initial=userHome.relation_status 派生（null=未知态诚实标注）；
  // 本人不可关注（BU-05）；Unknown 锁定不自动重发（M6-B 口径）
  const { session } = useSession();
  const authed = session !== 'loading' && session.auth !== null;
  const myId = session === 'loading' ? '' : String(session.auth?.userId ?? '');
  const isSelf = String(userId) === myId && myId !== '';
  const { phase, msg, run } = useMutationRun();
  const [followed, setFollowed] = useState<boolean>(initial === true);
  const unknownInitial = initial === null || initial === undefined;
  const done = followed || phase === 'Confirmed' || phase === 'OutcomeUnknown';
  async function onClick() {
    if (done || phase === 'Submitting') return;
    setFollowed(true); // 乐观
    const st = await run('fansAdd', { uid: userId }, () => setFollowed(false));
    if (st === 'Rejected') setFollowed(false);
  }
  async function onUnfollow() {
    if (!followed || phase === 'Submitting' || phase === 'OutcomeUnknown') return;
    setFollowed(false); // 乐观取消
    const st = await run('fansRemove', { uid: userId, remove_his: 0 }, () => setFollowed(true));
    if (st === 'Rejected') setFollowed(true); // 回滚
  }
  if (isSelf) return null; // 本人：不渲染关注钮
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <button className="btn" data-test="follow-op"
        disabled={!authed || phase === 'Submitting' || (followed && phase === 'Confirmed') || phase === 'OutcomeUnknown'}
        title={authed ? (unknownInitial && !followed ? '关注状态未知，点击后以服务端结果为准' : undefined)
          : '登录后可关注（真实写入由你的账号执行）'}
        onClick={followed ? onUnfollow : onClick}>
        {followed && phase !== 'Submitting'
          ? <>已关注 <span className="follow-name">{name}</span>（点此取消）</>
          : phase === 'Submitting' ? '提交中…' : <>关注 <span className="follow-name">{name}</span></>}
      </button>
      {phase === 'OutcomeUnknown' && (
        <span style={{ fontSize: 11.5, color: 'var(--accent)' }} data-test="follow-unknown">
          {msg || '结果未知——请勿重复提交'}
        </span>
      )}
      {phase === 'Rejected' && (
        <span style={{ fontSize: 11.5, color: 'var(--text3)' }} data-test="follow-rejected">{msg}</span>
      )}
    </span>
  );
}

// B-3（E31-06）曾有「主楼简介折叠」：把 threadView 的 des 当作者简介显示在作者栏下方。
// R1-2（账本 U17）删掉：des 就是正文开头（连「本帖最后由某某编辑」都在），下面正文里又完整出现一遍。

/** 作者入口（R1-1，账本 U04）：头像和昵称一起是进资料页的链接。
 *  缺作者编号时不可点——名字也没有才写「匿名」；接口给了名字却没给编号的，名字照常显示，不吞掉。 */
function AuthorLink({ uid, name, head, size, test, block, tag, time }: {
  uid: string; name: unknown; head?: unknown; size: number; test: string;
  /** 主楼：头像在左，名字（带「楼主」标签）和时间上下两行 */
  block?: boolean; tag?: ReactNode; time?: ReactNode;
}) {
  const has = uid !== '' && uid !== '0';
  const label = textOf(name) || '匿名';
  if (!has) {
    return (
      <span data-test={`${test}-anon`} className="author-anon" style={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>
        {label}
      </span>
    );
  }
  return (
    <a className={'author-link' + (block ? ' is-block' : '')} data-test={test} href={`#/user/${uid}`}
      aria-label={`${label}的主页`}>
      <Avatar src={head} name={label} size={size} />
      {block ? (
        <span className="author-link-text">
          <span className="author-link-name">
            <strong style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{label}</strong>
            {tag}
          </span>
          {time != null && <span className="card-meta" data-test="op-time">{time}</span>}
        </span>
      ) : (
        <strong style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{label}</strong>
      )}
    </a>
  );
}

/** 楼层的「更多」（R1-2，账本 U16）：引用 / 复制链接 / 举报，按权限另有编辑 / 删除。
 *  就地展开而不用浮层菜单：楼层每 100 像素一楼，按钮上下对齐，开在按钮下方的浮层正好盖住下一楼的操作行——
 *  实测在下一楼「更多」的位置点下去，落在浮层的菜单项上（探针 2026-11-28），会误触发。
 *  展开后动作出现在同一行右侧，什么也不盖；Esc 收起并把焦点放回按钮，点外面收起；同一时间只展开一个（开哪个由 ThreadPage 记）。
 *  按钮的 data-test 钩子与收进「更多」之前保持一致。 */
function FloorMore({ f, open, onToggle, onQuote, onCopy }: {
  f: any; open: boolean; onToggle: () => void; onQuote: () => void; onCopy: () => void;
}) {
  const pid = String(f.id ?? f.floor ?? '');
  // G3 角色可见性：真实行字段（2026-10-15 实采）can_edit/can_delete/edit_url——
  // 有权限才渲染入口；编辑优先官方 edit_url（H5 外开），无 URL 时诚实禁用。
  // 举报=全员可用的官方 H5 通道（Android 同构）。
  const canEdit = f.can_edit === true || f.can_edit === 1 || f.can_edit === '1';
  const canDelete = f.can_delete === true || f.can_delete === 1 || f.can_delete === '1';
  const ru = reportUrl(pid);
  return (
    <span className={'floor-more' + (open ? ' is-open' : '')} data-test={`more-wrap-${pid}`}>
      <button className="btn" data-test={`more-${pid}`} aria-expanded={open} aria-controls={`more-items-${pid}`}
        aria-label={`第 ${textOf(f.floor)} 楼的更多操作`} onClick={onToggle}>{open ? '收起 ▴' : '更多 ▾'}</button>
      {open && (
        <span className="floor-more-items" id={`more-items-${pid}`} data-test={`more-menu-${pid}`}>
          <button className="btn" data-test={`quote-${pid}`} onClick={onQuote}>引用</button>
          <button className="btn" data-test={`floor-link-${pid}`} onClick={onCopy}>复制链接</button>
          {canEdit && (
            f.edit_url
              ? <a className="btn" data-test={`floor-edit-${pid}`}
                  href={String(f.edit_url)} target="_blank" rel="noreferrer">编辑</a>
              : <button className="btn" data-test={`floor-edit-${pid}`} disabled
                  title="本楼层可编辑，但服务端未提供编辑入口（modthreadkey 链待勘）">编辑</button>
          )}
          {canDelete && (
            <button className="btn" data-test={`floor-del-${pid}`} disabled
              title="删除入口待勘定（端点编目缺——如实禁用，不伪造）">删除</button>
          )}
          {ru
            ? <a className="btn" data-test={`floor-report-${pid}`}
                href={ru} target="_blank" rel="noreferrer">举报</a>
            : null}
        </span>
      )}
    </span>
  );
}

// G3 举报 H5 通道（Android MainActivity R2/F17 同构）：userReportView?type=14&
// type_value=base64({"contentId":pid})——外开官方页，agent 零真实举报。
function reportUrl(contentId: string): string {
  let b64 = '';
  try {
    b64 = btoa(JSON.stringify({ contentId }));
  } catch {
    return '';
  }
  return `https://mag1.sdgun.net/mag/user/v1/User/userReportView?type=14&type_value=${
    encodeURIComponent(b64)}`;
}

// G3 投票块（threadView 附带 vote 对象时渲染；VoteListItem 字段静态取证。
// 选项数据源待真帖样本——渲染端全字段缺失容忍，无 vote 对象零渲染）
function VoteBlock({ vote, tid }: { vote: any; tid: string }) {
  const opts: any[] = Array.isArray(vote?.options) ? vote.options : [];
  const { phase, msg, run } = useMutationRun();
  const [picked, setPicked] = useState<string | null>(null);
  const total = Number(vote?.num) || 0;
  if (opts.length === 0) return null;
  return (
    <div className="card" data-test="vote-block" style={{ marginTop: 12 }}>
      <div className="card-title">投票{vote.title ? `：${String(vote.title)}` : ''}
        {Number(vote.num) > 0 ? `（${total} 人参与）` : ''}</div>
      {opts.map((o: any) => {
        const oid = String(o.id ?? '');
        const n = Number(o.num) || 0;
        const pct = total > 0 ? Math.round((n / total) * 100) : 0;
        return (
          <button key={oid} className="btn" data-test={`vote-opt-${oid}`}
            style={{ display: 'flex', justifyContent: 'space-between', width: '100%',
              marginTop: 6, textAlign: 'left' }}
            disabled={phase === 'Submitting' || String(vote.isExpired) === '1'}
            onClick={async () => {
              if (picked || phase === 'Submitting') return;
              setPicked(oid);
              const st = await run('addVote', { content_id: tid, option_id: oid });
              if (st === 'Rejected') setPicked(null);
            }}>
            <span>{picked === oid ? '✓ ' : ''}{String(o.optionText ?? oid)}</span>
            <span style={{ color: 'var(--text3)' }}>{total > 0 ? `${n} · ${pct}%` : ''}</span>
          </button>
        );
      })}
      {phase === 'OutcomeUnknown' && (
        <span data-test="vote-unknown" style={{ fontSize: 12.5, color: 'var(--accent)' }}>
          {msg || '结果未知，请勿重复提交'}</span>
      )}
      {String(vote.isExpired) === '1' && (
        <div className="card-meta">投票已结束</div>
      )}
      <p style={{ fontSize: 12, color: 'var(--text3)', marginTop: 6 }}>
        真实投票以你的账号执行；选项形态待真实投票帖核对。
      </p>
    </div>
  );
}

// G7 宽屏右栏·楼层速览（≥1280 渲染；点击跳楼=复用 jumpToPid；楼层名截断）
// R1-6（账本 U47，与引用块同一类毛病）：每一项原先是没有地址的 <a>，只能用鼠标点、键盘走不到。改成按钮。
function FloorRail({ floors, current, onJump }: { floors: any[]; current: string | null; onJump: (pid: string) => void }) {
  if (floors.length === 0) return null;
  return (
    <aside className="content-rail" data-test="floor-rail" aria-label="楼层速览">
      <div className="section-title" style={{ fontSize: 12 }}>楼层速览</div>
      {floors.slice(0, 40).map((f: any) => {
        const pid = String(f.id ?? '');
        return (
          <button key={pid} type="button" className="rail-item" data-test={`rail-${pid}`}
            // 批 V2（审查报告 §三十四 34.5 B2）：当前楼层——强调色的字、左侧一条短线（pages.css），读屏有 aria-current
            aria-current={current === pid ? 'true' : undefined}
            onClick={() => onJump(pid)} title={textOf(f.user_name)}>
            <span>{clip(f.user_name, 10)}</span>
            <span className="rf">{textOf(f.floor)}#</span>
          </button>
        );
      })}
    </aside>
  );
}

// 媒体查询的当前结果（随视口变）：下面「返回顶部」的两个位置按它只画一个
function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const m = window.matchMedia(query);
    const apply = () => setOn(m.matches);
    apply();
    m.addEventListener('change', apply);
    return () => m.removeEventListener('change', apply);
  }, [query]);
  return on;
}

// R6-5 返回顶部：滚过 800 像素才生效。批 V1-a（审查报告 §二十八.4 第 2 条）：窄屏并进底部操作条（「顶部」），
// 不再浮在正文上——浮钮横压着楼层右边的楼号；宽屏照旧浮在右下角。操作条里它一直在，没滚过 800 像素时是禁用的
// （滚到了才画的话，操作条会从三个按钮变四个、宽度跳一下）。两个位置各画一个，按视口宽度只留一个
function BackTop({ variant }: { variant: 'float' | 'bar' }) {
  const narrow = useMedia('(max-width: 899px)');
  const [show, setShow] = useState(false);
  useEffect(() => {
    const on = () => setShow(window.scrollY > 800);
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  if (variant === 'bar' ? !narrow : narrow) return null;
  if (variant === 'float' && !show) return null;
  return (
    <button className={'btn backtop backtop-' + variant} data-test="back-top" aria-label="返回顶部"
      disabled={variant === 'bar' && !show}
      onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>{variant === 'bar' ? '顶部' : '↑ 顶部'}</button>
  );
}

export function ThreadPage({ tid, pid }: { tid: string; pid?: string }) {
  const [page, setPage] = useState(1);
  const [onlyOp, setOnlyOp] = useState(false);
  // F1-1 楼层顺倒序：commentList order 参数（C01a 契约：2=正序/1=倒序，恒显式发送）
  const [order, setOrder] = useState<'1' | '2'>('2');
  const [lightbox, setLightbox] = useState<{
    srcs: string[]; index: number; trigger: HTMLElement | null;
  } | null>(null);
  // R1-2（账本 U16）：楼层「更多」菜单——同一时间只开一个，记着开的是哪一楼
  const [menuPid, setMenuPid] = useState<string | null>(null);
  const op = useEndpoint('threadView', { tid });
  const cl = useEndpoint('commentList', onlyOp
    ? { tid, p: page, step: 20, order, authorid: String((op.data as any)?.data?.user_id ?? '') }
    : { tid, p: page, step: 20, order });
  const main = (op.data as any)?.data;
  const floors = (((cl.data as any)?.list ?? []) as any[])
    // 楼层不变量（C01a）：commentList 恒从 floor=2 起，主楼由 threadView 承载。此前靠接口层拒绝 floor=1 来守；
    // R1-5（账本 U05）起接口层对行内字段放行（一行形态不对不再否掉整页），这条改在这里守——楼层号是 1 的行不渲染。
    // 没有楼层号或楼层号不是数字的行照常渲染
    .filter((f) => !(Number(f?.floor) >= 1 && Number(f?.floor) < 2));
  // R3-2（账本 U13）：帖子页的状态只出一张卡——主楼那张还在（加载中 / 失败 / 离线 / 需登录）时，
  // 回帖那张不再画。此前正文和回帖各自出错会叠两张一模一样的卡、两个重试按钮，标题一直是「…」
  const opNotice = op.state !== 'Data' && op.state !== 'Empty' && op.state !== 'Stale' && op.state !== 'Refreshing';
  // R3-2（决策 D5）：接口连不上时给一个论坛手机版网页的入口——网页走的是另一个域名，接口出问题时它往往还能用
  // 地址从 lib/linkmap 的 webUrl 出（自动带退出标记 sdgweb=1，B-08）。批 4R-a（审查报告 §二十七 SL-02）：
  // 此前各拼各的、不带标记，点「用网页版打开」被随包的接管脚本接回同一张错误卡
  const webHref = webUrl('forum.php', { mod: 'viewthread', tid, mobile: 2 });
  // 回帖还没到齐（加载中 / 失败 / 离线）时，「只看楼主 / 正序 / 倒序 / 共 ? 条」和翻页器都没有意义，
  // 不显示——此前它们在空页面上照常出现
  const floorsReady = cl.state === 'Data' || cl.state === 'Empty' || cl.state === 'Stale' || cl.state === 'Refreshing';
  // R0-4（账本 U03）：主楼作者和每个楼层作者的昵称都是明文——顺手记下，打开资料页时用得上
  useEffect(() => { rememberName(main?.user_id, main?.user_name); }, [op.data]);
  useEffect(() => {
    if (cl.state !== 'Data' && cl.state !== 'Stale') return;
    rememberRows(floors);
  }, [cl.data, cl.state]);
  // 批 V2（审查报告 §三十四 34.5 B2）：宽屏右栏的速览标出当前楼层——离视口上沿最近的那一楼（lib/railpos 的 currentFloor）。
  // 滚的时候每 RAIL_INTERVAL_MS 算一次（停下的那一下也补算）；换了页、排序、筛选或窗口大小也重算。窄屏没有右栏，算了也不画
  const [railCurrent, setRailCurrent] = useState<string | null>(null);
  useEffect(() => {
    let last = 0;
    let timer: number | undefined;
    const compute = () => {
      timer = undefined;
      last = Date.now();
      const tops = Array.from(document.querySelectorAll('[data-test="floor"]'))
        .map((el) => el.getBoundingClientRect().top + window.scrollY);
      const idx = currentFloor(tops, window.scrollY);
      setRailCurrent(idx >= 0 ? String(floors[idx].id ?? '') : null);
    };
    const schedule = () => {
      const wait = RAIL_INTERVAL_MS - (Date.now() - last);
      if (wait <= 0) compute();
      else if (timer === undefined) timer = window.setTimeout(compute, wait);
    };
    compute();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (timer !== undefined) window.clearTimeout(timer);
    };
    // floors 每次渲染都是新数组：按回帖的数据、页码、排序、筛选算，不按它的引用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cl.data, page, order, onlyOp]);
  // 菜单开着时：点菜单外面关掉；Esc 关掉并把焦点放回「更多」按钮。换了帖子、页码、筛选或排序也关掉
  useEffect(() => {
    if (menuPid === null) return;
    const down = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.('.floor-more')) setMenuPid(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      (document.querySelector(`[data-test="more-${menuPid}"]`) as HTMLElement | null)?.focus();
      setMenuPid(null);
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); };
  }, [menuPid]);
  useEffect(() => { setMenuPid(null); }, [tid, page, onlyOp, order]);
  // R0-1（账本 U01，工单 03）阅读位置：只在「内容到齐之后、用户自己滚动」时记录；有记录才恢复，每次进入只恢复一次。
  // 反例（alpha.18）：帖子页继承列表的滚动位；骨架期文档变矮又被浏览器夹取——这些都不是用户产生的
  // 滚动，却全被记成阅读位置，于是首次打开就落在中部，下次进来还跳回那里。
  const scrollKey = `sdg2.scroll.${tid}`;
  const settleRef = useRef({ ready: false, settled: false, ignoreUntil: 0 });
  useEffect(() => {
    const save = () => {
      const st = settleRef.current;
      if (!st.ready || performance.now() < st.ignoreUntil) return;
      // 离开本帖的瞬间（地址已变、本组件尚未卸载）浏览器会恢复目标页的滚动位——
      // 那一下不属于这篇帖子，不能记。地址仍是本帖才记。
      if (!location.hash.startsWith(`#/thread/${tid}`)) return;
      try { sessionStorage.setItem(scrollKey, String(window.scrollY)); } catch { /* 存储异常时忽略 */ }
    };
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, [scrollKey]);
  // 内容到齐 = 主楼与回帖两个请求都不在途（含缓存直接命中）；翻页、切排序会重新经过一次「未到齐 → 到齐」
  const contentSettled = op.fetchStatus === 'idle' && cl.fetchStatus === 'idle'
    && op.state !== 'InitialLoading' && cl.state !== 'InitialLoading';
  useLayoutEffect(() => {
    const st = settleRef.current;
    if (!contentSettled) { st.settled = false; return; }
    if (st.settled) return;
    st.settled = true;
    if (!st.ready) {
      st.ready = true;
      let saved = 0;
      try { saved = Number(sessionStorage.getItem(scrollKey)) || 0; } catch { /* 存储异常时不恢复 */ }
      // 带楼层进入（楼层链接、引用跳转的落地）以楼层为准：楼层定位在内容到齐 200 毫秒后才执行，
      // 这里若先恢复阅读位置，用户会先看到读过的位置、再被拽到楼层
      if (!pid && saved > 0) {
        // 放在本帧绘制前执行：全局壳层会在同一次提交后把「点击进入的新页面」回顶（父组件的
        // 提交后动作晚于子组件），同步恢复会被它冲掉；下一帧再恢复则会闪一下顶部。
        requestAnimationFrame(() => {
          window.scrollTo(0, saved);
          st.ignoreUntil = performance.now() + 500;
        });
      }
    }
    // 内容出现会改变文档高度，浏览器可能因此夹取或锚定滚动位——这一下不是用户产生的，不记
    st.ignoreUntil = performance.now() + 500;
  }, [contentSettled, scrollKey, pid]);
  // G2 本地帖历史：标题就绪即记录（纯客户端，零请求）。
  // 批 4R-c（R7-20）：记在当前身份名下（登录 = 那个账号，没登录 = 游客）；身份还没定下来（会话在加载）先不记，
  // 定下来这一条会再跑一遍
  const { session } = useSession();
  const historyOwner = session === 'loading' ? undefined : (session.auth?.userId ?? null);
  useEffect(() => {
    if (main?.title && historyOwner !== undefined) recordHistory(historyOwner, tid, decodeEntities(main.title));
  }, [main?.title, tid, historyOwner]);
  const totalPage = Number((cl.data as any)?.total_page ?? 1);
  const opUserId = String(main?.user_id ?? '');
  const opName = String(main?.user_name ?? '');

  // 楼层锚点（E24-06 修复）：当前页找不到 → 自动翻页继续找（有界预算）
  const [anchorSearch, setAnchorSearch] = useState<{ pid: string; pagesTried: number } | null>(
    pid ? { pid, pagesTried: 1 } : null);
  const [anchorNotFound, setAnchorNotFound] = useState(false);
  const draftOwner = useDraftOwner();
  useEffect(() => {
    if (!pid) return;
    setAnchorSearch({ pid, pagesTried: 1 });
    setAnchorNotFound(false);
    setPage(1);
  }, [pid]);
  useEffect(() => {
    if (!anchorSearch || anchorNotFound) return;
    // C5 反例修复：数据未在场不得判越界——首渲染 totalPage 默认 1 会把任何跨页
    // 深链 pid 秒判 not-found（挂载期搜索路径既有套件从未覆盖）
    if (cl.isPending || cl.isFetching) return;
    const found = floors.some((f: any) => String(f.id) === anchorSearch.pid);
    if (found) {
      setTimeout(() => {
        document.querySelector(`[data-pid="${anchorSearch.pid}"]`)
          ?.scrollIntoView({ block: 'start' });
      }, 200);
      setAnchorSearch(null);
      return;
    }
    if (anchorSearch.pagesTried >= totalPage) {
      setAnchorNotFound(true);
      setAnchorSearch(null);
      return;
    }
    // 有下一页 → 自动翻页继续找（不越过末页：pagesTried 记的是页码，到末页还找不到就在上面停下）
    setPage((p) => Math.min(p + 1, Math.max(1, totalPage)));
    setAnchorSearch((s) => s ? { ...s, pagesTried: s.pagesTried + 1 } : null);
  }, [floors, anchorSearch, anchorNotFound, totalPage]);

  // R1-3（账本 U25）：跳到某一楼。楼号和页码没有固定对应（被删的楼会让两者错位），所以按楼号对页做二分查找：
  // 直接读接口（不走页面上的查询，列表不会来回闪），找到后翻到那一页、滚到那一楼。
  const [pendingFloor, setPendingFloor] = useState<number | null>(null);
  const [pendingTop, setPendingTop] = useState(false);
  async function jumpToFloor(n: number) {
    if (!Number.isFinite(n) || n < 1) return;
    setOnlyOp(false);                      // 筛选开着时楼号对不上——先关掉
    if (n === 1) {                         // 第 1 楼是楼主：页面上没有它的楼号，回第 1 页、落在楼主那一楼
      setPendingFloor(1);
      setPendingTop(true);
      setPage(1);
      return;
    }
    let lo = 1, hi = Math.max(1, totalPage), target: number | null = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      let nums: number[] = [];
      try {
        const r = await callEndpoint<any>('commentList', { params: { tid, p: mid, step: 20, order } });
        nums = ((r?.list ?? []) as any[]).map((f) => Number(f.floor)).filter(Number.isFinite);
      } catch { break; }
      if (nums.length === 0) { hi = mid - 1; continue; }
      if (nums.includes(n)) { target = mid; break; }
      // 正序：楼号更小 → 更前的页；倒序相反
      const lower = order === '2' ? n < Math.min(...nums) : n > Math.max(...nums);
      if (lower) hi = mid - 1; else lo = mid + 1;
    }
    if (target === null) toast(`第 ${n} 楼不存在或已删除`, 'info');
    setPendingFloor(target === null ? null : n);
    setPendingTop(true);
    setPage(target ?? Math.min(Math.max(1, lo), Math.max(1, totalPage)));
  }
  // 翻页或跳转之后页面到齐：滚到点名的楼层；没点名的滚到这一页的第一楼（此前翻页后视口停在页底）
  useEffect(() => {
    if (!pendingTop || cl.isPending || cl.isFetching) return;
    setPendingTop(false);
    const n = pendingFloor;
    setPendingFloor(null);
    requestAnimationFrame(() => {
      const el = (n !== null && (n === 1 ? document.querySelector('[data-test="op-card"]')
        : document.querySelector(`[data-test="floor"][data-floor="${n}"]`)))
        || document.querySelector('[data-test="floor"]');
      el?.scrollIntoView({ block: 'start' });
    });
  }, [floors, cl.isPending, cl.isFetching, pendingTop, pendingFloor]);
  function goToPage(p: number) {
    setPendingFloor(null);
    setPendingTop(true);
    setPage(Math.min(Math.max(1, p), Math.max(1, totalPage)));
  }

  // 楼层导航条（FloorRail，只列当前页上的楼层）：同页直接滚；不在页面上时复用 anchorSearch 自动翻页搜索（E24-06 机制）
  // 搜索预算按页码计，所以从当前页起算（按 1 起算会越过末页）
  function jumpToPid(jpid: string) {
    const el = document.querySelector(`[data-pid="${jpid}"]`);
    if (el) { el.scrollIntoView({ block: 'start' }); return; }
    setAnchorNotFound(false);
    setAnchorSearch({ pid: jpid, pagesTried: page });
  }

  // 引用跳转（R1-6，账本 U18）：引用块旁的「跳到 N 楼」。
  // 「只看楼主」开着时先关掉——被引用的楼层多半不是楼主发的，在筛选结果里永远找不到（此前会误报「楼层未找到」）。
  // 有楼号的按楼号找页（R1-3 的二分查找：直接读接口、不受筛选影响，不逐页翻；实测真实帖子里引用写的楼号
  // 与它编号那一楼的楼号一致）；没有楼号的按编号从当前页往后找。
  function jumpToQuote(q: any) {
    const filtered = onlyOp;
    if (filtered) { setOnlyOp(false); toast('已关掉「只看楼主」', 'info'); }
    const pid = textOf(q?.id);
    const n = Number(q?.floor);
    const el = (pid && !filtered) ? document.querySelector(`[data-pid="${pid}"]`) : null;
    if (el) { el.scrollIntoView({ block: 'start' }); return; }
    if (Number.isFinite(n) && n >= 1) { void jumpToFloor(n); return; }
    if (pid && pid !== '0') { setAnchorNotFound(false); setAnchorSearch({ pid, pagesTried: page }); }
  }

  // （R4-2 量操作条高度写 --mbar-h 的那一段已随批 V1-a 去掉：「返回顶部」进了操作条，不再需要贴着它的上沿定位）

  // C1-3 复制链接：首选 H5 分享页（PC 免扩展可开，AF-07 先例）；
  // fid 未加载（threadView 未回）时回退 bbs 触屏版 URL（单 tid 服务端自解析板块）。
  async function copyLink() {
    const fid = String(main?.fid ?? '');
    const url = fid
      ? `https://app.sdgun.com.cn/mag/circle/v1/forum/threadWapPage?tid=${tid}&circle_id=${fid}`
      : `https://bbs.sdgun.com.cn/forum.php?mod=viewthread&tid=${tid}&mobile=2`;
    try {
      await navigator.clipboard.writeText(url);
      toast('链接已复制', 'ok');
    } catch {
      toast('复制失败', 'err');
    }
  }

  // R1-2（账本 U46）：楼层链接用论坛网页版带楼层的写法。此前复制的是扩展内部地址
  // （chrome-extension://…）——只有本机本浏览器认得，发给别人打不开
  function floorLinkUrl(pid: string): string {
    return `https://bbs.sdgun.com.cn/forum.php?mod=viewthread&tid=${tid}&pid=${pid}&mobile=2`;
  }

  return (
    // 批 6 ③：帖子页是阅读面——标题与楼层文字跟着「阅读字号」放大，按钮与输入框不跟（pages.css 的复位规则）
    <section data-reading="">
      <div className="thread-body">
      <div className="page-header">
        <p className="crumb">
          {/* R4-11（alpha.24）：主楼没到 / 取不到时 fid 是空的，原来拼出 #/board/——路由要求至少一位数字，
              这个空地址落回聚焦页。没有 fid 就回社区。 */}
          <a href={main?.fid ? `#/board/${String(main.fid)}` : '#/community'}>‹ {decodeEntities(main?.forum_name) || '板块'}</a>
        </p>
        {/* R3-2（账本 U13）：正文取不到时标题不再一直是「…」——按原因说一句 */}
        <h1 className="page-title" data-test="thread-title">
          {(main ? decodeEntities(main.title) : undefined) ?? (op.state === 'RetryableError' ? '帖子加载失败'
            : op.state === 'OfflinePaused' ? '等待网络恢复'
            : op.state === 'AuthRequired' || op.state === 'PermissionDenied' ? '无法显示这个帖子' : '…')}
        </h1>
      </div>
      <div className="chiprow" data-test="thread-tools" style={{ marginBottom: 12 }}>
        <a className="btn" data-test="reply-entry" href={`#/editor?tid=${tid}`}>回复</a>
        <button className="btn" data-test="copy-link" aria-label="复制帖子链接" onClick={copyLink}>
          复制链接
        </button>
        {main && (
          <CollectButton tid={tid} title={decodeEntities(main.title)} fid={String(main.fid ?? '')} />
        )}
      </div>
      <StateBlock state={op.state} fail={op.fail} webUrl={webHref}
        onRetry={() => { op.refetch(); if (cl.state === 'RetryableError') cl.refetch(); }} />
      {main && (
        <div className="card" data-test="op-card">
          <div className="card-meta" style={{ marginBottom: 8, display: 'flex', gap: 10,
            alignItems: 'center', flexWrap: 'wrap' }}>
            {/* R1-1（账本 U04）：头像和昵称一起是进资料页的链接 */}
            <AuthorLink uid={opUserId} name={opName} head={main.user_head} size={36} test="op-author" block
              tag={<span className="pin" style={{ marginLeft: 6 }}>楼主</span>}
              time={(main.create_time ?? main.dateline ?? main.time) != null
                // soak 实测：threadView 时间键=create_time（unix）/create_time_ago
                ? formatTime(main.create_time ?? main.dateline ?? main.time) : null} />
            {opUserId && <FollowButton userId={opUserId} name={opName} />}
          </div>
          {(main as any).vote && <VoteBlock vote={(main as any).vote} tid={tid} />}
          <ContentView html={String(main.content ?? '')}
            onImg={(srcs, index, trigger) => setLightbox({ srcs, index, trigger })} />
        </div>
      )}

      {floorsReady && (
      <div className="chiprow" data-test="floor-controls" style={{ alignItems: 'center', marginTop: 14 }}>
        <label style={{ fontSize: 13, color: 'var(--text2)', display: 'flex', gap: 6, cursor: 'pointer' }}>
          <input data-test="only-op" type="checkbox" checked={onlyOp}
            onChange={(e) => { setOnlyOp(e.target.checked); setPage(1); }} />
          只看楼主
        </label>
        <button type="button" data-test="floor-order-asc" aria-pressed={order === '2'}
          className={'chip' + (order === '2' ? ' on' : '')}
          style={order === '2' ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : {}}
          onClick={() => { if (order !== '2') { setOrder('2'); setPage(1); } }}>正序</button>
        <button type="button" data-test="floor-order-desc" aria-pressed={order === '1'}
          className={'chip' + (order === '1' ? ' on' : '')}
          style={order === '1' ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : {}}
          onClick={() => { if (order !== '1') { setOrder('1'); setPage(1); } }}>倒序</button>
        <span style={{ fontSize: 12, color: 'var(--text3)' }}>
          共 {(cl.data as any)?.count == null ? '?' : formatCount((cl.data as any).count)} 条 <StateBadge state={cl.state} />
        </span>
      </div>
      )}
      {anchorNotFound && (
        <div className="state-card" data-test="anchor-not-found">楼层未找到（可能已删除或跨页超出范围）</div>
      )}
      {/* R3-2：主楼那张状态卡还在（加载中 / 失败 / 离线）时，回帖这张不画——一张卡、一个重试 */}
      {!opNotice && <StateBlock state={cl.state} fail={cl.fail} webUrl={webHref} onRetry={() => cl.refetch()} />}
      {/* 批 V2（审查报告 §三十四 34.5 B2）：楼层连成一片——一个容器、楼与楼之间一条细线、每楼不再是卡（pages.css 的 .floor-list）。
          主楼照旧是上面单独的一块 */}
      {floors.length > 0 && (
      <div className="floor-list" data-test="floor-list">
      {floors.map((f: any) => (
        <div key={String(f.id ?? f.floor)} className="card floor" data-test="floor"
          data-pid={String(f.id ?? '')} data-floor={String(f.floor ?? '')}>
          {/* 账本 U51：这一行原先两边都能收缩、都能折行，宽度不够时一起被挤——名字一行只剩一两个字、时间断成三行
              （真实帖子 375 宽实测头部最高 83 像素）。现在时间与楼号不断行，放不下就整段换到下一行右对齐（见 pages.css 的 .floor-metarow）。
              类名不叫 floor-head：那是 S5 批删掉的重复作者行的类名，s5_layout 守着它不许再出现 */}
          <div className="card-meta floor-metarow" style={{ display: 'flex', justifyContent: 'space-between' }}>
            {/* R0-5（账本 U23）：昵称再长也是昵称自己折行，「楼主」标签留在昵称右侧同一行——
                之前这里允许换行，长昵称把标签整个挤到下一行 */}
            <span data-test="floor-author" style={{ display: 'inline-flex', gap: 4, alignItems: 'center', flexWrap: 'nowrap', minWidth: 0 }}>
              {/* R1-1（账本 U04）：头像和昵称一起是进资料页的链接；标签仍留在外层，贴在昵称右侧 */}
              <AuthorLink uid={String(f.user_id ?? '')} name={f.user_name} head={f.user_head}
                size={20} test="floor-author-link" />
              {String(f.is_publisher) === 'true' || f.is_publisher === 1 ? (
                <span className="pin" style={{ marginLeft: 6 }}>楼主</span>) : null}
              {/* F1-5 勋章/认证/用户组图标+IP 属地（字段名=2026-10-15 实采
                  supplemental_surface：medal_pic_url/cert_pic_url/group_ico_src/ip_address） */}
              {String(f.medal_pic_url ?? '') && (
                <img data-test="floor-medal" src={String(f.medal_pic_url)} alt="勋章" title="勋章"
                  referrerPolicy="no-referrer"
                  style={{ height: 14, verticalAlign: '-2px' }} />)}
              {String(f.cert_pic_url ?? '') && (
                <img data-test="floor-cert" src={String(f.cert_pic_url)} alt="认证" title="认证"
                  referrerPolicy="no-referrer"
                  style={{ height: 14, verticalAlign: '-2px' }} />)}
              {String(f.group_ico_src ?? '') && (
                <img data-test="floor-groupico" src={String(f.group_ico_src)} alt="用户组" title="用户组"
                  referrerPolicy="no-referrer"
                  style={{ height: 14, verticalAlign: '-2px' }} />)}
              {String(f.ip_address ?? '') && (
                <span data-test="floor-ip" style={{ fontSize: 11.5, color: 'var(--text3)', marginLeft: 4 }}>
                  IP属地 {String(f.ip_address)}
                </span>)}
            </span>
            <span className="floor-time">{[formatTime(f.time), `${textOf(f.floor)}#`].filter(Boolean).join(' · ')}</span>
          </div>
          {f.to_comment && !Array.isArray(f.to_comment) ? <QuoteBlock q={f.to_comment} onJump={jumpToQuote} /> : null}
          <ContentView html={textOf(f.content)}
            onImg={(srcs, index, trigger) => setLightbox({ srcs, index, trigger })} />

          {/* R1-2（账本 U16）：动作并成一行——回复、点赞直接可见，其余收进「更多」 */}
          <div className="floor-actions" data-test={`floor-actions-${String(f.id ?? '')}`}>
            <button className="btn" data-test={`reply-${String(f.id ?? '')}`}
              onClick={() => { setMenuPid(null); location.hash = `#/editor?tid=${tid}`; }}>回复</button>
            <ApplaudButton pid={String(f.id ?? f.floor ?? '')} count={Number(f.applaud_count) || 0}
              isLiked={f.is_applaud === true || f.is_applaud === 1 || f.is_applaud === '1'} />
            <FloorMore f={f} open={menuPid === String(f.id ?? '')}
              onToggle={() => setMenuPid(menuPid === String(f.id ?? '') ? null : String(f.id ?? ''))}
              onQuote={() => {
                setMenuPid(null);
                try {
                  // 批 V1-a：把楼号也记上——编辑器里「引用第几楼」写楼号；以前只存了楼层编号，界面上拿它当楼号显示
                  localStorage.setItem(`sdg2.quote.${draftOwner}.${tid}`,
                    JSON.stringify({ pid: String(f.id ?? ''), name: textOf(f.user_name), floor: String(f.floor ?? ''),
                      text: textOf(f.content).replace(/<[^>]+>/g, '').slice(0, 80) }));
                } catch { /* 存储异常时引用降级为空 */ }
                location.hash = `#/editor?tid=${tid}`;
              }}
              onCopy={() => {
                setMenuPid(null);
                const url = floorLinkUrl(String(f.id ?? ''));
                navigator.clipboard.writeText(url).then(() => toast('楼层链接已复制', 'ok'), () => toast('复制失败', 'err'));
              }} />
          </div>
        </div>
      ))}
      </div>
      )}
      {floorsReady && (
      <div className="chiprow" data-test="floor-pager" style={{ justifyContent: 'center', marginTop: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn" disabled={page <= 1} onClick={() => goToPage(page - 1)}>上一页</button>
        <span style={{ color: 'var(--text3)', fontSize: 12 }}>第 {page} / {totalPage} 页</span>
        <button className="btn" disabled={page >= totalPage} onClick={() => goToPage(page + 1)}>下一页</button>
        {/* R1-3（账本 U25）：几百页的长帖要能跳页、跳到某一楼（与 Android 的「跳转到楼层」对齐） */}
        <input className="composer-input pager-input" data-test="floor-page-input" type="number" min={1} max={totalPage}
          placeholder="页码" aria-label="跳转到指定页" onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            const v = parseInt((e.target as HTMLInputElement).value, 10);
            if (v >= 1) goToPage(v);
          }} />
        {/* §十四 后续项（alpha.24）：「跳到 [楼层] 楼」三样绑成一组——窄屏一行放不下时整组折到下一行，
            不再是「跳到」留在上一行末尾、楼层框掉到下一行 */}
        <span className="pager-jump">
          <span style={{ color: 'var(--text3)', fontSize: 12 }}>跳到</span>
          <input className="composer-input pager-input" data-test="floor-jump-input" type="number" min={1} placeholder="楼层"
            aria-label="跳转到某一楼（填楼号后按回车）" onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              const v = parseInt((e.target as HTMLInputElement).value, 10);
              if (v >= 1) void jumpToFloor(v);
            }} />
          <span style={{ color: 'var(--text3)', fontSize: 12 }}>楼</span>
        </span>
      </div>
      )}
      <BackTop variant="float" />
      <ReplyDraft tid={tid} owner={draftOwner} />
      </div>
      <FloorRail floors={floors} current={railCurrent} onJump={jumpToPid} />
      {/* N-A4/G6 窄屏帖子底部操作条（<900px 显示；桌面隐藏）——官方移动形态对齐。
          批 V1-a（§二十八.4 第 2 条）：「返回顶部」并进这一条；高度够的时候帖子顶部那一行工具不再画（同样的三个操作这里都有），
          矮窗口里这一条收成悬浮的回复按钮时顶部那一行照旧 */}
      <div className="thread-mobile-bar" data-test="thread-mobile-bar">
        <a className="btn btn-primary" href={`#/editor?tid=${tid}`}>回复</a>
        {main && <CollectButton tid={tid} title={decodeEntities(main.title)} fid={String(main.fid ?? '')} />}
        <button className="btn" data-test="mbar-copy" onClick={copyLink}>复制链接</button>
        <BackTop variant="bar" />
      </div>
      {lightbox && (
        <Lightbox srcs={lightbox.srcs} index={lightbox.index}
          onClose={() => {
            // 程序化 open 无 Radix Trigger——Radix 卸载时会把焦点挪回打开时元素（body），
            // 回焦必须在卸载后异步执行（C3-2）
            const t = lightbox.trigger;
            setLightbox(null);
            setTimeout(() => {
              // 触发元素现在是原生按钮，本身可聚焦（键盘用户回到上下文，C3-2）。
              // 禁止随焦点滚动：图片刚好被视口边缘截住时，普通的 focus() 会把它滚进视口，
              // 页面因此自己挪动（账本 U31）
              if (t) {
                try { t.focus({ preventScroll: true }); } catch { t.focus(); }
              }
            }, 0);
          }} />
      )}
    </section>
  );
}


// G4 回复草稿：owner+tid 键隔离（E70-04）；owner 实时派生（W1/E28-02——
// 身份切换即换键，后输入写新账号键，旧账号键保留原文）。
function ReplyDraft({ tid, owner }: { tid: string; owner: string | null }) {
  const [text, setText] = useState('');
  const [saved, setSaved] = useState('');
  const [restored, setRestored] = useState(false);

  const key = owner ? draftKey(owner, tid) : null;

  useEffect(() => {
    if (!key) return;
    // 键切换无条件恢复（含清空）——E70-04：只在新值非空时 setText 会跨帖串留
    const v = loadReplyDraftText(key);
    setText(v);
    setRestored(v.length > 0);
    setSaved('');
  }, [key]);

  return (
    <div className="card" data-test="reply-draft" style={{ marginTop: 18 }}>
      <div className="card-title" style={{ marginBottom: 8 }}>回复草稿（本机保存）</div>
      <textarea data-test="draft-input" aria-label="回复草稿输入框" value={text}
        data-owner={owner ?? ''} disabled={key === null}
        title={key === null ? '正在确认本机身份…' : undefined}
        onChange={(e) => {
          setText(e.target.value);
          // 存没存上如实写：浏览器拒绝写入本机存储时不说「已保存」（批 4R-a，审查报告 §二十七 SC-03）
          const ok = key ? saveReplyDraftText(key, e.target.value) : false;
          setSaved(ok ? '已保存' : '没存上（浏览器拒绝写入本机存储）');
        }}
        placeholder="撰写回复草稿（自动保存在本机）…"
        style={{ width: '100%', minHeight: 90, borderRadius: 10, border: '1px solid var(--border2)',
          background: 'var(--surface)', color: 'var(--text)', padding: 10, fontSize: 14,
          boxSizing: 'border-box', resize: 'vertical' }} />
      <div className="chiprow" style={{ marginTop: 10, alignItems: 'center' }}>
        <span style={{ fontSize: 12, color: saved.startsWith('没存上') ? 'var(--accent)' : 'var(--text3)' }}
          data-test="draft-saved" data-state={saved === '' ? '' : saved === '已保存' ? 'ok' : 'failed'}>
          {restored ? '已恢复上次草稿 · ' : ''}{text.length} 字 {saved}
        </span>
        <button className="btn" data-test="draft-clear"
          onClick={() => { if (key) localStorage.removeItem(key); setText(''); setRestored(false); setSaved(''); }}>
          清空草稿
        </button>
        {/* R5/BU-06：帖尾草稿进入同帖编辑器（共用 owner+tid 草稿键，正文不丢） */}
        <a className="btn" data-test="draft-continue" href={`#/editor?tid=${tid}`}
          title="在编辑器中继续编辑并发布（草稿共用）">继续编辑并发布 ↗</a>
      </div>
    </div>
  );
}
