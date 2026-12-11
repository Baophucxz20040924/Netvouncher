import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../lib/api.ts';
import { useAction, useApi } from '../lib/hooks.ts';
import type { PlayerMe } from '../lib/types.ts';
import { PButton, PCard, PError, PInput } from './pui.tsx';

export function PlayerLogin({ onLoggedIn }: { onLoggedIn: (me: PlayerMe) => void }) {
  const info = useApi<{ cafeName: string }>('/public/info');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  const navigate = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const me = await run(() => api<PlayerMe>('/auth/login', { body: { username, password } }));
    if (me) {
      onLoggedIn(me);
      navigate(me.mustChangePassword ? '/doi-mat-khau' : '/', { replace: true });
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <img src="/favicon.svg" alt="" className="mx-auto mb-4 h-16 w-16" />
          <h1 className="neon-text text-4xl font-extrabold tracking-tight">NET VOUCHER</h1>
          <p className="mt-2 text-slate-400">{info.data?.cafeName ?? ''} · Nạp càng nhiều, quà càng to</p>
        </div>
        <PCard glow>
          <form onSubmit={submit} className="space-y-4" autoComplete="off">
            <div>
              <label className="mb-1.5 block text-sm text-slate-300" htmlFor="u">
                Tên tài khoản FNet
              </label>
              <PInput id="u" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="off" required />
            </div>
            <div>
              <label className="mb-1.5 block text-sm text-slate-300" htmlFor="p">
                Mật khẩu
              </label>
              <PInput id="p" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" required />
            </div>
            <PError error={error} />
            <PButton type="submit" className="w-full py-3 text-base" disabled={busy}>
              {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
            </PButton>
          </form>
        </PCard>
        <p className="mt-5 text-center text-sm text-slate-400">
          Lần đầu đăng nhập? Hỏi nhân viên quầy mật khẩu mặc định — sau đó bạn sẽ tự đặt mật khẩu riêng.
          <br />
          Mỗi 10.000đ nạp = 1 voucher. Voucher được cộng vào cuối mỗi ngày.
        </p>
      </div>
    </div>
  );
}
