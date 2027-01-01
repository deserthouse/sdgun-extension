// G4→N-B1 搜索页：双通道（板块/圈子 | 用户）。行键=soak3 实测（圈子 id/name/icon_tburl/link；用户 id/name/cert_des）。
// 帖子内容搜索站方没有开放接口（soak 实测与 2026-10-21 测绘互证）→ 由论坛网页版的搜索承接，界面上叫「网页版搜索」。
import { useState } from 'react';
import { useEndpoint } from '../../lib/queries';
import { StateBlock, StateBadge } from './StateBlock';
import { Avatar } from './Avatar';
import { SafeImg } from './SafeImg';
import { cardLinkTarget } from '../../lib/linkmap';
import { clip } from '../../lib/format';

/* eslint-disable @typescript-eslint/no-explicit-any */

export function SearchPage() {
  const [text, setText] = useState('');
  const [fired, setFired] = useState('');
  const [tab, setTab] = useState<'circle' | 'user'>('circle');
  const circleQ = useEndpoint('allTopicSearch', { keyword: fired, p: 1, step: 20 },
    { enabled: fired !== '' && tab === 'circle' });
  const userQ = useEndpoint('userSearch', { name: fired, p: 1, step: 20 },
    { enabled: fired !== '' && tab === 'user' });
  const q = tab === 'circle' ? circleQ : userQ;
  const rows = ((q.data as any)?.list ?? []) as any[];
  return (
    <section data-reading="">   {/* 批 6 ③：结果行是阅读面；输入框与按钮不跟（pages.css 的复位规则） */}
      <div className="page-header">
        <h1 className="page-title" data-test="page-title">搜索</h1>
      </div>
      <form className="composer" data-test="search-form" onSubmit={(e) => {
        e.preventDefault();
        setFired(text.trim());
      }}>
        <div className="composer-field">
          <label className="composer-label" htmlFor="search-input">搜索板块、圈子或用户</label>
          <input id="search-input" className="composer-input" data-test="search-input"
            value={text} placeholder="输入关键词，回车搜索"
            onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="chiprow" style={{ alignItems: 'center' }}>
          <button className="btn btn-primary" data-test="search-go" type="submit"
            disabled={!text.trim()}>搜索</button>
          <StateBadge state={fired ? q.state : 'Data'} />
          <a className="chip" target="_blank" rel="noreferrer" data-test="search-h5"
            href={`https://bbs.sdgun.com.cn/search.php?mod=forum&mobile=2&srchtxt=${encodeURIComponent(text.trim() || fired)}`}>
            网页版搜索 ↗</a>
        </div>
        {/* 批 V1-a（审查报告 §二十八.4 第 5 条）：分类与搜索框放在同一组里、留出间隔（原先贴在表单下面，间隔是 0）；
            选中的样子由样式表按 aria-pressed 画（原先两个分类选中与未选中同色） */}
        {fired && (
          <div className="chiprow" data-test="search-tabs" style={{ marginTop: 4, marginBottom: 0 }}>
            <button className={'chip' + (tab === 'circle' ? ' on' : '')} data-test="search-tab-circle"
              aria-pressed={tab === 'circle'}
              onClick={() => setTab('circle')}>板块/圈子</button>
            <button className={'chip' + (tab === 'user' ? ' on' : '')} data-test="search-tab-user"
              aria-pressed={tab === 'user'}
              onClick={() => setTab('user')}>用户</button>
          </div>
        )}
      </form>
      {/* 输入框里的词改了、还没再搜：下面的结果仍是上一次那一个词的——写明白（批 4R-a，审查报告 §二十七 SC-08；
          同一处：「网页版搜索」带输入框里现在的词，此前带的是上一次提交的） */}
      {fired && text.trim() !== fired && (
        <div className="card-meta" data-test="search-stale" style={{ marginBottom: 10 }}>
          下面是「{fired}」的结果；输入框里的词改了，回车或点「搜索」看新的
        </div>
      )}
      {/* 空态时跳过公共状态组件——页面自有空态卡即终态（收藏、消息页的互斥写法；此前两张卡叠在一起） */}
      {fired && q.state !== 'Empty' && <StateBlock state={q.state} fail={q.fail} onRetry={() => q.refetch()} skeletonRows={3} />}
      {fired && q.state === 'Empty' && (
        <div className="state-card" data-test="search-empty">
          {tab === 'circle' ? '没有匹配的板块或圈子。搜帖子请用「网页版搜索」。'
            : '没有匹配的用户。'}
        </div>
      )}
      {tab === 'circle' && rows.map((r, i) => {
        // R4-03（alpha.24）：站方 link 过统一链接闸（cardLinkTarget）——站内可映射→客户端路由；
        // 站外 http(s)→外开；javascript:、data:、相对路径、没有 link→不可点（此前原样放进 href）
        const tgt = cardLinkTarget(r.link);
        // B-03（2026-12-05）：圈子行带图标（接口行带 icon_tburl），取不到时是首字占位——与目录卡片同一套
        const icon = typeof r.icon_tburl === 'string' && r.icon_tburl ? r.icon_tburl
          : typeof r.icon_url === 'string' && r.icon_url ? r.icon_url : '';
        const name = String(r.name ?? `(圈子 ${r.id ?? ''})`);
        const inner = (
          <span className="search-row-body">
            {icon
              ? <SafeImg className="board-icon" srcs={[icon]} alt="" referrerPolicy="no-referrer"
                  fallbackClassName="board-icon-empty" fallbackLabel={`${name}图标`}>
                  {(r.name || '?')[0]}
                </SafeImg>
              : <span className="board-icon board-icon-empty">{(r.name || '?')[0]}</span>}
            <span className="search-row-text">
              <div className="card-title">{name}</div>
              {r.info ? <div className="card-sub">{clip(r.info, 80)}</div> : null}
            </span>
          </span>
        );
        return tgt
          ? <a key={String(r.id ?? i)} className="card search-row-circle" data-test="search-row"
              href={tgt.href} {...(tgt.external ? { target: '_blank', rel: 'noreferrer' } : {})}>{inner}</a>
          : <div key={String(r.id ?? i)} className="card search-row-circle" data-test="search-row">{inner}</div>;
      })}
      {tab === 'user' && rows.map((u, i) => {
        const uid = String(u.user_id ?? u.id ?? '');
        return uid
          // B-03：用户行带头像（接口行带 head），没有头像时是人物轮廓
          ? <a key={uid + i} className="card search-row-user" data-test="search-row" data-user-row="1"
              href={`#/user/${uid}`}>
              <Avatar src={u.head} name={u.name} size={40} />
              <span className="search-row-text">
                <div className="card-title">{String(u.name ?? `(用户 ${uid})`)}</div>
                {u.cert_des ? <div className="card-sub">{String(u.cert_des)}</div> : null}
              </span>
            </a>
          : null;
      })}
    </section>
  );
}
