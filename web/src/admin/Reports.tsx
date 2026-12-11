import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import { Badge, Card, ErrorBox, Field, Input, Loading, PageTitle, Table, td, tdNum } from '../components/ui.tsx';
import { fmtDate, fmtSignedVoucher, fmtVnd, fmtVoucher } from '../lib/format.ts';
import { useApi } from '../lib/hooks.ts';
import type { DailyRow } from '../lib/types.ts';

function isoToday(offset = 0): string {
  const d = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(d);
}

export function AdminReports() {
  const [from, setFrom] = useState(isoToday(-29));
  const [to, setTo] = useState(isoToday());
  const [hideEmpty, setHideEmpty] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const { data, error, loading } = useApi<{ days: DailyRow[] }>(`/admin/reports/daily?from=${from}&to=${to}`);
  const days = (data?.days ?? []).filter((d) => !hideEmpty || d.vouchersX100 || d.redemptions);
  const sum = (k: keyof DailyRow) => (data?.days ?? []).reduce((s, d) => s + Number(d[k]), 0);

  return (
    <div className="space-y-5">
      <PageTitle subtitle="Theo ngày giao dịch trong file FNet. Lô đã hoàn tác không được tính.">Thống kê theo ngày</PageTitle>
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Từ ngày">
            <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="Đến ngày">
            <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <label className="mb-2 flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={hideEmpty} onChange={(e) => setHideEmpty(e.target.checked)} /> Ẩn ngày không có dữ liệu
          </label>
          <a
            href={`/api/admin/reports/daily.csv?from=${from}&to=${to}`}
            className="mb-0.5 ml-auto rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-700 hover:bg-slate-50"
          >
            Tải CSV (mở bằng Excel)
          </a>
        </div>
      </Card>
      <ErrorBox error={error} />
      <Card>
        {loading && !data ? (
          <Loading />
        ) : (
          <Table head={['Ngày', 'Tiền nạp hợp lệ', 'Voucher cộng', 'Người được cộng', 'Tài khoản mới', 'Voucher đã đổi', 'Số đơn đổi']}>
            {days.map((d) => (
              <Fragment key={d.date}>
                <tr className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(open === d.date ? null : d.date)}>
                  <td className={`${td} font-medium text-indigo-700`}>
                    {open === d.date ? '▾' : '▸'} {fmtDate(d.date)}
                  </td>
                  <td className={tdNum}>{fmtVnd(d.topupVnd)}</td>
                  <td className={`${tdNum} font-semibold`}>{fmtVoucher(d.vouchersX100)}</td>
                  <td className={tdNum}>{d.playersCredited}</td>
                  <td className={tdNum}>{d.newPlayers}</td>
                  <td className={tdNum}>{fmtVoucher(d.redeemedX100)}</td>
                  <td className={tdNum}>{d.redemptions}</td>
                </tr>
                {open === d.date && (
                  <tr>
                    <td colSpan={7} className="bg-slate-50 px-6 py-3">
                      <DayDetail date={d.date} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            <tr className="border-t-2 border-slate-300 font-semibold">
              <td className={td}>Tổng</td>
              <td className={tdNum}>{fmtVnd(sum('topupVnd'))}</td>
              <td className={tdNum}>{fmtVoucher(sum('vouchersX100'))}</td>
              <td className={tdNum}>—</td>
              <td className={tdNum}>{sum('newPlayers')}</td>
              <td className={tdNum}>{fmtVoucher(sum('redeemedX100'))}</td>
              <td className={tdNum}>{sum('redemptions')}</td>
            </tr>
          </Table>
        )}
      </Card>
    </div>
  );
}

function DayDetail({ date }: { date: string }) {
  const { data, error, loading } = useApi<{
    players: Array<{ playerId: number; username: string; amountVnd: number; topupCount: number; deltaX100: number; isNew: number; batchId: number }>;
  }>(`/admin/reports/daily/${date}`);
  if (loading && !data) return <Loading />;
  if (!data) return <ErrorBox error={error} />;
  if (data.players.length === 0) return <p className="text-sm text-slate-500">Ngày này chưa có ai được cộng voucher.</p>;
  return (
    <Table head={['Người chơi', 'Số lần nạp', 'Tiền nạp', 'Voucher cộng', 'Lô']}>
      {data.players.map((p) => (
        <tr key={p.playerId}>
          <td className={td}>
            <Link to={`/admin/nguoi-choi/${p.playerId}`} className="text-indigo-700 hover:underline">
              {p.username}
            </Link>{' '}
            {!!p.isNew && <Badge color="blue">Mới</Badge>}
          </td>
          <td className={tdNum}>{p.topupCount}</td>
          <td className={tdNum}>{fmtVnd(p.amountVnd)}</td>
          <td className={tdNum}>{fmtSignedVoucher(p.deltaX100)}</td>
          <td className={tdNum}>
            <Link to={`/admin/imports/${p.batchId}`} className="text-indigo-700 hover:underline">
              #{p.batchId}
            </Link>
          </td>
        </tr>
      ))}
    </Table>
  );
}
