import { useRef, useState, type DragEvent } from 'react';
import { Link } from 'react-router';
import { Badge, Button, Card, ErrorBox, Notice, PageTitle, Stat, Table, td, tdNum } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { fmtDate, fmtDateTime, fmtVnd, fmtVoucher } from '../lib/format.ts';
import { useAction, useApi, useAutoRefresh } from '../lib/hooks.ts';
import type { FnetNamesResult, FnetStatus, FnetUnconfirmed } from '../lib/types.ts';

/** Trang "Import" khi đang đọc trực tiếp FNet: voucher cộng tự động, file Excel chỉ để nhận tên hội viên. */
export function FnetPanel({ status, reload }: { status: FnetStatus; reload: () => Promise<void> }) {
  const [result, setResult] = useState<FnetNamesResult | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const upload = useAction();
  const poll = useAction();

  const sendFile = async (file: File | undefined) => {
    if (!file) return;
    const form = new FormData();
    form.append('file', file, file.name);
    const r = await upload.run(() => api<FnetNamesResult>('/admin/fnet/names', { form }));
    if (r) {
      setResult(r);
      await reload();
    }
    if (inputRef.current) inputRef.current.value = '';
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void sendFile(e.dataTransfer.files[0]);
  };

  const pollNow = async () => {
    await poll.run(() => api('/admin/fnet/poll', { method: 'POST' }));
    await reload();
  };

  const unconfirmed = status.unconfirmed ?? [];
  const neededDates = [...new Set(unconfirmed.flatMap((u) => u.topupDates))].sort();

  return (
    <div className="space-y-5">
      <PageTitle
        subtitle="Voucher được cộng tự động ngay khi khách nạp tiền trên FNet. File “Thống kê doanh thu” giờ chỉ dùng để nhận tên cho hội viên mới — không cộng thêm voucher."
        actions={
          <Button variant="secondary" onClick={() => void pollNow()} disabled={poll.busy}>
            {poll.busy ? 'Đang đọc…' : 'Đọc FNet ngay'}
          </Button>
        }
      >
        Kết nối FNet
      </PageTitle>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Trạng thái"
          value={status.lastError ? 'Mất kết nối' : 'Đang hoạt động'}
          tone={status.lastError ? 'warn' : 'good'}
          hint={status.lastOkAt ? `Đọc thành công lúc ${fmtDateTime(status.lastOkAt)}` : 'Chưa đọc lần nào'}
        />
        <Stat label="Lần nạp hôm nay" value={status.todayTopups ?? 0} hint={fmtVnd(status.todayVnd ?? 0)} />
        <Stat
          label="Hội viên chưa xác nhận tên"
          value={unconfirmed.length}
          tone={unconfirmed.length ? 'warn' : 'default'}
          hint={unconfirmed.length ? 'Voucher của họ vẫn được cộng bình thường' : 'Tất cả đã có tên'}
        />
      </div>
      {status.lastError && (
        <Notice tone="warn">
          Không đọc được CSDL FNet{status.lastErrorAt ? ` (lúc ${fmtDateTime(status.lastErrorAt)})` : ''}: {status.lastError}. Hệ thống tự thử lại; giao
          dịch trong lúc mất kết nối sẽ được cộng khi kết nối lại, không bị mất.
        </Notice>
      )}
      <ErrorBox error={poll.error} />

      <Card title="Hội viên chưa xác nhận tên">
        {unconfirmed.length === 0 ? (
          <p className="px-4 py-3 text-sm text-slate-500">Không có. Mọi hội viên đã nạp tiền đều có tên đăng nhập.</p>
        ) : (
          <>
            <div className="px-4 pt-3">
              <Notice>
                FNet mã hóa tên đăng nhập nên hệ thống chưa biết tên của các hội viên dưới đây. Họ vẫn được cộng voucher và tự đăng nhập được trên máy
                đang chơi. Để họ đăng nhập được bằng tên: vào FNet → <b>Thống kê doanh thu</b>, xuất file của{' '}
                <b>{neededDates.length === 1 ? `ngày ${fmtDate(neededDates[0])}` : `các ngày ${neededDates.map(fmtDate).join(', ')}`}</b> rồi kéo vào ô
                bên dưới (một file nhiều ngày cũng được).
              </Notice>
            </div>
            <UnconfirmedTable rows={unconfirmed} />
          </>
        )}
      </Card>

      <Card title="Nhận tên từ file Thống kê doanh thu">
        <div className="space-y-3 p-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            onClick={() => inputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition ${dragging ? 'border-indigo-500 bg-indigo-50' : 'border-slate-300 bg-white hover:border-indigo-400'}`}
          >
            <div className="text-4xl">🏷️</div>
            <div className="mt-2 font-semibold text-slate-800">{upload.busy ? 'Đang đối chiếu với FNet…' : 'Kéo thả file Excel vào đây hoặc bấm để chọn'}</div>
            <div className="mt-1 text-sm text-slate-500">Chỉ ghép tên với tài khoản, không cộng hay trừ voucher. Tải lại file cũ cũng không sao.</div>
            <input ref={inputRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={(e) => void sendFile(e.target.files?.[0])} />
          </div>
          <ErrorBox error={upload.error} />
          {result && <NamesResult r={result} />}
        </div>
      </Card>
    </div>
  );
}

function UnconfirmedTable({ rows }: { rows: FnetUnconfirmed[] }) {
  return (
    <Table head={['Tài khoản tạm', 'UserId FNet', 'Số dư', 'Ngày có nạp tiền (cần file)', 'Máy gần nhất']}>
      {rows.map((u) => (
        <tr key={u.id}>
          <td className={td}>
            <Link to={`/admin/nguoi-choi/${u.id}`} className="font-medium text-indigo-700 hover:underline">
              {u.username}
            </Link>{' '}
            <Badge color="amber">Chưa xác nhận</Badge>
          </td>
          <td className={td}>{u.fnetUserIds.join(', ')}</td>
          <td className={tdNum}>{fmtVoucher(u.balanceX100)}</td>
          <td className={td}>{u.topupDates.length ? u.topupDates.map(fmtDate).join(', ') : <i className="text-slate-400">chưa nạp</i>}</td>
          <td className={td}>{u.lastMachine ?? '—'}</td>
        </tr>
      ))}
    </Table>
  );
}

function NamesResult({ r }: { r: FnetNamesResult }) {
  return (
    <div className="space-y-2 text-sm">
      <Notice tone="good">
        {r.fileName} ({fmtDate(r.dateFrom)}
        {r.dateTo !== r.dateFrom ? ` – ${fmtDate(r.dateTo)}` : ''}): đối chiếu {r.rowsUsed} dòng tiền nạp, nhận ra {r.usersMatched} hội viên. Điền tên mới:{' '}
        <b>{r.named}</b> · tạo tài khoản: <b>{r.created}</b> · nối vào tài khoản cùng tên: <b>{r.linked + r.merged}</b> · đã đúng từ trước:{' '}
        <b>{r.unchanged}</b>.
      </Notice>
      {r.mismatched.length > 0 && (
        <Notice tone="warn">
          {r.mismatched.length} UserId đã có tên khác với tên trong file nên KHÔNG đổi:{' '}
          {r.mismatched
            .slice(0, 10)
            .map((m) => `${m.fnetUserId} (đang là ${m.current}, file ghi ${m.fromFile})`)
            .join('; ')}
          .
        </Notice>
      )}
      {r.conflicts.length > 0 && (
        <Notice tone="warn">
          {r.conflicts.length} UserId khớp với nhiều tên trong file nên bỏ qua: {r.conflicts.map((c) => `${c.fnetUserId} (${c.usernames.join(', ')})`).join('; ')}.
        </Notice>
      )}
      {r.unmatchedCount > 0 && (
        <Notice tone="warn">
          {r.unmatchedCount} dòng trong file không tìm thấy giao dịch tương ứng trên FNet (ví dụ:{' '}
          {r.unmatchedRows
            .slice(0, 5)
            .map((u) => `${u.username} ${u.date ? fmtDate(u.date) : ''} ${u.time ?? ''} ${fmtVnd(u.amountVnd ?? 0)}`)
            .join('; ')}
          ). Thường do file của ngày khác hoặc giao dịch đã bị xóa trên FNet.
        </Notice>
      )}
    </div>
  );
}

/** Dùng trong trang Import: có FNet thì hiện bảng điều khiển FNet thay cho import cộng voucher. */
export function useFnetStatus() {
  const s = useApi<FnetStatus>('/admin/fnet/status');
  useAutoRefresh(() => void s.reload(), 15_000);
  return s;
}
