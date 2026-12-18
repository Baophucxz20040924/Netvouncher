import { Link } from 'react-router';
import { Card, ErrorBox, Loading, Notice, PageTitle, Stat, Table, td, tdNum } from '../components/ui.tsx';
import { fmtDate, fmtDateTime, fmtNumber, fmtVnd, fmtVoucher } from '../lib/format.ts';
import { useApi, useAutoRefresh } from '../lib/hooks.ts';
import type { DailyRow } from '../lib/types.ts';

interface Overview {
  today: DailyRow;
  yesterday: DailyRow;
  pendingRedemptions: number;
  lastBatch: { id: number; dateTo: string | null; committedAt: string; committedByName: string | null } | null;
  totalPlayers: number;
  outstandingX100: number;
  last30: DailyRow[];
  warnings: string[];
}

function DayStats({ title, d }: { title: string; d: DailyRow }) {
  return (
    <Card title={`${title} · ${fmtDate(d.date)}`}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label="Tiền nạp hợp lệ" value={fmtVnd(d.topupVnd)} />
        <Stat label="Voucher đã cộng" value={fmtVoucher(d.vouchersX100)} tone={d.vouchersX100 ? 'good' : 'default'} />
        <Stat label="Người được cộng" value={fmtNumber(d.playersCredited)} hint={d.newPlayers ? `${d.newPlayers} tài khoản mới` : undefined} />
        <Stat label="Voucher đã đổi" value={fmtVoucher(d.redeemedX100)} hint={`${d.redemptions} đơn`} />
      </div>
    </Card>
  );
}

export function AdminOverview() {
  const { data, error, loading, reload } = useApi<Overview>('/admin/reports/overview');
  useAutoRefresh(() => void reload(), 30_000);
  if (loading && !data) return <Loading />;
  if (!data) return <ErrorBox error={error} />;
  const active = data.last30.filter((d) => d.vouchersX100 || d.redemptions);

  return (
    <div className="space-y-5">
      <PageTitle
        subtitle={
          data.lastBatch
            ? `Lần import gần nhất: ngày ${fmtDate(data.lastBatch.dateTo)} — lúc ${fmtDateTime(data.lastBatch.committedAt)} bởi ${data.lastBatch.committedByName ?? '?'}`
            : 'Chưa có lần import nào'
        }
        actions={
          <Link to="/admin/import" className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
            Import file cuối ngày
          </Link>
        }
      >
        Tổng quan
      </PageTitle>

      {data.warnings.map((w) => (
        <Notice key={w} tone="warn">
          {w}
        </Notice>
      ))}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Link to="/admin/don-doi-qua">
          <Stat label="Đơn đổi quà đang chờ" value={data.pendingRedemptions} tone={data.pendingRedemptions ? 'warn' : 'default'} hint="Bấm để xử lý" />
        </Link>
        <Stat label="Tổng người chơi" value={fmtNumber(data.totalPlayers)} />
        <Stat label="Voucher khách đang giữ" value={fmtVoucher(data.outstandingX100)} hint="Tổng số dư của mọi người chơi" />
        <Stat label="Voucher cộng 30 ngày" value={fmtVoucher(data.last30.reduce((s, d) => s + d.vouchersX100, 0))} />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <DayStats title="Hôm qua" d={data.yesterday} />
        <DayStats title="Hôm nay" d={data.today} />
      </div>

      <Card title="30 ngày gần nhất" actions={<Link to="/admin/thong-ke" className="text-sm text-indigo-700">Xem chi tiết →</Link>}>
        {active.length === 0 ? (
          <p className="text-sm text-slate-500">Chưa có dữ liệu.</p>
        ) : (
          <Table head={['Ngày', 'Tiền nạp hợp lệ', 'Voucher cộng', 'Người được cộng', 'Tài khoản mới', 'Voucher đổi']}>
            {active.map((d) => (
              <tr key={d.date}>
                <td className={td}>{fmtDate(d.date)}</td>
                <td className={tdNum}>{fmtVnd(d.topupVnd)}</td>
                <td className={tdNum}>{fmtVoucher(d.vouchersX100)}</td>
                <td className={tdNum}>{d.playersCredited}</td>
                <td className={tdNum}>{d.newPlayers}</td>
                <td className={tdNum}>{fmtVoucher(d.redeemedX100)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
