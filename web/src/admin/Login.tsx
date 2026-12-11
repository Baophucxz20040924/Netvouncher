import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button, ErrorBox, Field, Input, Loading, Notice } from '../components/ui.tsx';
import { api, ApiError } from '../lib/api.ts';
import { useAction, useApi } from '../lib/hooks.ts';
import type { StaffMe } from '../lib/types.ts';
import { useStaff } from './AdminApp.tsx';

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <img src="/favicon.svg" alt="" className="mx-auto mb-3 h-12 w-12" />
          <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
          <p className="text-sm text-slate-500">Net Voucher · Khu quản lý</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">{children}</div>
      </div>
    </div>
  );
}

export function AdminLogin() {
  const { setMe } = useStaff();
  const status = useApi<{ needsSetup: boolean; isLocal: boolean }>('/admin/setup-status');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  const navigate = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const me = await run(() => api<StaffMe>('/admin/auth/login', { body: { username, password } }));
    if (me) {
      setMe(me);
      navigate(me.mustChangePassword ? '/admin/doi-mat-khau' : '/admin', { replace: true });
    }
  };

  return (
    <Shell title="Đăng nhập">
      {status.data?.needsSetup && (
        <div className="mb-4">
          <Notice tone="warn">
            Chưa có tài khoản quản trị. <Link to="/admin/setup" className="font-medium underline">Khởi tạo ngay</Link>
          </Notice>
        </div>
      )}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Tên đăng nhập">
          <Input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required />
        </Field>
        <Field label="Mật khẩu">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <ErrorBox error={error} />
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
        </Button>
      </form>
    </Shell>
  );
}

export function AdminSetup() {
  const { setMe } = useStaff();
  const status = useApi<{ needsSetup: boolean; isLocal: boolean }>('/admin/setup-status');
  const [form, setForm] = useState({ username: 'admin', displayName: 'Chủ quán', password: '', confirm: '' });
  const { busy, error, run, setError } = useAction();
  const navigate = useNavigate();

  if (status.loading) return <Loading />;
  if (!status.data?.needsSetup) {
    return (
      <Shell title="Đã khởi tạo">
        <p className="text-sm text-slate-600">Hệ thống đã có tài khoản quản trị.</p>
        <Link to="/admin/login" className="mt-3 inline-block text-sm font-medium text-indigo-700">
          → Đăng nhập
        </Link>
      </Shell>
    );
  }
  if (!status.data.isLocal) {
    return (
      <Shell title="Khởi tạo hệ thống">
        <Notice tone="warn">
          Vì lý do an toàn, tài khoản quản trị đầu tiên chỉ tạo được ngay trên máy tính tiền. Hãy mở <b>http://localhost:8080/admin/setup</b> trên máy tính tiền.
        </Notice>
      </Shell>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.password !== form.confirm) {
      setError(new ApiError(400, 'MISMATCH', 'Hai lần nhập mật khẩu không khớp.'));
      return;
    }
    const me = await run(() =>
      api<StaffMe>('/admin/setup', { body: { username: form.username, displayName: form.displayName, password: form.password } }),
    );
    if (me) {
      setMe(me);
      navigate('/admin', { replace: true });
    }
  };

  return (
    <Shell title="Khởi tạo hệ thống">
      <p className="mb-4 text-sm text-slate-600">Tạo tài khoản quản trị (chủ quán). Hãy ghi nhớ mật khẩu này.</p>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Tên đăng nhập">
          <Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
        </Field>
        <Field label="Tên hiển thị">
          <Input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} required />
        </Field>
        <Field label="Mật khẩu" hint="Ít nhất 6 ký tự">
          <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} minLength={6} required />
        </Field>
        <Field label="Nhập lại mật khẩu">
          <Input type="password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} required />
        </Field>
        <ErrorBox error={error} />
        <Button type="submit" className="w-full" disabled={busy}>
          Tạo tài khoản quản trị
        </Button>
      </form>
    </Shell>
  );
}
