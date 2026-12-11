import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../lib/api.ts';
import { useAction, useApi } from '../lib/hooks.ts';
import type { PlayerMe } from '../lib/types.ts';
import { PButton, PCard, PError, PInput } from './pui.tsx';

/** Người chơi vừa bấm "Đăng xuất" thì không tự đăng nhập lại ngay theo máy (cho phép đăng nhập tài khoản khác). */
export const MANUAL_LOGIN_KEY = 'nv:manual-login';

export function PlayerLogin({ onLoggedIn }: { onLoggedIn: (me: PlayerMe) => void }) {
  const info = useApi<{ cafeName: string; machineLogin?: boolean }>('/public/info');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  const navigate = useNavigate();
  const [machine, setMachine] = useState<'idle' | 'trying' | 'failed'>('idle');
  const [machineError, setMachineError] = useState<string | null>(null);
  const tried = useRef(false);

  const done = (me: PlayerMe) => {
    sessionStorage.removeItem(MANUAL_LOGIN_KEY);
    onLoggedIn(me);
    navigate(me.mustChangePassword ? '/doi-mat-khau' : '/', { replace: true });
  };

  const machineLogin = async () => {
    setMachine('trying');
    setMachineError(null);
    try {
      done(await api<PlayerMe>('/auth/machine', { method: 'POST' }));
    } catch (e) {
      setMachine('failed');
      setMachineError(e instanceof ApiError ? e.message : 'Không nhận diện được máy này.');
    }
  };

  useEffect(() => {
    if (!info.data?.machineLogin || tried.current || sessionStorage.getItem(MANUAL_LOGIN_KEY)) return;
    tried.current = true;
    void machineLogin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.data]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const me = await run(() => api<PlayerMe>('/auth/login', { body: { username, password } }));
    if (me) done(me);
  };

  const live = !!info.data?.machineLogin;

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <img src="/favicon.svg" alt="" className="mx-auto mb-4 h-16 w-16" />
          <h1 className="neon-text text-4xl font-extrabold tracking-tight">NET VOUCHER</h1>
          <p className="mt-2 text-slate-400">{info.data?.cafeName ?? ''} · Nạp càng nhiều, quà càng to</p>
        </div>
        {live && (
          <PCard glow className="mb-4">
            {machine === 'trying' ? (
              <p className="text-center text-slate-300">Đang nhận diện tài khoản FNet trên máy này…</p>
            ) : (
              <div className="space-y-3 text-center">
                {machineError && <p className="text-sm text-amber-300">{machineError}</p>}
                <PButton type="button" className="w-full py-3 text-base" onClick={() => void machineLogin()}>
                  Vào bằng tài khoản FNet đang chơi trên máy này
                </PButton>
              </div>
            )}
          </PCard>
        )}
        <PCard glow={!live}>
          <form onSubmit={submit} className="space-y-4" autoComplete="off">
            {live && <p className="text-sm text-slate-400">Hoặc đăng nhập bằng tên và mật khẩu:</p>}
            <div>
              <label className="mb-1.5 block text-sm text-slate-300" htmlFor="u">
                Tên tài khoản FNet
              </label>
              <PInput id="u" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus={!live} autoComplete="off" required />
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
          Lần đầu đăng nhập bằng mật khẩu? Hỏi nhân viên quầy mật khẩu mặc định — sau đó bạn sẽ tự đặt mật khẩu riêng.
          <br />
          {live ? 'Mỗi 10.000đ nạp = 1 voucher, cộng ngay sau khi nạp.' : 'Mỗi 10.000đ nạp = 1 voucher. Voucher được cộng vào cuối mỗi ngày.'}
        </p>
      </div>
    </div>
  );
}
