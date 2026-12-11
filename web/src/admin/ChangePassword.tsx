import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Button, Card, ErrorBox, Field, Input, Notice } from '../components/ui.tsx';
import { api, ApiError } from '../lib/api.ts';
import { useAction } from '../lib/hooks.ts';
import { useStaff } from './AdminApp.tsx';

export function AdminChangePassword() {
  const { me, refresh, logout } = useStaff();
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [done, setDone] = useState(false);
  const { busy, error, run, setError } = useAction();
  const navigate = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.next !== form.confirm) {
      setError(new ApiError(400, 'MISMATCH', 'Hai lần nhập mật khẩu mới không khớp.'));
      return;
    }
    const ok = await run(() => api('/admin/me/password', { body: { currentPassword: form.current, newPassword: form.next } }));
    if (ok) {
      setDone(true);
      await refresh();
      setTimeout(() => navigate('/admin', { replace: true }), 800);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <Card title="Đổi mật khẩu" className="w-full max-w-sm">
        {me?.mustChangePassword && (
          <div className="mb-4">
            <Notice tone="warn">Đây là mật khẩu tạm thời. Hãy đặt mật khẩu riêng trước khi tiếp tục.</Notice>
          </div>
        )}
        {done ? (
          <Notice tone="good">Đã đổi mật khẩu.</Notice>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <Field label="Mật khẩu hiện tại">
              <Input type="password" value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} required />
            </Field>
            <Field label="Mật khẩu mới" hint="Ít nhất 6 ký tự">
              <Input type="password" value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} minLength={6} required />
            </Field>
            <Field label="Nhập lại mật khẩu mới">
              <Input type="password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} required />
            </Field>
            <ErrorBox error={error} />
            <div className="flex gap-2">
              <Button type="submit" disabled={busy} className="flex-1">
                Lưu
              </Button>
              <Button
                variant="secondary"
                onClick={() => (me?.mustChangePassword ? void logout().then(() => navigate('/admin/login')) : navigate(-1))}
              >
                {me?.mustChangePassword ? 'Đăng xuất' : 'Quay lại'}
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
