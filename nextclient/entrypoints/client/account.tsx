// G5 账号设置（F28 写面生产化，2026-10-31 口径：生产适配器+合成验证，真实变更=用户本人）。
// 端点（jadx 静态取证）：changePswdPhoneCode + changePassword v5（改密两步，批 6 ② 浏览器补充）/ privacyFindSet（找朋友隐私）/ homePageSetting（主页可见）。
import { useEffect, useRef, useState } from 'react';
import { runMutation, type MutationState } from '../../lib/mutation';
import { useSession } from '../../lib/session';
import { callEndpoint, isFail } from '../../lib/broker';
import { toast } from './toast';
import { encryptPassword } from '../../lib/rsa';
import { fetchAccountInfo } from '../../lib/auth';
import { changeParams, codeBlocker, codeParams, maskPhone, normalizePhone, phoneOf, resetBlocker } from '../../lib/password';
import { clip } from '../../lib/format';
import { StateBlock } from './StateBlock';
import { useEndpoint } from '../../lib/queries';
import { useQueryClient } from '@tanstack/react-query';

function useWrite() {
  const [phase, setPhase] = useState<MutationState | 'idle'>('idle');
  const [msg, setMsg] = useState('');
  async function go(endpoint: string, params: Record<string, string | number>): Promise<MutationState> {
    setPhase('Submitting');
    setMsg('');
    const r = await runMutation({ endpointId: endpoint, params, timeoutMs: 15000 });
    setPhase(r.state);
    setMsg(r.msg ?? (r.state === 'Confirmed' ? '已保存' : ''));
    if (r.state === 'Confirmed') setTimeout(() => setPhase('idle'), 2000);
    return r.state;
  }
  return { phase, msg, go };
}

// 批 6 ② 浏览器补充（审查报告 §四十二 42.5）：改密按官方的两步走（jadx ChangePasswordActivity）——
// ① 给绑定的手机号发验证码（changePswdPhoneCode：country_code / phone），② 验证码 + 新密码（changePassword：phone / password / code），
// 改成了即登出、回「我的」。手机号从 getUserInfo 的 phone 读（2027-01-02 登录态实取：11 位、全数字），打码显示；没读到才让用户填。
// 原来这张卡发的是 oldpassword / newpassword（静态推断），对真端点发不成立。
// 结果未知的处置：发验证码那一步可以重发（无副作用）、可以继续；改密那一步不重发（验证码多半已经用过），引导去重新登录。
function PasswordSection() {
  const { session, logout } = useSession();
  const uid = session === 'loading' ? '' : String(session.auth?.userId ?? '');
  const [phone, setPhone] = useState<string | null>(null);
  const [typedPhone, setTypedPhone] = useState('');
  const [step, setStep] = useState<1 | 2>(1);
  const [code, setCode] = useState('');
  const [newPw, setNewPw] = useState('');
  const [again, setAgain] = useState('');
  const [phase, setPhase] = useState<MutationState | 'idle'>('idle');
  const [msg, setMsg] = useState('');
  /** 结果未知：第一步（可以「我已收到验证码」/「重新获取」）与第二步（锁住、引导去登录）各一种 */
  const [unknown, setUnknown] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!uid) return;
    fetchAccountInfo(uid)
      .then((info) => { if (alive) setPhone(phoneOf(info)); })
      .catch(() => { /* 读不到手机号：让用户自己填 */ });
    return () => { alive = false; };
  }, [uid]);
  const usePhone = phone ?? normalizePhone(typedPhone);
  async function run(endpoint: string, params: Record<string, string>): Promise<MutationState> {
    setPhase('Submitting'); setMsg(''); setUnknown(false);
    const r = await runMutation({ endpointId: endpoint, params, timeoutMs: 15000 });
    setPhase(r.state); setMsg(r.msg ?? '');
    return r.state;
  }
  async function sendCode() {
    if (!usePhone || phase === 'Submitting') return;
    const st = await run('changePswdPhoneCode', codeParams(usePhone));
    if (st === 'Confirmed') { setStep(2); setMsg('验证码已发出，请查收短信'); }
    else if (st === 'OutcomeUnknown' || st === 'CaptchaNeeded') setUnknown(true);
  }
  const blocker = step === 2 ? resetBlocker(code, newPw, again) : null;
  async function submit() {
    if (!usePhone || blocker || phase === 'Submitting' || unknown) return;
    const st = await run('changePassword', changeParams(usePhone, newPw, code, encryptPassword));
    if (st === 'Confirmed') {
      // 官方：改完即登出。清本客户端的会话、回「我的」（登录卡在上面）
      setMsg('密码已修改，请用新密码重新登录');
      setPhase('idle');
      await logout();
      location.hash = '#/my';
      return;
    }
    if (st === 'OutcomeUnknown' || st === 'CaptchaNeeded') setUnknown(true);
  }
  const busy = phase === 'Submitting';
  return (
    <div className="card" data-test="pw-card" data-step={step} style={{ marginTop: 12 }}>
      <div className="card-title">修改密码</div>
      <div className="composer" style={{ marginTop: 8 }}>
        {step === 1 && (
          <>
            {phone
              ? <p className="page-sub" data-test="pw-phone" style={{ margin: '0 0 8px' }}>验证码将发送到 {maskPhone(phone)}</p>
              : (
                <div className="composer-field">
                  <label className="composer-label" htmlFor="pw-phone-input">绑定的手机号</label>
                  <input id="pw-phone-input" type="tel" className="composer-input" data-test="pw-phone-input"
                    value={typedPhone} onChange={(e) => setTypedPhone(e.target.value)} />
                </div>
              )}
            {phase === 'Rejected' && <span data-test="pw-rej" style={{ fontSize: 12.5, color: 'var(--text3)' }}>验证码没有发出去：{msg}</span>}
            <div className="chiprow" style={{ alignItems: 'center' }}>
              <button className="btn btn-primary" data-test="pw-code"
                disabled={busy || !usePhone || unknown || codeBlocker(phone, typedPhone) !== null}
                onClick={sendCode}>
                {busy ? '…' : '获取验证码'}
              </button>
            </div>
            {unknown && (
              <div className="chiprow" data-test="pw-code-unknown" style={{ alignItems: 'center', marginTop: 6 }}>
                <span style={{ fontSize: 12.5, color: 'var(--accent)' }}>没有收到站方的明确答复。</span>
                <button className="btn" data-test="pw-code-again" disabled={busy} onClick={sendCode}>重新获取</button>
                <button className="btn" data-test="pw-code-anyway" onClick={() => { setUnknown(false); setMsg(''); setStep(2); }}>我已收到验证码</button>
              </div>
            )}
          </>
        )}
        {step === 2 && (
          <>
            <div className="composer-field">
              <label className="composer-label" htmlFor="pw-code-input">验证码</label>
              <input id="pw-code-input" type="text" inputMode="numeric" className="composer-input" data-test="pw-code-input"
                value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
            <div className="composer-field">
              <label className="composer-label" htmlFor="pw-new">新密码</label>
              <input id="pw-new" type="password" className="composer-input" data-test="pw-new"
                value={newPw} onChange={(e) => setNewPw(e.target.value)} />
            </div>
            <div className="composer-field">
              <label className="composer-label" htmlFor="pw-again">再输一遍</label>
              <input id="pw-again" type="password" className="composer-input" data-test="pw-again"
                value={again} onChange={(e) => setAgain(e.target.value)} />
            </div>
            {blocker && <span data-test="pw-blocker" style={{ fontSize: 12.5, color: 'var(--text3)' }}>{blocker}</span>}
            {phase === 'Rejected' && <span data-test="pw-rej" style={{ fontSize: 12.5, color: 'var(--text3)' }}>没有改成：{msg}</span>}
            {msg === '验证码已发出，请查收短信' && phase === 'idle' && <span data-test="pw-note" style={{ fontSize: 12.5, color: 'var(--text3)' }}>{msg}</span>}
            <div className="chiprow" style={{ alignItems: 'center' }}>
              <button className="btn btn-primary" data-test="pw-go" disabled={busy || unknown || blocker !== null} onClick={submit}>
                {busy ? '提交中…' : '确认修改'}
              </button>
            </div>
            {unknown && (
              <div className="chiprow" data-test="pw-unknown" style={{ alignItems: 'center', marginTop: 6 }}>
                <span style={{ fontSize: 12.5, color: 'var(--accent)' }}>站方没有明确答复。请先用新密码登录试一下；登不上再用旧密码。</span>
                <button className="btn" data-test="pw-relogin" onClick={async () => { await logout(); location.hash = '#/my'; }}>去重新登录</button>
              </div>
            )}
          </>
        )}
      </div>
      <p className="page-sub" style={{ margin: '8px 0 0' }}>真实修改以你的账号执行（成功后需用新密码重新登录）。</p>
    </div>
  );
}

// S3/F11：initial 改 unknown（真实原值无数据源——硬编码 true 是 R3 实锤的谎报）；
// Rejected 回调兑现注释承诺的回滚（旧版注释说"失败自动回滚视觉态"但实现没有）
// 批 4R-a（审查报告 §二十七 SC-04）：未知就画成未知——aria-checked=mixed、旋钮在中间，不再冒充「关」；
// 从未知出发被驳回，回到未知（原先回到点之前的那个假值「关」），并把站方给的理由写出来（原先什么都不显示）
function PrivacyToggle({ id, label, endpoint, onValue, offValue }: {
  id: string; label: string; endpoint: string;
  onValue: string; offValue: string;
}) {
  const [on, setOn] = useState<boolean | null>(null); // null=未知（未从服务端读过原值）
  const { phase, msg, go } = useWrite();
  const checked = on === true;
  const unknown = on === null;
  return (
    <div className="setrow" data-test={`privacy-${id}`} data-state={unknown ? 'unknown' : checked ? 'on' : 'off'}>
      <label className="setrow-label">{label}</label>
      <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
        {unknown && phase !== 'Rejected' && phase !== 'OutcomeUnknown' && (
          <span style={{ fontSize: 12, color: 'var(--text3)' }} data-test={`privacy-unknown-${id}`}>
            当前状态未知，首次切换即以你的账号生效
          </span>
        )}
        {phase === 'Rejected' && (
          <span style={{ fontSize: 12, color: 'var(--accent)' }} data-test={`privacy-rej-${id}`}>没改成：{msg}</span>
        )}
        {phase === 'OutcomeUnknown' && (
          <span style={{ fontSize: 12, color: 'var(--accent)' }} data-test={`privacy-unknown-result-${id}`}>
            {msg || '结果未知——请稍后在官方页核对'}
          </span>
        )}
        {phase === 'Confirmed' && (
          <span style={{ fontSize: 12, color: 'var(--accent)' }} data-test={`privacy-ok-${id}`}>已保存</span>
        )}
        <button className="toggle" role="switch" data-test={`privacy-toggle-${id}`}
          aria-checked={unknown ? 'mixed' : checked} disabled={phase === 'Submitting'}
          onClick={async () => {
            const before = on; // 点之前的值：没改成（驳回 / 没发出去）就回到它
            const v = !checked;
            setOn(v);
            const st = await go(endpoint, v ? { [id]: onValue } : { [id]: offValue });
            // 回滚兑现；结果未知的回到「未知」——站方可能已经改了，画哪个值都是猜
            if (st === 'Rejected' || st === 'CaptchaNeeded') setOn(before);
            else if (st !== 'Confirmed') setOn(null);
          }}>
          <span className="toggle-knob" />
        </button>
      </span>
    </div>
  );
}

// 批 6 ③（审查报告 §四十）：消息提醒。当前值读 notifySettingGet（data 里各项 1 / 0）；拨一个 = notifySettingUpdate?code=<键>&status=<1|0>
//（官方就是 GET）。只画站点启用着的那几项：聊天两项、钱包不画；「特别关心」只在 user_special_relation = 1 时画（官方同）。
// 拨了先换样子；驳回回到原值、写理由；结果未知锁住这一组（不猜站方写没写进去）；成功之后重取一次以站方为准。
export const NOTIFY_ITEMS: readonly (readonly [string, string])[] = [
  ['comment', '评论'], ['focus', '关注'], ['at', '@我的'], ['applaud', '点赞'], ['friend', '交友助手'],
]
export const NOTIFY_SPECIAL: readonly [string, string] = ['special_relation', '特别关心']
/** 接口的一项 → 开关的状态：1 = 开、0 = 关；没有这一项、或不是 0 / 1 = null（未知，不画成关） */
export function notifyFlag(v: unknown): boolean | null {
  if (v === 1 || v === '1') return true
  if (v === 0 || v === '0') return false
  return null
}
function NotifySection() {
  const q = useEndpoint('notifySettingGet');
  const qc = useQueryClient();
  const { phase, msg, go } = useWrite();
  const data = (q.data as any)?.data as Record<string, unknown> | undefined;
  const has = data !== undefined && data !== null;
  const special = notifyFlag((q.data as any)?.user_special_relation) === true;
  // 乐观值：拨了还没落定时先按拨了的样子画；落定（成功）后重取，以站方的为准
  const [opt, setOpt] = useState<Record<string, boolean>>({});
  const locked = phase === 'Submitting' || phase === 'OutcomeUnknown';
  const items = special ? [...NOTIFY_ITEMS, NOTIFY_SPECIAL] : NOTIFY_ITEMS;
  async function flip(code: string, before: boolean | null) {
    const next = !(before === true);
    setOpt((o) => ({ ...o, [code]: next }));
    const st = await go('notifySettingUpdate', { code, status: next ? 1 : 0 });
    if (st === 'Rejected' || st === 'CaptchaNeeded') { setOpt((o) => { const r = { ...o }; delete r[code]; return r; }); return; }
    if (st !== 'Confirmed') return;   // 结果未知：乐观的样子留着、这一组锁着
    void qc.invalidateQueries({ queryKey: ['notifySettingGet'] });
    setTimeout(() => setOpt((o) => { const r = { ...o }; delete r[code]; return r; }), 1500);
  }
  return (
    <div className="card" data-test="notify-card" style={{ marginTop: 12 }}>
      <div className="card-title">消息提醒</div>
      {/* 手里有数据就画开关（重取的那一下不换成状态卡——开关闪一下没了，拨完了看不见它换没换样）；没有数据才由公共状态组件画 */}
      {!has && q.state !== 'Data' && (
        <StateBlock state={q.state} fail={q.fail} onRetry={() => q.refetch()} skeletonRows={2} />
      )}
      {!has && q.state === 'Data' && (
        <p className="page-sub" data-test="notify-nodata" style={{ margin: '8px 0 0' }}>站方没有给出设置项。</p>
      )}
      {has && items.map(([code, label]) => {
        const server = notifyFlag(data?.[code]);
        const on = code in opt ? opt[code] : server;
        return (
          <div className="setrow" key={code} data-test={`notify-${code}`} data-state={on === null ? 'unknown' : on ? 'on' : 'off'}>
            <label className="setrow-label">{label}</label>
            <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
              {on === null && <span style={{ fontSize: 12, color: 'var(--text3)' }} data-test={`notify-unknown-${code}`}>站方没有给这一项的值</span>}
              <button className="toggle" role="switch" data-test={`notify-toggle-${code}`}
                aria-checked={on === null ? 'mixed' : on} disabled={locked || on === null}
                onClick={() => flip(code, server)}>
                <span className="toggle-knob" />
              </button>
            </span>
          </div>
        );
      })}
      {phase === 'Rejected' && (
        <p className="page-sub" data-test="notify-rejected" style={{ margin: '8px 0 0', color: 'var(--accent)' }}>没改成：{msg}</p>
      )}
      {phase === 'OutcomeUnknown' && (
        <p className="page-sub" data-test="notify-unknown-result" style={{ margin: '8px 0 0', color: 'var(--accent)' }}>
          {msg || '结果未知——请稍后回来看一眼，再决定要不要重拨'}；这一组先锁着，刷新之后解锁。
        </p>
      )}
      <p className="page-sub" style={{ margin: '8px 0 0' }}>拨一个开关就是向站方改一项设置（真实修改以你的账号执行）。</p>
    </div>
  );
}

// N-C/G4 头像上传（changUserHead multipart：image=文件+user_id——jadx
// UserInformationActivity.uploadPic 实证）；成功→getUserInfo 重取由页面级查询缓存
// 自然失效承担（此处本地刷新账号卡 name 不变，头像 URL 变化经下一次 fetch 生效）
function HeadUpload() {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'err'>('idle');
  const [err, setErr] = useState('');
  const { session } = useSession();
  const uid = session === 'loading' ? '' : String(session.auth?.userId ?? '');
  return (
    <div className="setrow" data-test="head-upload">
      <label className="setrow-label">更换头像</label>
      <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
        <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }}
          data-test="head-file"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f || !uid) return;
            if (!f.type.startsWith('image/')) { setPhase('err'); setErr('仅支持图片文件'); return; }
            if (f.size > 8 * 1024 * 1024) { setPhase('err'); setErr('图片超过 8MB 限制'); return; }
            setPhase('uploading'); setErr('');
            try {
              const r = await callEndpoint<{ url?: string }>('changUserHead', {
                params: { user_id: uid },
                file: f, fileField: 'image', fileName: f.name,
              });
              if (isFail(r)) throw new Error(r.msg);
              toast('头像已上传（站方处理稍有延迟）', 'ok');
              setPhase('idle');
            } catch (ex) {
              setPhase('err');
              setErr(isFail(ex) ? ex.msg : String((ex as Error).message ?? ex).slice(0, 80));
            }
          }} />
        <button className="btn" data-test="head-pick" disabled={phase === 'uploading'}
          onClick={() => fileRef.current?.click()}>
          {phase === 'uploading' ? '上传中…' : phase === 'err' ? '重试上传' : '选择图片'}
        </button>
        {phase === 'err' && <span data-test="head-err" style={{ color: 'var(--accent)', fontSize: 12.5 }}>{err}</span>}
      </span>
    </div>
  );
}

// N-C/G4 签名编辑（updateUser v4：params=RSA 加密 JSON {"sign":...}——
// SimpleEditActivity:148 实证；RSA 公钥=登录链同源 lib/rsa）
function SignEditor({ current, onSaved }: { current: string; onSaved: (next: string) => void }) {
  const [sign, setSign] = useState('');
  // S10（alpha.24）：加密这一步失败时要看得见——以前异常直接从点击处理里抛出去，点了什么也不发生
  const [encErr, setEncErr] = useState('');
  const { phase, msg, go } = useWrite();
  return (
    <div className="card" data-test="sign-card" style={{ marginTop: 12 }}>
      <div className="card-title">修改签名</div>
      {current ? <div className="card-meta" style={{ margin: '4px 0' }}>当前签名：{clip(current, 40)}</div> : null}
      <div className="composer" style={{ marginTop: 8 }}>
        <div className="composer-field">
          <label className="composer-label" htmlFor="sign-input">新签名（≤60 字）</label>
          <input id="sign-input" className="composer-input" data-test="sign-input"
            value={sign} maxLength={60} onChange={(e) => setSign(e.target.value)} />
        </div>
        <div className="chiprow" style={{ alignItems: 'center' }}>
          <button className="btn btn-primary" data-test="sign-go"
            disabled={phase === 'Submitting' || !sign.trim()}
            onClick={async () => {
              // updateUser v4 契约：params=RSA(JSON)。端点 broker 走 form；
              // RSA 加密在 lib/rsa（encryptPassword 同一 encrypt 基础设施——新增 export）
              setEncErr('');
              const next = sign.trim();
              let params = '';
              try {
                const { encryptParams } = await import('../../lib/rsa');
                params = encryptParams({ sign: next });
              } catch (ex) {
                setEncErr(`签名没能加密，没有发出去：${String((ex as Error)?.message ?? ex).slice(0, 80)}`);
                return;
              }
              const st = await go('updateUser', { params });
              // 保存成功就把卡上的「当前签名」换成这一份（按发出去的值；被驳回的不动）——
              // 以前这一行只在进页面时取一次，保存完看着还是旧签名，要重新进页面才更新
              if (st === 'Confirmed') { setSign(''); onSaved(next); }
            }}>
            {phase === 'Submitting' ? '提交中…' : '保存签名'}
          </button>
          {encErr && <span data-test="sign-enc-err" style={{ fontSize: 12.5, color: 'var(--accent)' }}>{encErr}</span>}
          {phase === 'Confirmed' && <span data-test="sign-ok" style={{ color: 'var(--ok)', fontSize: 13 }}>已保存 ✓</span>}
          {phase === 'OutcomeUnknown' && <span data-test="sign-unknown" style={{ fontSize: 12.5, color: 'var(--accent)' }}>{msg || '结果未知——请稍后在官方页核对'}</span>}
          {phase === 'Rejected' && <span data-test="sign-rej" style={{ fontSize: 12.5, color: 'var(--text3)' }}>{msg}</span>}
        </div>
      </div>
      <p className="page-sub" style={{ margin: '8px 0 0' }}>真实修改以你的账号执行。</p>
    </div>
  );
}

export function AccountSettingsPage() {
  const { session } = useSession();
  const auth = session === 'loading' ? null : session.auth;
  // R4-09（alpha.24）：「修改签名」卡里的「当前签名」原来恒传空串，那一行永远不显示。
  // 这里取一次账号资料（getUserInfo 的 sign 字段，「我的」页的账号卡用的就是它）。
  const uid = auth?.userId ?? '';
  const [sign, setSign] = useState('');
  useEffect(() => {
    let alive = true;
    if (!uid) return;
    fetchAccountInfo(uid)
      .then((info) => { if (alive) setSign(String(info?.sign ?? '')); })
      .catch(() => { /* 取不到就不显示当前签名（输入框照常可用） */ });
    return () => { alive = false; };
  }, [uid]);
  if (session === 'loading') return <p style={{ color: 'var(--text3)' }}>…</p>;
  if (!auth) {
    return (
      <div className="state-card" data-test="account-settings-guest">
        账号设置需登录后使用。
        <div style={{ marginTop: 10 }}><a className="btn" href="#/my">前往登录 ›</a></div>
      </div>
    );
  }
  return (
    <section data-test="account-settings">
      <div className="page-header">
        <p className="crumb"><a href="#/settings">‹ 设置</a></p>
        <h1 className="page-title" data-test="page-title">账号设置</h1>
      </div>
      <HeadUpload />
      <PasswordSection />
      <SignEditor current={sign} onSaved={setSign} />
      <div className="card" style={{ marginTop: 12 }}>
        <div className="card-title">隐私</div>
        {/* S3/F11：参数值域=静态推断待真数据核；初始态=诚实未知（不再硬编码 true）；
            Rejected 回滚已兑现（旧版注释虚诺） */}
        <PrivacyToggle id="is_open_find" label="允许他人通过搜索找到我"
          endpoint="privacyFindSet" onValue="1" offValue="0" />
        <PrivacyToggle id="home_visible" label="他人可见我的主页"
          endpoint="homePageSetting" onValue="1" offValue="0" />
        {/* 批 6 ④（审查报告 §四十一）：黑名单的入口——官方从「隐私设置」进；名单页是 #/blacklist */}
        <div className="setrow" data-test="blacklist-row" style={{ marginTop: 10 }}>
          <span className="setrow-label">黑名单</span>
          <a className="btn" data-test="blacklist-link" href="#/blacklist">查看</a>
        </div>
        <p className="page-sub" style={{ margin: '8px 0 0' }}>
          这两个开关的当前值客户端读不到，所以先显示为未知；没改成时回到原来的状态，并写出原因。
        </p>
      </div>
      {/* 批 6 ③：放在最后——新加的一组不把前面的卡往下顶 */}
      <NotifySection />
    </section>
  );
}
