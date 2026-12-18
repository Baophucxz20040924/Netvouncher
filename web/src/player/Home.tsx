import { Link } from 'react-router';
import { fmtDate, fmtVnd, fmtVoucher, itemIcon } from '../lib/format.ts';
import { useApi, useAutoRefresh } from '../lib/hooks.ts';
import type { PlayerSummary } from '../lib/types.ts';
import { ItemImage, PCard, PError, PLoading, ProgressBar } from './pui.tsx';

export function PlayerHome() {
  const { data: s, error, loading, reload } = useApi<PlayerSummary>('/me/summary');
  useAutoRefresh(() => void reload(), 15_000);
  if (loading && !s) return <PLoading />;
  if (!s) return <PError error={error} />;
  const goal = s.next[0];

  return (
    <div className="space-y-6">
      {s.announcement && (
        <div className="rounded-2xl border border-fuchsia-400/30 bg-fuchsia-500/10 px-5 py-3 text-fuchsia-100">📣 {s.announcement}</div>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <PCard glow className="lg:col-span-3">
          <div className="text-slate-400">Xin chào, {s.displayName}</div>
          <div className="mt-2 flex items-end gap-3">
            <span className="num neon-text text-7xl font-black leading-none">{fmtVoucher(s.balanceX100)}</span>
            <span className="pb-2 text-xl font-semibold text-slate-300">voucher</span>
          </div>
          {s.lastCredit && (
            <div className="mt-4 inline-block rounded-xl bg-cyan-400/10 px-4 py-2 text-cyan-100">
              Ngày {fmtDate(s.lastCredit.businessDate)} bạn nạp {fmtVnd(s.lastCredit.amountVnd)} → nhận{' '}
              <b className="text-cyan-300">+{fmtVoucher(s.lastCredit.deltaX100)} voucher</b> 🎉
            </div>
          )}
          {goal && (
            <div className="mt-6">
              <div className="mb-2 flex justify-between text-sm">
                <span className="text-slate-300">
                  Mục tiêu: <b className="text-white">{goal.name}</b> ({fmtVoucher(goal.priceX100)} voucher)
                </span>
                <span className="num text-slate-400">
                  {fmtVoucher(s.balanceX100)}/{fmtVoucher(goal.priceX100)}
                </span>
              </div>
              <ProgressBar value={s.balanceX100 / goal.priceX100} />
              <p className="mt-2 text-sm text-slate-300">
                Còn thiếu <b className="text-fuchsia-300">{fmtVoucher(goal.missingX100)} voucher</b> — nạp thêm{' '}
                <b className="text-fuchsia-300">{fmtVnd(goal.missingVnd)}</b> nữa là đổi được!
              </p>
            </div>
          )}
          <div className="mt-6 flex flex-wrap gap-4 text-sm text-slate-400">
            <span>
              Tổng đã nạp: <b className="num text-slate-200">{fmtVnd(s.lifetimeTopupVnd)}</b>
            </span>
            <span>
              Tổng voucher đã nhận: <b className="num text-slate-200">{fmtVoucher(s.lifetimeVouchersX100)}</b>
            </span>
          </div>
        </PCard>

        <PCard className="lg:col-span-2">
          <h2 className="mb-3 font-semibold">Cách tích voucher</h2>
          <ul className="space-y-2 text-sm text-slate-300">
            <li>💰 Mỗi {fmtVnd(s.vndPerVoucher)} nạp vào tài khoản FNet = 1 voucher (nạp lẻ vẫn được tính lẻ).</li>
            <li>
              🕙{' '}
              {s.liveCredit ? 'Voucher được cộng ngay sau khi bạn nạp tiền (trong khoảng 1 phút).' : 'Voucher được cộng vào cuối mỗi ngày.'}
            </li>
            <li>🎁 Đổi quà trên web, đưa mã đơn cho nhân viên quầy để nhận.</li>
          </ul>
          {s.pendingRedemptions > 0 && (
            <Link to="/don-doi-qua" className="mt-4 block rounded-xl bg-amber-400/15 px-4 py-3 text-sm text-amber-100 hover:bg-amber-400/25">
              Bạn có <b>{s.pendingRedemptions}</b> đơn quà đang chờ nhận tại quầy →
            </Link>
          )}
        </PCard>
      </div>

      {s.affordable.length > 0 && (
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Đổi được ngay 🔥</h2>
            <Link to="/cua-hang" className="text-sm text-cyan-300 hover:underline">
              Xem cửa hàng →
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {s.affordable.map((i) => (
              <Link key={i.id} to="/cua-hang" className="rounded-2xl border border-white/10 bg-white/[0.04] p-3 transition hover:border-cyan-400/50">
                <ItemImage path={i.imagePath} icon={itemIcon(i.category)} className="aspect-square" />
                <div className="mt-2 truncate font-medium">{i.name}</div>
                <div className="num text-sm text-cyan-300">{fmtVoucher(i.priceX100)} voucher</div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {s.next.length > 1 && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Sắp đổi được</h2>
          <div className="grid gap-3 md:grid-cols-3">
            {s.next.map((i) => (
              <PCard key={i.id} className="flex items-center gap-4 p-4">
                <ItemImage path={i.imagePath} icon={itemIcon(i.category)} className="h-16 w-16 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{i.name}</div>
                  <ProgressBar value={s.balanceX100 / i.priceX100} />
                  <div className="mt-1 text-xs text-slate-400">Nạp thêm {fmtVnd(i.missingVnd)}</div>
                </div>
              </PCard>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
