import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Modal, Notice, PageTitle, Pagination, Table, td, tdNum } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { fmtDateTime, fmtVoucher, REDEMPTION_LABEL } from '../lib/format.ts';
import { useAction, useApi, useInterval } from '../lib/hooks.ts';
import type { Paged, Redemption } from '../lib/types.ts';
import { CopyChip, GiftIssues, GiftProgress, giftInstruction } from './FnetGift.tsx';

const TABS = [
  { key: 'PENDING', label: 'Chờ nhận' },
  { key: 'FULFILLED', label: 'Đã giao' },
  { key: 'REJECTED', label: 'Bị từ chối' },
  { key: 'CANCELLED', label: 'Khách hủy' },
  { key: '', label: 'Tất cả' },
];
const COLOR: Record<string, 'amber' | 'green' | 'red' | 'gray'> = { PENDING: 'amber', FULFILLED: 'green', REJECTED: 'red', CANCELLED: 'gray' };

export function AdminRedemptions() {
  const [status, setStatus] = useState('PENDING');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [rejecting, setRejecting] = useState<Redemption | null>(null);
  const [flash, setFlash] = useState('');
  const list = useApi<Paged<Redemption> & { pageSize: number }>(`/admin/redemptions?status=${status}&q=${encodeURIComponent(query)}&page=${page}`);
  const action = useAction();
  useInterval(() => void list.reload(), status === 'PENDING' ? 10_000 : null);

  const fulfill = async (r: Redemption) => {
    const ok = await action.run(() => api<Redemption>(`/admin/redemptions/${r.id}/fulfill`, { method: 'POST' }));
    if (ok) {
      setFlash(`Đã giao ${r.quantity} × ${r.itemName} cho ${r.username} (${r.code}).`);
      void list.reload();
    }
  };

  const search = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setQuery(q);
  };

  return (
    <div>
      <PageTitle subtitle="Khách đưa mã đơn (DV-xxxxxx) → kiểm tra đúng người → giao quà. Danh sách tự làm mới mỗi 10 giây.">
        Đơn đổi quà
      </PageTitle>
      <div className="mb-4">
        <Notice tone="warn">
          <b>Quà giờ chơi:</b> trên FNet dùng <b>“Quản lý tặng tiền”</b> (không dùng “Tiền nạp hội viên”), tặng đúng tài khoản của khách, đúng số tiền, và{' '}
          <b>gõ mã DV-xxxxxx vào ô ghi chú</b>. Khoảng 30 giây sau đơn tự chuyển “Đã giao”, không có nút bấm tay. Tặng thiếu thì danh sách báo còn thiếu bao nhiêu:
          tặng thêm phần đó, ghi cùng mã. Quà phát tại quầy (nước, đồ ăn) vẫn bấm “Đã giao” như cũ.
        </Notice>
      </div>
      <div className="mb-4">
        <GiftIssues prefix="DV" />
      </div>
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setStatus(t.key);
                setPage(1);
              }}
              className={`rounded-full px-3 py-1.5 text-sm ${status === t.key ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
            >
              {t.label}
            </button>
          ))}
          <form onSubmit={search} className="ml-auto flex gap-2">
            <Input className="w-56" placeholder="Mã đơn hoặc tên khách" value={q} onChange={(e) => setQ(e.target.value)} />
            <Button type="submit" variant="secondary">
              Tìm
            </Button>
          </form>
        </div>
        {flash && <div className="mb-3 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{flash}</div>}
        <ErrorBox error={action.error ?? list.error} />
        {list.loading && !list.data ? (
          <Loading />
        ) : (
          <>
            <Table head={['Mã đơn', 'Khách', 'Quà', 'Voucher', 'Đặt lúc', 'Trạng thái', '']}>
              {list.data?.items.map((r) => (
                <tr key={r.id}>
                  <td className={`${td} whitespace-nowrap`}>
                    <span className="font-mono text-base font-bold">{r.code}</span>
                    {r.status === 'PENDING' && r.creditVnd > 0 && <CopyChip text={r.code} title="Chép mã để dán vào ô ghi chú khi tặng tiền trên FNet" />}
                  </td>
                  <td className={td}>
                    <Link to={`/admin/nguoi-choi/${r.playerId}`} className="text-indigo-700 hover:underline">
                      {r.username}
                    </Link>
                    {r.status === 'PENDING' && r.creditVnd > 0 && <CopyChip text={r.username} title="Chép tên đăng nhập để tìm tài khoản trên FNet" />}
                    {r.fnetUserIds && <div className="text-xs text-slate-500">FNet UserId: {r.fnetUserIds}</div>}
                  </td>
                  <td className={td}>
                    <b>{r.quantity}</b> × {r.itemName}
                    {r.creditVnd > 0 && (
                      <div className="text-sm text-slate-600">
                        {giftInstruction(r.code, r.creditVnd, r.givenVnd, r.status === 'PENDING')}
                        {r.status === 'PENDING' && (
                          <CopyChip
                            text={String(Math.max(r.creditVnd - r.givenVnd, 0))}
                            label="Chép số tiền"
                            title="Chép số tiền (chỉ chữ số) để dán vào ô số tiền trên FNet"
                          />
                        )}
                        <GiftProgress given={r.givenVnd} expected={r.creditVnd} />
                      </div>
                    )}
                  </td>
                  <td className={tdNum}>{fmtVoucher(r.totalX100)}</td>
                  <td className={td}>{fmtDateTime(r.createdAt)}</td>
                  <td className={td}>
                    <Badge color={COLOR[r.status]}>{r.status === 'FULFILLED' ? 'Đã giao' : REDEMPTION_LABEL[r.status]}</Badge>
                    {r.status === 'FULFILLED' && r.fnetVoucherId ? (
                      <div className="text-xs text-slate-500">
                        Tự động từ FNet (#{r.fnetVoucherId}) · {fmtDateTime(r.handledAt)}
                      </div>
                    ) : (
                      r.handledByName && <div className="text-xs text-slate-500">{r.handledByName} · {fmtDateTime(r.handledAt)}</div>
                    )}
                    {r.reason && <div className="text-xs text-slate-500">Lý do: {r.reason}</div>}
                  </td>
                  <td className={`${td} whitespace-nowrap text-right`}>
                    {r.status === 'PENDING' && (
                      <div className="flex items-center justify-end gap-2">
                        {r.creditVnd > 0 ? (
                          <span className="text-xs text-slate-500">Chờ tặng tiền trên FNet</span>
                        ) : (
                          <Button size="sm" variant="success" disabled={action.busy} onClick={() => fulfill(r)}>
                            Đã giao
                          </Button>
                        )}
                        {r.givenVnd === 0 && (
                          <Button size="sm" variant="secondary" disabled={action.busy} onClick={() => setRejecting(r)}>
                            Từ chối
                          </Button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
            {list.data && list.data.items.length === 0 && (
              <p className="py-8 text-center text-sm text-slate-500">{status === 'PENDING' ? 'Không có đơn nào đang chờ 👍' : 'Không có đơn nào.'}</p>
            )}
            {list.data && <Pagination page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
          </>
        )}
      </Card>
      {rejecting && (
        <RejectDialog
          r={rejecting}
          onClose={() => setRejecting(null)}
          onDone={() => {
            setFlash(`Đã từ chối đơn ${rejecting.code}, voucher đã hoàn cho khách.`);
            setRejecting(null);
            void list.reload();
          }}
        />
      )}
    </div>
  );
}

function RejectDialog({ r, onClose, onDone }: { r: Redemption; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const action = useAction();
  const submit = async () => {
    const ok = await action.run(() => api(`/admin/redemptions/${r.id}/reject`, { body: { reason } }));
    if (ok) onDone();
  };
  return (
    <Modal
      title={`Từ chối đơn ${r.code}?`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Thôi
          </Button>
          <Button variant="danger" disabled={action.busy || !reason.trim()} onClick={submit}>
            Từ chối & hoàn voucher
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        {r.username} sẽ được hoàn {fmtVoucher(r.totalX100)} voucher và quà được trả về kho.
      </p>
      <Field label="Lý do (khách sẽ thấy)">
        <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: hết hàng, không đúng người" autoFocus />
      </Field>
      <ErrorBox error={action.error} />
    </Modal>
  );
}
