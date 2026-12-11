import { useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  Badge,
  Button,
  Card,
  ErrorBox,
  Field,
  Loading,
  Modal,
  Notice,
  PageTitle,
  Pagination,
  Stat,
  Table,
  td,
  tdNum,
  Textarea,
} from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { BATCH_LABEL, fmtDate, fmtDateTime, fmtNumber, fmtSignedVoucher, fmtVnd, fmtVoucher } from '../lib/format.ts';
import { useAction, useApi } from '../lib/hooks.ts';
import type { BatchView, ImportSummary, Paged } from '../lib/types.ts';
import { FnetPanel, useFnetStatus } from './Fnet.tsx';

const STATUS_COLOR: Record<string, 'amber' | 'green' | 'gray' | 'red'> = {
  PREVIEW: 'amber',
  COMMITTED: 'green',
  DISCARDED: 'gray',
  ROLLED_BACK: 'red',
};

/* ---------------- Bước 1: tải file ---------------- */

export function AdminImport() {
  const fnet = useFnetStatus();
  if (fnet.loading && !fnet.data) return <Loading />;
  if (fnet.data?.enabled) return <FnetPanel status={fnet.data} reload={fnet.reload} />;
  return <ExcelImport />;
}

function ExcelImport() {
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { busy, error, run } = useAction();

  const upload = async (file: File | undefined) => {
    if (!file) return;
    const form = new FormData();
    form.append('file', file, file.name);
    const s = await run(() => api<ImportSummary>('/admin/imports', { form }));
    if (s) setSummary(s);
    if (inputRef.current) inputRef.current.value = '';
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void upload(e.dataTransfer.files[0]);
  };

  if (summary) {
    return <ImportSummaryView summary={summary} onChange={setSummary} onReset={() => setSummary(null)} />;
  }

  return (
    <div className="space-y-5">
      <PageTitle subtitle="Bước 1/3 — Chọn file “Thống kê doanh thu” vừa xuất từ FNet. Chưa có gì thay đổi cho đến khi bạn bấm xác nhận ở bước 3.">
        Import cuối ngày
      </PageTitle>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-16 text-center transition ${dragging ? 'border-indigo-500 bg-indigo-50' : 'border-slate-300 bg-white hover:border-indigo-400'}`}
      >
        <div className="text-5xl">📄</div>
        <div className="mt-3 text-lg font-semibold text-slate-800">{busy ? 'Đang đọc file…' : 'Kéo thả file Excel vào đây hoặc bấm để chọn'}</div>
        <div className="mt-1 text-sm text-slate-500">Nhận file .xlsx hoặc .xls, tối đa 10 MB</div>
        <input ref={inputRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
      </div>
      <ErrorBox error={error} />
      <Notice>
        Hệ thống chỉ tính dòng <b>“Tiền nạp hội viên”</b> (tiền khách thực trả). Tiền giờ khách vãng lai và tiền tặng / khuyến mãi không được tính. Tải trùng file
        hoặc file chồng ngày cũng không bị cộng trùng.
      </Notice>
    </div>
  );
}

/* ---------------- Bước 2 & 3: xem trước, xác nhận / hoàn tác ---------------- */

export function ImportSummaryView({
  summary: s,
  onChange,
  onReset,
}: {
  summary: ImportSummary;
  onChange: (s: ImportSummary) => void;
  onReset?: () => void;
}) {
  const navigate = useNavigate();
  const action = useAction();
  const [showRollback, setShowRollback] = useState(false);
  const b = s.batch;
  const isPreview = b.status === 'PREVIEW';

  const commit = async () => {
    const r = await action.run(() => api<ImportSummary>(`/admin/imports/${b.id}/commit`, { method: 'POST' }));
    if (r) onChange(r);
  };
  const discard = async () => {
    const ok = await action.run(() => api(`/admin/imports/${b.id}/discard`, { method: 'POST' }));
    if (ok) (onReset ? onReset() : navigate('/admin/imports'));
  };

  return (
    <div className="space-y-5">
      <PageTitle
        subtitle={
          <>
            {b.fileName} · Ngày trong file: {s.dates.map(fmtDate).join(', ') || '—'} · Tải lên {fmtDateTime(b.uploadedAt)}
            {b.uploadedByName ? ` bởi ${b.uploadedByName}` : ''}
          </>
        }
        actions={<Badge color={STATUS_COLOR[b.status]}>{BATCH_LABEL[b.status]}</Badge>}
      >
        {isPreview ? 'Bước 2/3 — Kiểm tra trước khi cộng' : `Lô import #${b.id}`}
      </PageTitle>

      {s.warnings.map((w) => (
        <Notice key={w} tone="warn">
          {w}
        </Notice>
      ))}
      {b.status === 'COMMITTED' && (
        <Notice tone="good">
          Đã cộng voucher lúc {fmtDateTime(b.committedAt)} bởi {b.committedByName ?? '?'}.
        </Notice>
      )}
      {b.status === 'ROLLED_BACK' && (
        <Notice tone="warn">
          Đã hoàn tác lúc {fmtDateTime(b.rolledBackAt)} bởi {b.rolledBackByName ?? '?'} — lý do: {b.rollbackReason}
        </Notice>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Dòng được tính" value={`${s.totals.counted}/${s.totals.rows}`} hint={`${s.totals.skipped} dòng bỏ qua`} />
        <Stat label="Tiền nạp hợp lệ" value={fmtVnd(s.totals.vnd)} />
        <Stat label={isPreview ? 'Voucher sẽ cộng' : 'Voucher đã cộng'} value={fmtVoucher(s.totals.vouchersX100)} tone="good" />
        <Stat label="Người được cộng" value={fmtNumber(s.totals.playersCredited)} />
        <Stat label="Tài khoản mới" value={fmtNumber(s.totals.playersCreated)} hint="Mật khẩu mặc định, bắt đổi khi đăng nhập" />
      </div>

      {isPreview && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-600">
              Đối chiếu <b>tiền nạp hợp lệ {fmtVnd(s.totals.vnd)}</b> với tổng “Tiền nạp hội viên” trên FNet. Đúng thì bấm xác nhận.
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" disabled={action.busy} onClick={discard}>
                Hủy, chọn file khác
              </Button>
              <Button variant="success" size="lg" disabled={action.busy || s.totals.counted === 0} onClick={commit}>
                {action.busy ? 'Đang cộng…' : `Bước 3/3 — Xác nhận cộng ${fmtVoucher(s.totals.vouchersX100)} voucher`}
              </Button>
            </div>
          </div>
          <div className="mt-3">
            <ErrorBox error={action.error} />
          </div>
        </Card>
      )}
      {!isPreview && (
        <div className="flex gap-2">
          {onReset && <Button onClick={onReset}>Import file khác</Button>}
          <Link to="/admin/imports" className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-700 hover:bg-slate-50">
            Lịch sử import
          </Link>
          {b.status === 'COMMITTED' && (
            <Button variant="danger" onClick={() => setShowRollback(true)}>
              Hoàn tác lô này
            </Button>
          )}
        </div>
      )}

      <Card title={`Người chơi được cộng (${s.players.length})`}>
        <Table head={['Người dùng', 'Số lần nạp', 'Tiền nạp ròng', 'Số dư cũ', 'Voucher cộng', 'Số dư mới']}>
          {s.players.map((p) => (
            <tr key={p.username}>
              <td className={td}>
                {p.playerId ? (
                  <Link to={`/admin/nguoi-choi/${p.playerId}`} className="font-medium text-indigo-700 hover:underline">
                    {p.displayName}
                  </Link>
                ) : (
                  <span className="font-medium">{p.displayName}</span>
                )}{' '}
                {p.isNew && <Badge color="blue">Mới</Badge>}
              </td>
              <td className={tdNum}>
                {p.topupCount}
                {p.reversalCount > 0 && (
                  <div className="text-xs text-amber-700" title="Số dòng trừ lại tiền nạp (số tiền âm) trong file">
                    trừ lại {p.reversalCount}
                  </div>
                )}
              </td>
              <td className={tdNum}>{fmtVnd(p.amountVnd)}</td>
              <td className={tdNum}>{fmtVoucher(p.balanceBeforeX100)}</td>
              <td className={`${tdNum} font-semibold ${p.deltaX100 < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                {fmtSignedVoucher(p.deltaX100)}
              </td>
              <td className={tdNum}>{fmtVoucher(p.balanceAfterX100)}</td>
            </tr>
          ))}
        </Table>
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card title="Nguồn thu trong file">
          <Table head={['Nguồn thu', 'Số dòng', 'Tổng tiền', 'Được tính']}>
            {s.sources.map((x) => (
              <tr key={x.source}>
                <td className={td}>{x.source || <i className="text-slate-400">(trống)</i>}</td>
                <td className={tdNum}>{x.rows}</td>
                <td className={tdNum}>{fmtVnd(x.vnd)}</td>
                <td className={tdNum}>{x.counted ? <Badge color="green">{x.counted} dòng</Badge> : <Badge>Không</Badge>}</td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Phân loại dòng">
          <Table head={['Kết quả', 'Số dòng', 'Tổng tiền']}>
            {s.byResult.map((x) => (
              <tr key={x.result}>
                <td className={td}>{x.label}</td>
                <td className={tdNum}>{x.rows}</td>
                <td className={tdNum}>{fmtVnd(x.vnd)}</td>
              </tr>
            ))}
          </Table>
          <div className="mt-3 text-xs text-slate-500">Phương thức: {s.methods.map((m) => `${m.method || '(trống)'} (${m.rows})`).join(', ')}</div>
        </Card>
      </div>

      {s.skippedRows.length > 0 && (
        <Card title={`Dòng bị bỏ qua (${s.skippedRows.length})`}>
          <Table head={['Dòng', 'Người dùng', 'Ngày giờ', 'Nguồn thu', 'Số tiền', 'Lý do']}>
            {s.skippedRows.map((r) => (
              <tr key={r.rowNumber}>
                <td className={tdNum}>{r.rowNumber}</td>
                <td className={td}>{r.username}</td>
                <td className={td}>
                  {fmtDate(r.date)} {r.time}
                </td>
                <td className={td}>{r.source}</td>
                <td className={tdNum}>{r.amountVnd === null ? '—' : fmtVnd(r.amountVnd)}</td>
                <td className={td}>
                  <Badge color={r.result === 'SKIPPED_INVALID' ? 'red' : r.result === 'SKIPPED_BONUS' ? 'violet' : 'gray'}>{r.resultLabel}</Badge>
                  <div className="mt-0.5 text-xs text-slate-500">{r.reason}</div>
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {showRollback && <RollbackDialog batch={b} onClose={() => setShowRollback(false)} onDone={onChange} />}
    </div>
  );
}

function RollbackDialog({ batch, onClose, onDone }: { batch: BatchView; onClose: () => void; onDone: (s: ImportSummary) => void }) {
  const impact = useApi<{ players: Array<{ username: string; deltaX100: number; balanceAfterX100: number }>; negative: Array<{ username: string; balanceAfterX100: number }> }>(
    `/admin/imports/${batch.id}/rollback-preview`,
  );
  const [reason, setReason] = useState('');
  const action = useAction();

  const confirm = async () => {
    const r = await action.run(() => api<ImportSummary>(`/admin/imports/${batch.id}/rollback`, { body: { reason } }));
    if (r) {
      onDone(r);
      onClose();
    }
  };

  return (
    <Modal
      title={`Hoàn tác lô #${batch.id}?`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Thôi
          </Button>
          <Button variant="danger" disabled={action.busy || !reason.trim()} onClick={confirm}>
            Hoàn tác
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        Sẽ trừ lại {fmtVoucher(batch.totalVouchersX100)} voucher của {batch.playersCredited} người chơi. Dữ liệu không bị xóa mà được ghi bút toán ngược; sau đó bạn có thể
        import lại file đúng.
      </p>
      {impact.data && impact.data.negative.length > 0 && (
        <Notice tone="warn">
          {impact.data.negative.length} người đã tiêu voucher nên sẽ bị âm số dư:{' '}
          {impact.data.negative.map((n) => `${n.username} (${fmtVoucher(n.balanceAfterX100)})`).join(', ')}. Họ không đổi quà được cho tới khi số dư dương lại.
        </Notice>
      )}
      <Field label="Lý do hoàn tác (bắt buộc)">
        <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: chọn nhầm file ngày khác" />
      </Field>
      <ErrorBox error={action.error ?? impact.error} />
    </Modal>
  );
}

/* ---------------- Lịch sử import ---------------- */

export function AdminImports() {
  const [page, setPage] = useState(1);
  const { data, error, loading } = useApi<Paged<BatchView> & { pageSize: number }>(`/admin/imports?page=${page}`);

  return (
    <div>
      <PageTitle
        actions={
          <Link to="/admin/import" className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
            Import file mới
          </Link>
        }
      >
        Lịch sử import
      </PageTitle>
      <Card>
        <ErrorBox error={error} />
        {loading && !data ? (
          <Loading />
        ) : (
          <>
            <Table head={['#', 'Ngày dữ liệu', 'File', 'Trạng thái', 'Dòng tính/tổng', 'Tiền nạp', 'Voucher', 'Người / mới', 'Người làm']}>
              {data?.items.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50">
                  <td className={tdNum}>
                    <Link to={`/admin/imports/${b.id}`} className="text-indigo-700 hover:underline">
                      #{b.id}
                    </Link>
                  </td>
                  <td className={td}>{b.dateFrom === b.dateTo ? fmtDate(b.dateFrom) : `${fmtDate(b.dateFrom)} – ${fmtDate(b.dateTo)}`}</td>
                  <td className={`${td} max-w-56 truncate`} title={b.fileName}>
                    <Link to={`/admin/imports/${b.id}`} className="hover:underline">
                      {b.fileName}
                    </Link>
                  </td>
                  <td className={td}>
                    <Badge color={STATUS_COLOR[b.status]}>{BATCH_LABEL[b.status]}</Badge>
                  </td>
                  <td className={tdNum}>{b.status === 'PREVIEW' ? '—' : `${b.rowsCounted}/${b.rowsTotal}`}</td>
                  <td className={tdNum}>{b.status === 'PREVIEW' ? '—' : fmtVnd(b.totalVnd)}</td>
                  <td className={tdNum}>{b.status === 'PREVIEW' ? '—' : fmtVoucher(b.totalVouchersX100)}</td>
                  <td className={tdNum}>{b.status === 'PREVIEW' ? '—' : `${b.playersCredited} / ${b.playersCreated}`}</td>
                  <td className={td}>
                    {b.committedByName ?? b.uploadedByName}
                    <div className="text-xs text-slate-500">{fmtDateTime(b.committedAt ?? b.uploadedAt)}</div>
                  </td>
                </tr>
              ))}
            </Table>
            {data && data.items.length === 0 && <p className="py-6 text-center text-sm text-slate-500">Chưa có lần import nào.</p>}
            {data && <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
          </>
        )}
      </Card>
    </div>
  );
}

export function AdminImportDetail() {
  const { id } = useParams();
  const { data, error, loading } = useApi<ImportSummary>(`/admin/imports/${id}`);
  const [override, setOverride] = useState<ImportSummary | null>(null);
  if (loading && !data) return <Loading />;
  if (!data) return <ErrorBox error={error} />;
  return <ImportSummaryView summary={override ?? data} onChange={setOverride} />;
}
