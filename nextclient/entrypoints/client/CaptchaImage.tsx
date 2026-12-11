// 图形验证码的图 + 刷新（R4-06 / alpha.24）：
// - 刷新是一个真按钮（能聚焦，回车、空格都按得动）——原来是不能聚焦的裸 img，键盘和读屏用户刷不了；
// - 地址只在挂载和点刷新时取。原来写的是 src={captchaImageUrl()}，每次渲染都重新取（地址带 time 参数），
//   在验证码输入框里每敲一个字图就换一张，照着旧图输入的码永远对不上。
import { useState } from 'react';
import { captchaImageUrl } from '../../lib/auth';

export function CaptchaImage({ imgTest }: { imgTest: string }) {
  const [url, setUrl] = useState(() => captchaImageUrl());
  return (
    <button type="button" className="captcha-refresh" data-test="captcha-refresh"
      aria-label="换一张验证码" title="换一张验证码"
      style={{ padding: 0, border: 0, background: 'none', cursor: 'pointer', lineHeight: 0 }}
      onClick={() => setUrl(captchaImageUrl())}>
      <img data-test={imgTest} src={url} alt="图形验证码"
        style={{ height: 40, borderRadius: 6, border: '1px solid var(--border2)', display: 'block' }} />
    </button>
  );
}
