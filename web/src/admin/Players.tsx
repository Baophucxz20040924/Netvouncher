import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  Badge,
  Button,
  Card,
  ErrorBox,
  Field,
  Input,
  Loading,
  Modal,
  Notice,
  PageTitle,
  Pagination,
  Select,
  Table,
  td,
  tdNum,
} from '../components/ui.tsx';
import { api, ApiError } from '../lib/api.ts';
import { fmtDate, fmtDateTime, fmtSignedVoucher, fmtVnd, fmtVoucher, ledgerLabel, parseVoucherInput, REDEMPTION_LABEL } from '../lib/format.ts';
import { useAction, useApi, useAutoRefresh } from '../lib/hooks.ts';
import type { AdminPlayer, LedgerItem, Paged, Redemption } from '../lib/types.ts';
import { useStaff } from './AdminApp.tsx';

export function AdminPlayers() {
  const { me } = useStaff();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('username');
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const { data, error, loading, reload } = useApi<Paged<AdminPlayer> & { pageSize: number }>(
    `/admin/players?q=${encodeURIComponent(query)}&sort=${sort}&page=${page}`,
  );
  useAutoRefresh(() => void reload(), 30_000);

  const search = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setQuery(q);
  };

  return (
    <div>
      <PageTitle
        subtitle="Tìm theo tên tài khoản FNet để xem số voucher, lịch sử, hoặc reset mật khẩu khi khách quên."
        actions={me?.role === 'ADMIN' && <Button onClick={() => setShowCreate(true)}>Tạo tài khoản</Button>}
      >
        Người chơi
      </PageTitle>
      <Card>
        <form onSubmit={search} className="mb-4 flex flex-wrap gap-2">
          <Input className="max-w-xs" placeholder="Tên tài khoản…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <Button type="submit">Tìm</Button>
          <Select className="ml-auto max-w-56" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="username">Sắp theo tên</option>
            <option value="balance">Nhiều voucher nhất</option>
            <option value="topup">Nạp nhiều nhất</option>
            <option value="recent">Mới tạo gần đây</option>
          </Select>
        </form>
        <ErrorBox error={error} />
        {loading && !data ? (
          <Loading />
        ) : (
          <>
            <Table head={['Tài khoản', 'Voucher', 'Tổng đã nạp', 'Tổng voucher nhận', 'Đăng nhập gần nhất', 'Trạng thái']}>
              {data?.items.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className={td}>
                    <Link to={`/admin/nguoi-choi/${p.id}`} className="font-medium text-indigo-700 hover:underline">
                      {p.displayName}
                    </Link>
                    {!p.nameConfirmed && (
                      <>
                        {' '}
                        <Badge color="amber">Chưa xác nhận tên</Badge>
                      </>
                    )}
                    {p.fnetUserIds && <div className="text-xs text-slate-400">FNet UserId {p.fnetUserIds}</div>}
                  </td>
                  <td className={`${tdNum} font-semibold ${p.balanceX100 < 0 ? 'text-rose-600' : ''}`}>{fmtVoucher(p.balanceX100)}</td>
                  <td className={tdNum}>{fmtVnd(p.lifetimeTopupVnd)}</td>
                  <td className={tdNum}>{fmtVoucher(p.lifetimeVouchersX100)}</td>
                  <td className={td}>{p.lastLoginAt ? fmtDateTime(p.lastLoginAt) : <span className="text-slate-400">Chưa đăng nhập</span>}</td>
                  <td className={td}>{p.status === 'LOCKED' ? <Badge color="red">Bị khóa</Badge> : <Badge color="green">Hoạt động</Badge>}</td>
                </tr>
              ))}
            </Table>
            {data && data.items.length === 0 && <p className="py-6 text-center text-sm text-slate-500">Không tìm thấy người chơi.</p>}
            {data && <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
          </>
        )}
      </Card>
      {showCreate && <CreatePlayerDialog onClose={() => setShowCreate(false)} />}
    </div>
  );
}

function CreatePlayerDialog({ onClose }: { onClose: () => void }) {
  const [username, setUsername] = useState('');
  const action = useAction();
  const navigate = useNavigate();
  const create = async () => {
    const p = await action.run(() => api<AdminPlayer>('/admin/players', { body: { username } }));
    if (p) navigate(`/admin/nguoi-choi/${p.id}`);
  };
  return (
    <Modal
      title="Tạo tài khoản người chơi"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Thôi
          </Button>
          <Button disabled={action.busy || !username.trim()} onClick={create}>
            Tạo
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        Thường không cần: tài khoản được tạo tự động khi import. Chỉ tạo thủ công khi khách muốn đăng nhập trước lần nạp đầu tiên. Tên phải <b>giống hệt</b> tên trong
        FNet.
      </p>
      <Field label="Tên tài khoản FNet">
        <Input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
      </Field>
      <ErrorBox error={action.error} />
    </Modal>
  );
}

export function AdminPlayerDetail() {
  const { id } = useParams();
  const { me } = useStaff();
  const isAdmin = me?.role === 'ADMIN';
  const detail = useApi<{ player: AdminPlayer; redemptions: Redemption[] }>(`/admin/players/${id}`);
  const [page, setPage] = useState(1);
  const ledger = useApi<Paged<LedgerItem> & { pageSize: number }>(`/admin/players/${id}/ledger?page=${page}`);
  useAutoRefresh(() => {
    void detail.reload();
    void ledger.reload();
  }, 15_000);
  const action = useAction();
  const [message, setMessage] = useState('');
  const [showAdjust, setShowAdjust] = useState(false);

  if (detail.loading && !detail.data) return <Loading />;
  if (!detail.data) return <ErrorBox error={detail.error} />;
  const p = detail.data.player;

  const reload = async () => {
    await detail.reload();
    await ledger.reload();
  };

  const resetPassword = async () => {
    if (!window.confirm(`Reset mật khẩu của ${p.displayName} về mặc định?`)) return;
    const r = await action.run(() => api<{ defaultPassword: string }>(`/admin/players/${p.id}/reset-password`, { method: 'POST' }));
    if (r) {
      setMessage(`Đã reset. Khách đăng nhập bằng mật khẩu “${r.defaultPassword}” và sẽ được yêu cầu đặt mật khẩu mới.`);
      await reload();
    }
  };

  const toggleLock = async () => {
    const lock = p.status === 'ACTIVE';
    if (!window.confirm(lock ? `Khóa tài khoản ${p.displayName}? Khách sẽ không đăng nhập được.` : `Mở khóa ${p.displayName}?`)) return;
    const r = await action.run(() => api(`/admin/players/${p.id}/${lock ? 'lock' : 'unlock'}`, { method: 'POST' }));
    if (r) {
      setMessage(lock ? 'Đã khóa tài khoản.' : 'Đã mở khóa tài khoản.');
      await reload();
    }
  };

  return (
    <div className="space-y-5">
      <PageTitle
        subtitle={`Tạo ${fmtDateTime(p.createdAt)} (${p.createdVia === 'IMPORT' ? 'tự động khi import' : 'thủ công'}) · Đăng nhập gần nhất: ${p.lastLoginAt ? fmtDateTime(p.lastLoginAt) : 'chưa'}`}
        actions={
          <>
            <Button variant="secondary" onClick={resetPassword} disabled={action.busy}>
              Reset mật khẩu
            </Button>
            {isAdmin && (
              <>
                <Button variant="secondary" onClick={() => setShowAdjust(true)}>
                  Điều chỉnh voucher
                </Button>
                <Button variant={p.status === 'ACTIVE' ? 'danger' : 'success'} onClick={toggleLock} disabled={action.busy}>
                  {p.status === 'ACTIVE' ? 'Khóa tài khoản' : 'Mở khóa'}
                </Button>
              </>
            )}
          </>
        }
      >
        {p.displayName} {p.status === 'LOCKED' && <Badge color="red">Bị khóa</Badge>}{' '}
        {!p.nameConfirmed && <Badge color="amber">Chưa xác nhận tên</Badge>}
        {p.fnetUserIds && <span className="ml-2 text-sm font-normal text-slate-400">FNet UserId {p.fnetUserIds}</span>}
      </PageTitle>

      {message && <Notice tone="good">{message}</Notice>}
      <ErrorBox error={action.error} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium uppercase text-slate-500">Voucher hiện có</div>
          <div className={`num mt-1 text-3xl font-bold ${p.balanceX100 < 0 ? 'text-rose-600' : 'text-indigo-700'}`}>{fmtVoucher(p.balanceX100)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium uppercase text-slate-500">Tổng đã nạp</div>
          <div className="num mt-1 text-2xl font-bold">{fmtVnd(p.lifetimeTopupVnd)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium uppercase text-slate-500">Tổng voucher đã nhận</div>
          <div className="num mt-1 text-2xl font-bold">{fmtVoucher(p.lifetimeVouchersX100)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium uppercase text-slate-500">Mật khẩu</div>
          <div className="mt-2 text-sm">{p.usesDefaultPassword ? <Badge color="amber">Đang dùng mặc định</Badge> : <Badge color="green">Đã đặt riêng</Badge>}</div>
        </div>
      </div>

      <Card title="Nhật ký voucher">
        <ErrorBox error={ledger.error} />
        <Table head={['Thời điểm', 'Loại', 'Chi tiết', 'Voucher', 'Số dư sau', 'Người thực hiện']}>
          {ledger.data?.items.map((l) => (
            <tr key={l.id}>
              <td className={td}>{fmtDateTime(l.createdAt)}</td>
              <td className={td}>{ledgerLabel(l.type, l.deltaX100)}</td>
              <td className={td}>
                {l.businessDate && <span>Ngày {fmtDate(l.businessDate)} · </span>}
                {l.amountVnd !== null && <span>{fmtVnd(l.amountVnd)} ({l.topupCount} lần) · </span>}
                {l.batchId && (
                  <Link to={`/admin/imports/${l.batchId}`} className="text-indigo-700 hover:underline">
                    Lô #{l.batchId}
                  </Link>
                )}
                {l.note && <div className="text-xs text-slate-500">{l.note}</div>}
              </td>
              <td className={`${tdNum} font-semibold ${l.deltaX100 < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{fmtSignedVoucher(l.deltaX100)}</td>
              <td className={tdNum}>{fmtVoucher(l.balanceAfterX100)}</td>
              <td className={td}>{l.actorType === 'PLAYER' ? 'Khách' : (l.actorName ?? 'Hệ thống')}</td>
            </tr>
          ))}
        </Table>
        {ledger.data && <Pagination page={page} pageSize={ledger.data.pageSize} total={ledger.data.total} onPage={setPage} />}
      </Card>

      <Card title="Đơn đổi quà gần đây">
        {detail.data.redemptions.length === 0 ? (
          <p className="text-sm text-slate-500">Chưa đổi quà.</p>
        ) : (
          <Table head={['Mã đơn', 'Quà', 'Voucher', 'Trạng thái', 'Thời điểm']}>
            {detail.data.redemptions.map((r) => (
              <tr key={r.id}>
                <td className={`${td} font-mono`}>{r.code}</td>
                <td className={td}>
                  {r.quantity} × {r.itemName}
                </td>
                <td className={tdNum}>{fmtVoucher(r.totalX100)}</td>
                <td className={td}>{REDEMPTION_LABEL[r.status]}</td>
                <td className={td}>{fmtDateTime(r.createdAt)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {showAdjust && (
        <AdjustDialog
          player={p}
          onClose={() => setShowAdjust(false)}
          onDone={async () => {
            setShowAdjust(false);
            setMessage('Đã điều chỉnh voucher.');
            await reload();
          }}
        />
      )}
    </div>
  );
}

function AdjustDialog({ player, onClose, onDone }: { player: AdminPlayer; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const action = useAction();
  const deltaX100 = parseVoucherInput(amount);

  const submit = async () => {
    if (deltaX100 === null || deltaX100 === 0) {
      action.setError(new ApiError(400, 'BAD', 'Nhập số voucher hợp lệ, ví dụ 2 hoặc -1,5 (tối đa 2 chữ số thập phân).'));
      return;
    }
    const r = await action.run(() => api(`/admin/players/${player.id}/adjust`, { body: { deltaX100, note } }));
    if (r) onDone();
  };

  return (
    <Modal
      title={`Điều chỉnh voucher — ${player.displayName}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Thôi
          </Button>
          <Button disabled={action.busy || !note.trim()} onClick={submit}>
            Lưu
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600">Hiện có {fmtVoucher(player.balanceX100)} voucher. Nhập số dương để cộng, số âm để trừ.</p>
      <Field label="Số voucher" hint={deltaX100 !== null && deltaX100 !== 0 ? `Sau điều chỉnh: ${fmtVoucher(player.balanceX100 + deltaX100)} voucher` : 'Ví dụ: 5 hoặc -1,5'}>
        <Input value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
      </Field>
      <Field label="Lý do (bắt buộc)">
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ví dụ: thưởng top nạp tuần" />
      </Field>
      <ErrorBox error={action.error} />
    </Modal>
  );
}
