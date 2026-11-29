// 正文图地址 → 原图地址。
// 站点事实（2026-11-24 实测、11-25 复核）：正文图形如
//   https://picapp.sdgun.net/pic/…/a.jpg?imageView2/3/w/600/q/75%7cimageslim
// 去掉以 imageView2 开头的那段查询串就是原图（1512×2016 取代 600×800）；其余查询参数
// 服务端不认，原样保留不影响取图。没有压缩参数的地址原样返回（调用方据此决定要不要再取一次）。
export function originalUrl(src: string): string {
  let u: URL;
  try { u = new URL(src); } catch { return src; }
  const kept = u.search.slice(1).split('&').filter((kv) => kv !== '' && !kv.startsWith('imageView2'));
  const search = kept.length ? '?' + kept.join('&') : '';
  return u.origin + u.pathname + search + u.hash;
}
