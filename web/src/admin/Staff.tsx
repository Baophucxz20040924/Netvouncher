import { useState } from 'react';
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Modal, Notice, PageTitle, Select, Table, td } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { fmtDateTime } from '../lib/format.ts';
import { useAction, useApi } from '../lib/hooks.ts';
import { useStaff } from './AdminApp.tsx';

interface StaffRow {
  id: number;
  username: string;
  displayName: string;
  role: 'ADMIN' | 'STAFF';
  isActive: number;
  mustChangePassword: number;
  createdAt: string;
  lastLoginAt: string | null;
}

export function AdminStaff() {
  const { me } = useStaff();
  const list = useApi<StaffRow[]>('/admin/staff');
  const action = useAction();
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<StaffRow | null>(null);
  const [flash, setFlash] = useState('');

  const update = async (s: StaffRow, body: Record<string, unknown>, msg: string) => {
    const ok = await action.run(() => api(`/admin/staff/${s.id}`, { method: 'PUT', body }));
    if (ok) {
      setFlash(msg);
      void list.reload();
    }
  };

  return (
    <div>
      <PageTitle
        subtitle="Nhân viên quầy chỉ vào được Khu nhân viên: xử lý đơn đổi quà, tra cứu và reset mật khẩu cho khách. Quản trị có toàn quyền."
        actions={<Button onClick={() => setCreating(true)}>Thêm nhân viên</Button>}
      >
        Tài khoản nhân viên
      </PageTitle>
      {flash && (
        <div className="mb-3">
          <Notice tone="good">{flash}</Notice>
        </div>
      )}
      <ErrorBox error={action.error ?? list.error} />
      <Card>
        {list.loading && !list.data ? (
          <Loading />
        ) : (
          <Table head={['Tên đăng nhập', 'Tên hiển thị', 'Vai trò', 'Trạng thái', 'Đăng nhập gần nhất', '']}>
            {list.data?.map((s) => (
              <tr key={s.id} className={s.isActive ? '' : 'opacity-60'}>
                <td className={`${td} font-mono`}>{s.username}</td>
                <td className={td}>
                  {s.displayName} {s.id === me?.id && <Badge color="blue">Bạn</Badge>}
                </td>
                <td className={td}>{s.role === 'ADMIN' ? <Badge color="violet">Quản trị</Badge> : <Badge>Nhân viên</Badge>}</td>
                <td className={td}>
                  {s.isActive ? <Badge color="green">Hoạt động</Badge> : <Badge color="red">Đã khóa</Badge>}{' '}
                  {!!s.mustChangePassword && <Badge color="amber">Mật khẩu tạm</Badge>}
                </td>
                <td className={td}>{s.lastLoginAt ? fmtDateTime(s.lastLoginAt) : '—'}</td>
                <td className={`${td} whitespace-nowrap text-right`}>
                  {s.id !== me?.id && (
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setResetting(s)}>
                        Đặt lại mật khẩu
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          update(s, { role: s.role === 'ADMIN' ? 'STAFF' : 'ADMIN' }, `Đã đổi vai trò của ${s.displayName}.`)
                        }
                      >
                        {s.role === 'ADMIN' ? 'Hạ xuống nhân viên' : 'Nâng lên quản trị'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => update(s, { isActive: !s.isActive }, s.isActive ? `Đã khóa ${s.displayName}.` : `Đã mở khóa ${s.displayName}.`)}
                      >
                        {s.isActive ? 'Khóa' : 'Mở khóa'}
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {creating && (
        <StaffDialog
          onClose={() => setCreating(false)}
          onDone={(name) => {
            setCreating(false);
            setFlash(`Đã tạo tài khoản ${name}. Nhân viên sẽ được yêu cầu đổi mật khẩu khi đăng nhập lần đầu.`);
            void list.reload();
          }}
        />
      )}
      {resetting && (
        <ResetDialog
          s={resetting}
          onClose={() => setResetting(null)}
          onDone={() => {
            setFlash(`Đã đặt mật khẩu tạm cho ${resetting.displayName}.`);
            setResetting(null);
            void list.reload();
          }}
        />
      )}
    </div>
  );
}

function StaffDialog({ onClose, onDone }: { onClose: () => void; onDone: (name: string) => void }) {
  const [form, setForm] = useState({ username: '', displayName: '', role: 'STAFF', password: '' });
  const action = useAction();
  const submit = async () => {
    const ok = await action.run(() => api('/admin/staff', { body: form }));
    if (ok) onDone(form.displayName);
  };
  return (
    <Modal
      title="Thêm nhân viên"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Thôi
          </Button>
          <Button disabled={action.busy} onClick={submit}>
            Tạo
          </Button>
        </>
      }
    >
      <Field label="Tên đăng nhập" hint="Chữ không dấu, số, dấu chấm. Ví dụ: nv.ca1">
        <Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoFocus />
      </Field>
      <Field label="Tên hiển thị">
        <Input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
      </Field>
      <Field label="Vai trò">
        <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
          <option value="STAFF">Nhân viên quầy</option>
          <option value="ADMIN">Quản trị</option>
        </Select>
      </Field>
      <Field label="Mật khẩu tạm" hint="Ít nhất 6 ký tự; nhân viên sẽ phải đổi khi đăng nhập lần đầu">
        <Input value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
      </Field>
      <ErrorBox error={action.error} />
    </Modal>
  );
}

function ResetDialog({ s, onClose, onDone }: { s: StaffRow; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const action = useAction();
  const submit = async () => {
    const ok = await action.run(() => api(`/admin/staff/${s.id}/reset-password`, { body: { password } }));
    if (ok) onDone();
  };
  return (
    <Modal
      title={`Đặt lại mật khẩu — ${s.displayName}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Thôi
          </Button>
          <Button disabled={action.busy || password.length < 6} onClick={submit}>
            Lưu
          </Button>
        </>
      }
    >
      <Field label="Mật khẩu tạm mới" hint="Ít nhất 6 ký tự; nhân viên sẽ phải đổi khi đăng nhập">
        <Input value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
      </Field>
      <ErrorBox error={action.error} />
    </Modal>
  );
}
