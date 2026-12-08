// 九态渲染组件（E1-5）：所有数据页共用同一状态面——骨架/空/可重试错误/登录/权限。
import { useEffect, useState } from 'react';
import type { Fail, NineState } from '../../lib/broker';
import { failureHint, failureText, isApiDown } from '../../lib/failtext';

// R3-3（账本 U15）：加载超过这么久还没回，骨架下面补一行说明
const SLOW_MS = 6000;

function SlowHint() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, []);
  if (!slow) return null;
  return <p className="page-sub" data-test="slow-hint" style={{ margin: '6px 2px 0' }}>论坛响应较慢，仍在加载…</p>;
}

export function StateBlock(props: {
  state: NineState;
  fail?: Fail | null;
  onRetry?: () => void;
  skeletonRows?: number;
  /** 接口连不上或站点故障时，错误卡上给一个「用网页版打开」的入口（论坛手机版网页的对应页面，决策 D5） */
  webUrl?: string;
  /** 「需要登录」的卡上给一个网页版入口——只给论坛网页不登录也看得到的页面（个人空间，B-08）。
   *  板块、帖子的网页版多半同样要登录，那张卡照旧只有「去登录」（R3-2 的裁决）。与 webUrl 分开成两个参数：
   *  2026-12-06 全量门禁抓到过——共用一个参数时，板块页与帖子页的「需要登录后查看」也跟着多了一个按钮 */
  authWebUrl?: string;
  /** 照上次渲染出来的高度画骨架（R2-1）：容器定高、各行均分。按条数向上取整会多出小半行，换成内容时还要跳一下 */
  skeletonHeight?: number | null;
}) {
  const { state, fail, onRetry, skeletonRows = 5, webUrl, authWebUrl, skeletonHeight } = props;
  if (state === 'OfflinePaused') {
    // R3-1（账本 U14）：浏览器离线，请求被数据层暂停。恢复后它会自己续上，所以不给重试按钮
    return <div className="state-card" data-test="offline">网络已断开，恢复后将自动加载</div>;
  }
  if (state === 'InitialLoading') {
    return (
      <div data-test="skeleton">
        <div style={skeletonHeight ? { height: skeletonHeight, overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 'var(--sp-2)' } : undefined}>
          {Array.from({ length: skeletonRows }, (_, i) => (
            <div key={i} className="skel-row" style={skeletonHeight ? { flex: '1 1 0', minHeight: 0, marginBottom: 0 } : undefined} />
          ))}
        </div>
        <SlowHint />
      </div>
    );
  }
  if (state === 'Empty') {
    return <div className="state-card" data-test="empty">暂无内容</div>;
  }
  if (state === 'RetryableError') {
    // R0-6（账本 U13）：正文按失败类型说人话；服务器原话只放在悬浮提示里
    return (
      <div className="state-card" data-test="error" title={failureHint(fail)}>
        {/* 按钮跟在句子后面，要留出间距——否则句子和按钮、按钮和按钮会贴在一起（2026-11-28 读图发现） */}
        {failureText(fail)}
        {onRetry && <button className="btn" style={{ marginLeft: 8 }} onClick={onRetry}>重试</button>}
        {webUrl && isApiDown(fail) && (
          <a className="btn" data-test="open-web" style={{ marginLeft: 8 }} href={webUrl} target="_blank" rel="noreferrer">用网页版打开 ↗</a>
        )}
      </div>
    );
  }
  if (state === 'AuthRequired') {
    return (
      <div className="state-card" data-test="auth-required">
        需要登录后查看。
        <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <a className="btn btn-primary" data-test="auth-goto-login" href="#/my">去登录 ›</a>
          {/* B-08（2026-12-05）：游客读不到接口里的资料，但论坛网页的公开个人空间看得到——给这条路（与安卓端一致）。
              调用方给了 authWebUrl 才有：只给网页版公开的页面 */}
          {authWebUrl && (
            <a className="btn" data-test="auth-open-web" href={authWebUrl} target="_blank" rel="noreferrer">用网页版打开 ↗</a>
          )}
        </div>
      </div>
    );
  }
  if (state === 'PermissionDenied') {
    return <div className="state-card" data-test="denied">当前账号无权限</div>;
  }
  if (state === 'Unsupported') {
    return <div className="state-card" data-test="unsupported">此功能尚未开放</div>;
  }
  return null; // Data/Refreshing/Stale 由页面渲染数据（Refreshing/Stale 可叠角标）
}

/** 追加页没加载出来：已到的行留在原位，底部给一个就地重试（R3-2，账本 U37） */
export function AppendRetry({ page, onRetry }: { page: number; onRetry: () => void }) {
  return (
    <div className="state-card" data-test="append-retry">
      第 {page} 页没能加载。
      <button className="btn" style={{ marginLeft: 8 }} onClick={onRetry}>重新加载第 {page} 页</button>
    </div>
  );
}

export function StateBadge({ state }: { state: NineState }) {
  if (state === 'Refreshing') {
    return <span data-test="stale-badge" style={{ fontSize: 11, color: 'var(--text3)' }}>更新中…</span>;
  }
  if (state === 'Stale') {
    return <span data-test="stale-badge" style={{ fontSize: 11, color: 'var(--text3)' }}>可能已过期</span>;
  }
  return null;
}
