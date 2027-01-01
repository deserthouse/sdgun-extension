// 批 5（2027-01-01，审查报告 §三十八 38.2）：聚焦页的官方模块——数据怎么取、怎么画。
// 位置：分类 chips 与信息流之间，跟页面一起滚；只出现在官方有模块的页签上（聚焦 = 频道 6、聚焦NERF = 频道 9），
// 次序照站点的 operative_config。算法与链接怎么走在 lib/focusmodules（纯函数），这里只有取数与画。
// 取数走公共的 useEndpoint / useEndpoints：先取频道配置，按配置再并行取各块的内容（清单随配置变，用 useEndpoints）。
// 取不到的那一块不画，别的照画；配置取不到整块不画（页面上别的不受影响）。
import { useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useEndpoint, useEndpoints } from '../../lib/queries';
import {
  allTools, carouselIsAd, carouselSlides, defaultTools, moduleHref, moduleLinkTarget, moduleSpecs, nextCarouselPage, noticeLines,
  MODULE_TEXT, type CarouselSlide, type ModuleSpec, type ModuleTool, type NoticeLine,
} from '../../lib/focusmodules';
import { SafeImg } from './SafeImg';
import { toast } from './toast';

/** 带官方模块的页签 → 它的频道。今日热议、本周最热各自就是一路信息流，没有模块 */
const CHANNEL_OF_TAB: Record<string, number> = { focus: 6, nerf: 9 };
/** 轮播与公告的节拍：官方是 3000 毫秒 */
const PERIOD_MS = 3000;

/** 画出来的一个模块（内容已经取到；取不到的那些不在这张表里） */
export type ModuleItem =
  | { kind: 'carousel'; order: number; ratio: number; slides: CarouselSlide[] }
  | { kind: 'tools'; order: number; tools: ModuleTool[] }
  | { kind: 'banner'; order: number; ratio: number; pic: string; link: string }
  | { kind: 'notice'; order: number; icon: string | null; lines: NoticeLine[] };

interface Read { id: string; params: Record<string, string | number> }

/** 一个模块的内容从哪取（横幅的图在配置里，不用再取） */
function contentRead(spec: ModuleSpec): Read | null {
  switch (spec.kind) {
    case 'carousel': return { id: 'adListNotEndByPlace', params: { place: spec.place } };
    case 'tools': return { id: 'toolsDefault', params: {} };
    case 'notice': return { id: 'infoListByCatIdV3', params: { cat_id: spec.source, is_insert_ad: -1 } };
    default: return null;
  }
}

/**
 * 这个页签的官方模块：[stack] 画得出来的那些（次序照配置）；[settled] = 配置与各块的内容都不再首次加载中
 * （空了、失败了都算：那几块不画，高度不再变）——聚焦页拿它决定信息流的行什么时候出（R4-1 的「自上而下」：行不能被后到的模块推走）。
 * 一个页签第一次看到时取一次，之后走数据层的缓存；[refetch] 与信息流一起重取。
 */
export function useFocusModules(tabKey: string) {
  const channel = CHANNEL_OF_TAB[tabKey];
  const has = channel !== undefined;
  const cfg = useEndpoint('channelConfigById', has && channel !== undefined ? { channel_id: channel } : undefined, { enabled: has });
  const cfgReady = cfg.state === 'Data' || cfg.state === 'Stale' || cfg.state === 'Empty' || cfg.state === 'Refreshing';
  const specs = useMemo(() => (cfgReady ? moduleSpecs(cfg.data) : []), [cfgReady, cfg.data]);
  const reads = useMemo(() => specs.map(contentRead).filter((r): r is Read => r !== null), [specs]);
  const results = useEndpoints(reads, has && specs.length > 0);
  // useEndpoints 每次渲染给一个新的数组：清单只在各块的状态或数据真的换了的时候重算（按状态与数据时间戳拼的签名）
  const resultsRef = useRef(results);
  resultsRef.current = results;
  const sig = results.map((r) => `${r.state}:${r.dataUpdatedAt}`).join('|');
  // reads 与 specs 一一对应（横幅那一个是 null）；内容按 specs 的次序回到各自的位置上
  const stack = useMemo<ModuleItem[]>(() => {
    const rs = resultsRef.current;
    let ri = 0;
    const out: ModuleItem[] = [];
    for (const spec of specs) {
      const read = contentRead(spec);
      if (read === null) {
        if (spec.kind === 'banner') out.push({ kind: 'banner', order: spec.order, ratio: spec.ratio, pic: spec.pic, link: spec.link });
        continue;
      }
      const r = rs[ri++];
      const ok = r && (r.state === 'Data' || r.state === 'Stale' || r.state === 'Refreshing');
      if (!ok) continue;
      if (spec.kind === 'carousel') {
        const slides = carouselSlides(r.data);
        if (slides.length > 0) out.push({ kind: 'carousel', order: spec.order, ratio: spec.ratio, slides });
      } else if (spec.kind === 'tools') {
        const tools = defaultTools(r.data);
        if (tools.length > 0) out.push({ kind: 'tools', order: spec.order, tools });
      } else if (spec.kind === 'notice') {
        const lines = noticeLines(r.data, spec.limit);
        if (lines.length > 0) out.push({ kind: 'notice', order: spec.order, icon: spec.icon, lines });
      }
    }
    return out;
  }, [specs, sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const settled = !has
    || (cfg.state !== 'InitialLoading' && results.every((r) => r.state !== 'InitialLoading'));
  // 配置到了 = 这几个模块各占多高已经知道（轮播、横幅按高宽比，工具、公告按行高）：骨架照这个画，内容到了原地换掉
  const laidOut = !has || cfgReady;
  const refetch = (): void => {
    void cfg.refetch();
    for (const r of results) void r.refetch();
  };
  return { stack, specs, settled, laidOut, refetch };
}

/** 新标签页的链接属性（站内网页、站外） */
const newTab = (external: boolean) => (external ? { target: '_blank', rel: 'noreferrer' } : {});

/**
 * 模块栈：按配置（specs）的次序画。内容到了的画内容；没到的画骨架——照真实模块的类画、内容留白，占的高度与到了之后一样，
 * 所以下面的信息流骨架与行不被推走（第一次打开、模块的内容比预算还慢都是）。配置定了、内容空了或取不到的那一块不画（栈收短）。
 * 一个模块都没有（没有模块的页签，或者配置还没到）时什么都不画。
 */
export function FocusModules({ stack, specs, settled, loggedIn }: {
  stack: ModuleItem[]; specs: ModuleSpec[]; settled: boolean; loggedIn: boolean;
}) {
  const [sheet, setSheet] = useState(false);
  if (specs.length === 0) return null;
  return (
    <div className="focus-modules" data-test="focus-modules" data-count={stack.length} data-skeletons={specs.length - stack.length}>
      {specs.map((spec) => {
        const m = stack.find((x) => x.order === spec.order);
        if (m) {
          switch (m.kind) {
            case 'carousel': return <Carousel key={`m${m.order}`} m={m} loggedIn={loggedIn} />;
            case 'tools': return <Tools key={`m${m.order}`} m={m} loggedIn={loggedIn} onAll={() => setSheet(true)} />;
            case 'banner': return <Banner key={`m${m.order}`} m={m} loggedIn={loggedIn} />;
            case 'notice': return <Notice key={`m${m.order}`} m={m} loggedIn={loggedIn} />;
          }
        }
        if (settled) return null;       // 这一块有了结果却没有内容（空了、取不到）：不画
        switch (spec.kind) {
          case 'carousel': return <div key={`s${spec.order}`} className="fm-carousel fm-skel" data-test="fm-skel-carousel" style={{ aspectRatio: String(spec.ratio) }} />;
          case 'banner': return <div key={`s${spec.order}`} className="fm-banner fm-skel" data-test="fm-skel-banner" style={{ aspectRatio: String(spec.ratio) }} />;
          case 'notice': return (
            <div key={`s${spec.order}`} className="fm-notice" data-test="fm-skel-notice">
              <span className="fm-notice-icon fm-skel" aria-hidden="true" />
              <span className="fm-notice-label">{MODULE_TEXT.noticeLabel}</span>
              <span className="fm-notice-text fm-skel" aria-hidden="true" />
            </div>
          );
          case 'tools': return (
            /* 标题与「全部」是真的（不依赖内容）；四个格留白 */
            <div key={`s${spec.order}`} className="fm-tools" data-test="fm-tools" data-skeleton="true">
              <div className="section-title">{MODULE_TEXT.toolsTitle}</div>
              <div className="fm-tiles" data-test="fm-tools-row">
                {[0, 1, 2, 3].map((i) => (
                  <span key={i} className="fm-tile fm-skel-tile" data-test={`fm-skel-tool-${i}`} aria-hidden="true">
                    <span className="fm-tile-pic fm-tile-blank" />
                    <span className="fm-tile-name">&nbsp;</span>
                  </span>
                ))}
                <button type="button" className="fm-tile" data-test="fm-tool-all" onClick={() => setSheet(true)}>
                  <span className="fm-tile-pic fm-tile-plus" aria-hidden="true">+</span>
                  <span className="fm-tile-name">{MODULE_TEXT.toolsAll}</span>
                </button>
              </div>
            </div>
          );
        }
      })}
      {sheet && <ToolsSheet loggedIn={loggedIn} onClose={() => setSheet(false)} />}
    </div>
  );
}

/**
 * 图片轮播：横向翻页，高宽比是槽位的（m.ratio），图在槽位里等比放下、不裁。多于一张每 3 秒翻一页（官方的节奏）；
 * 手指按着不翻，页面不在前台不翻。右下角小圆点；链接不在站内的那张右上角写「广告」（站方自营的推广也标出来，不拦、不过滤）。
 */
function Carousel({ m, loggedIn }: { m: Extract<ModuleItem, { kind: 'carousel' }>; loggedIn: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pressed, setPressed] = useState(false);
  const [page, setPage] = useState(0);
  const n = m.slides.length;
  const pageOf = (el: HTMLDivElement): number => Math.min(n - 1, Math.max(0, Math.round(el.scrollLeft / Math.max(1, el.clientWidth))));
  useEffect(() => {
    const el = ref.current;
    if (!el || n <= 1) return;
    const onScroll = (): void => setPage(pageOf(el));
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (n <= 1 || pressed) return;
    const id = window.setInterval(() => {
      const el = ref.current;
      if (!el || document.visibilityState !== 'visible') return;
      el.scrollTo({ left: nextCarouselPage(pageOf(el), n) * el.clientWidth, behavior: 'smooth' });
    }, PERIOD_MS);
    return () => window.clearInterval(id);
  }, [n, pressed]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className="fm-carousel" data-test="fm-carousel" data-page={page} style={{ aspectRatio: String(m.ratio) }}
      onPointerDown={() => setPressed(true)} onPointerUp={() => setPressed(false)} onPointerLeave={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}>
      {m.slides.map((s, i) => {
        const h = moduleHref(moduleLinkTarget(s.link, loggedIn, s.title));
        const inner = (
          <>
            <SafeImg className="fm-slide-img" srcs={[s.pic]} alt={s.title || undefined} referrerPolicy="no-referrer" />
            {carouselIsAd(s.link) && <span className="fm-ad" data-test="fm-ad">{MODULE_TEXT.adTag}</span>}
          </>
        );
        return h
          ? (
            <a key={`${s.id}:${i}`} className="fm-slide" data-test="fm-slide" data-page={i} href={h.href} {...newTab(h.external)}>
              {inner}
            </a>
          )
          : <div key={`${s.id}:${i}`} className="fm-slide" data-test="fm-slide" data-page={i}>{inner}</div>;
      })}
      {n > 1 && (
        <div className="fm-dots" data-test="fm-dots">
          {m.slides.map((_, i) => <span key={i} className={'fm-dot' + (i === page ? ' on' : '')} data-test={i === page ? 'fm-dot-on' : undefined} />)}
        </div>
      )}
    </div>
  );
}

/**
 * 一个工具格：40 的图 + 名字一行。链接怎么走按 lib/focusmodules 的表：应用里的页面是同窗的 hash 锚，站内网页与站外开新标签页，
 * 要登录而没登录的去「我的」登录，官方客户端独有的功能格子是灰的、点了弹一句说明（38.4 第 5 条：不列的话用户不知道有这项）。
 * 没有可用链接的不画（不伪造入口，与之前的工具宫格同一个规矩）。[prefix]-[i] 是它的 data-test。
 */
function Tile({ t, i, loggedIn, prefix, onPick }: { t: ModuleTool; i: number; loggedIn: boolean; prefix: string; onPick?: () => void }) {
  const target = moduleLinkTarget(t.link, loggedIn, t.title);
  const h = moduleHref(target);
  const pic = t.pic
    ? <SafeImg className="fm-tile-pic" srcs={[t.pic]} alt="" referrerPolicy="no-referrer" />
    : <span className="fm-tile-pic fm-tile-blank" aria-hidden="true" />;
  const name = <span className="fm-tile-name">{t.title}</span>;
  if (target?.kind === 'app-only') {
    return (
      <button type="button" className="fm-tile fm-app-only" data-test={`${prefix}-${i}`} data-app-only="true"
        aria-description={MODULE_TEXT.appOnlyHint}
        onClick={() => { toast(MODULE_TEXT.appOnlyNote(t.title)); onPick?.(); }}>
        {pic}{name}
      </button>
    );
  }
  if (!h) return null;
  return (
    <a className="fm-tile" data-test={`${prefix}-${i}`} href={h.href} {...newTab(h.external)} onClick={onPick}>
      {pic}{name}
    </a>
  );
}

/** 常用工具：标题「常用工具」+ 一排五个格（站点的四个 +「全部」） */
function Tools({ m, loggedIn, onAll }: { m: Extract<ModuleItem, { kind: 'tools' }>; loggedIn: boolean; onAll: () => void }) {
  return (
    <div className="fm-tools" data-test="fm-tools">
      <div className="section-title">{MODULE_TEXT.toolsTitle}</div>
      <div className="fm-tiles" data-test="fm-tools-row">
        {m.tools.slice(0, 4).map((t, i) => <Tile key={`${t.title}:${i}`} t={t} i={i} loggedIn={loggedIn} prefix="fm-tool" />)}
        <button type="button" className="fm-tile" data-test="fm-tool-all" onClick={onAll}>
          <span className="fm-tile-pic fm-tile-plus" aria-hidden="true">+</span>
          <span className="fm-tile-name">{MODULE_TEXT.toolsAll}</span>
        </button>
      </div>
    </div>
  );
}

/** 「全部工具」面板：四列列出站点的全部工具（「全部工具」自己那一项不列）。清单开面板时才取，走数据层的缓存 */
function ToolsSheet({ loggedIn, onClose }: { loggedIn: boolean; onClose: () => void }) {
  const q = useEndpoint('toolsAll', {});
  const list = useMemo(() => (q.data ? allTools(q.data) : []), [q.data]);
  const ok = q.state === 'Data' || q.state === 'Stale' || q.state === 'Refreshing' || q.state === 'Empty';
  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fm-sheet-overlay" data-test="fm-sheet-overlay" />
        <Dialog.Content className="fm-sheet" data-test="fm-sheet">
          <Dialog.Title className="fm-sheet-title">{MODULE_TEXT.toolsSheetTitle}</Dialog.Title>
          <Dialog.Close className="fm-sheet-close" data-test="fm-sheet-close" aria-label="关闭">×</Dialog.Close>
          {!ok && q.state !== 'RetryableError' && q.state !== 'AuthRequired' && q.state !== 'PermissionDenied' && q.state !== 'Unsupported' ? (
            <div className="fm-sheet-note" data-test="fm-sheet-loading">{MODULE_TEXT.toolsLoading}</div>
          ) : ok ? (
            <div className="fm-tiles fm-sheet-grid" data-test="fm-sheet-grid">
              {list.map((t, i) => <Tile key={`${t.title}:${i}`} t={t} i={i} loggedIn={loggedIn} prefix="fm-all" onPick={onClose} />)}
            </div>
          ) : (
            <div className="fm-sheet-note" data-test="fm-sheet-failed">
              {MODULE_TEXT.toolsFailed}
              <button type="button" className="btn" data-test="fm-sheet-retry" onClick={() => void q.refetch()}>{MODULE_TEXT.retry}</button>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** 横幅：一条图，高按 style（眼下 "5" → 5:1），不写后台的名字；点图走它的 link */
function Banner({ m, loggedIn }: { m: Extract<ModuleItem, { kind: 'banner' }>; loggedIn: boolean }) {
  const h = moduleHref(moduleLinkTarget(m.link, loggedIn, ''));
  const inner = <SafeImg className="fm-banner-img" srcs={[m.pic]} alt="横幅" referrerPolicy="no-referrer" />;
  return h
    ? <a className="fm-banner" data-test="fm-banner" style={{ aspectRatio: String(m.ratio) }} href={h.href} {...newTab(h.external)}>{inner}</a>
    : <div className="fm-banner" data-test="fm-banner" style={{ aspectRatio: String(m.ratio) }}>{inner}</div>;
}

/** 公告：一行——左边站方的小图 +「公告」+ 标题，点了进那条公告的帖子；几条轮着每 3 秒上滚一次（页面不在前台不滚） */
function Notice({ m, loggedIn }: { m: Extract<ModuleItem, { kind: 'notice' }>; loggedIn: boolean }) {
  const [i, setI] = useState(0);
  const n = m.lines.length;
  useEffect(() => {
    if (n <= 1) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') setI((v) => (v + 1) % n);
    }, PERIOD_MS);
    return () => window.clearInterval(id);
  }, [n]);
  const line = m.lines[Math.min(i, n - 1)];
  const h = moduleHref(moduleLinkTarget(line.link, loggedIn, ''));
  return (
    // eslint-disable-next-line jsx-a11y/anchor-has-content
    h
      ? <a className="fm-notice" data-test="fm-notice" href={h.href} {...newTab(h.external)}>
        <NoticeInner m={m} title={line.title} i={i} />
      </a>
      : <div className="fm-notice" data-test="fm-notice"><NoticeInner m={m} title={line.title} i={i} /></div>
  );
}

function NoticeInner({ m, title, i }: { m: Extract<ModuleItem, { kind: 'notice' }>; title: string; i: number }) {
  return (
    <>
      {m.icon && <SafeImg className="fm-notice-icon" srcs={[m.icon]} alt="" referrerPolicy="no-referrer" />}
      <span className="fm-notice-label">{MODULE_TEXT.noticeLabel}</span>
      <span className="fm-notice-text" data-test="fm-notice-text" key={i}>{title}</span>
    </>
  );
}
