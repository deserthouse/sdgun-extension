// 图片的安全外壳（R0-3，账本 U08 / U35）。
// 加载失败不再露出浏览器的破图图标或空白块：候选地址按顺序退让，最后一个地址自动重试一次，
// 仍然失败就显示中性占位。占位沿用原图的类名和行内样式，所以不改变布局。
// 失败的那张 <img> 在出错事件里就被同步隐藏，之后才换成占位——破图图标不会被画出来。
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

const RETRY_MS = 800;

interface Props extends React.ImgHTMLAttributes<HTMLImageElement> {
  /** 候选地址，按顺序退让（前一个取不到就换下一个）；通常只有一个 */
  srcs: string[];
  className?: string;
  style?: CSSProperties;
  /** 占位里画什么；不传则画一个线框图片图标 */
  fallback?: ReactNode;
  /** 占位元素额外挂的类名（例如沿用「首字方块」的既有样式） */
  fallbackClassName?: string;
  /** 占位的可访问名；不传则用 alt。alt 也为空时按纯装饰处理 */
  fallbackLabel?: string;
}

export function SafeImg({ srcs, className, style, fallback, fallbackClassName, fallbackLabel, alt, children, ...rest }: Props) {
  const list = srcs.filter((s): s is string => typeof s === 'string' && s !== '');
  const key = list.join('\n');
  // stage：正在用第几个候选地址；status：loading（首试）| retrying（最后一个地址失败，后台重试中）
  //           | recovered（重试成功）| failed（放弃）
  const [stage, setStage] = useState(0);
  const [status, setStatus] = useState<'loading' | 'retrying' | 'recovered' | 'failed'>('loading');
  const gen = useRef(0);
  const listRef = useRef(list);
  listRef.current = list;

  // 换了地址：从头再来；还在排队或进行中的重试作废
  useEffect(() => {
    gen.current += 1;
    setStage(0);
    setStatus('loading');
  }, [key]);
  useEffect(() => () => { gen.current += 1; }, []);

  const giveUp = () => setStatus('failed');

  if (list.length === 0 || status === 'retrying' || status === 'failed') {
    const label = fallbackLabel ?? alt ?? '';
    return (
      <span className={`${className ?? ''} img-fallback ${fallbackClassName ?? ''}`} style={style}
        role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true}
        data-test="img-fallback">
        {/* 子元素只属于占位，绝不能透传给 <img>（React 137：img 不能有 children） */}
        {fallback ?? children ?? <ImageGlyph />}
      </span>
    );
  }
  const idx = Math.min(stage, list.length - 1);
  return (
    <img key={`${key}:${idx}:${status}`} className={className} style={style} src={list[idx]} alt={alt}
      onError={(e) => {
        // 先同步藏起来：浏览器把图片置为「加载失败」和派发本事件在同一个任务里，趁还没重绘把它隐藏，
        // 破图图标一帧都不会露出来；随后 React 会把它换成占位（换成占位的那一步在之后的任务里，
        // 只靠 React 的话中间会露出破图——套件实测抓到过）
        const el = e.currentTarget as HTMLImageElement | null;
        if (el) el.style.visibility = 'hidden';
        if (idx < list.length - 1) { setStage(idx + 1); return; }      // 还有下一个候选地址
        // 最后一个地址：后台再取一次，期间显示占位
        const g = gen.current;
        const at = listRef.current;
        setStatus('retrying');
        const im = new Image();
        if ('referrerPolicy' in rest && rest.referrerPolicy) im.referrerPolicy = rest.referrerPolicy;
        im.onload = () => { if (gen.current === g && at.join('\n') === key) setStatus('recovered'); };
        im.onerror = () => { if (gen.current === g) giveUp(); };
        im.src = list[idx];
      }}
      {...rest} />
  );
}

function ImageGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="62%" height="62%" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <circle cx="8.6" cy="9.6" r="1.6" />
      <path d="M3.6 17.2l5-5 3.4 3.4 3-3 5.4 5.4" />
    </svg>
  );
}
