import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../lib/api.ts';
import { useAction } from '../lib/hooks.ts';
import { usePlayer } from './PlayerApp.tsx';
import { PButton, PCard, PError, PInput } from './pui.tsx';

export function PlayerChangePassword() {
  const { me, refresh, logout } = usePlayer();
  const forced = !!me?.mustChangePassword;
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  const { busy, error, run, setError } = useAction();
  const navigate = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== confirm) {
      setError(new ApiError(400, 'MISMATCH', 'Hai lần nhập mật khẩu mới không khớp.'));
      return;
    }
    const ok = await run(() => api('/me/password', { body: { currentPassword: forced ? undefined : current, newPassword: next } }));
    if (ok) {
      setDone(true);
      await refresh();
      setTimeout(() => navigate('/', { replace: true }), 900);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-md">
        <PCard glow>
          <h1 className="text-2xl font-bold">{forced ? 'Đặt mật khẩu của bạn' : 'Đổi mật khẩu'}</h1>
          <p className="mt-1 mb-5 text-sm text-slate-400">
            {forced
              ? `Chào ${me?.displayName}! Đây là lần đầu bạn đăng nhập (hoặc mật khẩu vừa được reset). Hãy đặt mật khẩu riêng để không ai đổi mất quà của bạn.`
              : 'Mật khẩu từ 4 ký tự trở lên.'}
          </p>
          {done ? (
            <div className="rounded-xl bg-emerald-500/15 px-4 py-3 text-emerald-200">Đã lưu mật khẩu mới 🎉</div>
          ) : (
            <form onSubmit={submit} className="space-y-4" autoComplete="off">
              {!forced && (
                <PInput type="password" placeholder="Mật khẩu hiện tại" value={current} onChange={(e) => setCurrent(e.target.value)} required />
              )}
              <PInput type="password" placeholder="Mật khẩu mới (ít nhất 4 ký tự)" value={next} onChange={(e) => setNext(e.target.value)} minLength={4} required autoFocus />
              <PInput type="password" placeholder="Nhập lại mật khẩu mới" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
              <PError error={error} />
              <div className="flex gap-3">
                <PButton type="submit" className="flex-1" disabled={busy}>
                  Lưu mật khẩu
                </PButton>
                <PButton
                  variant="ghost"
                  onClick={() => (forced ? void logout().then(() => navigate('/login', { replace: true })) : navigate(-1))}
                >
                  {forced ? 'Đăng xuất' : 'Quay lại'}
                </PButton>
              </div>
            </form>
          )}
        </PCard>
      </div>
    </div>
  );
}
