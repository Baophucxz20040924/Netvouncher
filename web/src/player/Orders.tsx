import { api } from '../lib/api.ts';
import { fmtDateTime, fmtVoucher, itemIcon, REDEMPTION_LABEL } from '../lib/format.ts';
import { useAction, useApi, useAutoRefresh } from '../lib/hooks.ts';
import type { Paged, Redemption } from '../lib/types.ts';
import { usePlayer } from './PlayerApp.tsx';
import { ItemImage, PButton, PCard, PError, PLoading } from './pui.tsx';

const STATUS_STYLE: Record<string, string> = {
  PENDING: 'bg-amber-400/15 text-amber-200',
  FULFILLED: 'bg-emerald-400/15 text-emerald-200',
  CANCELLED: 'bg-slate-400/15 text-slate-300',
  REJECTED: 'bg-rose-400/15 text-rose-200',
};

export function PlayerOrders() {
  const { refresh } = usePlayer();
  const { data, error, loading, reload } = useApi<Paged<Redemption>>('/me/redemptions');
  useAutoRefresh(() => void reload(), 15_000);
  const action = useAction();

  const cancel = async (r: Redemption) => {
    if (!window.confirm(`Hủy đơn ${r.code}? Voucher sẽ được hoàn lại.`)) return;
    const ok = await action.run(() => api(`/redemptions/${r.id}/cancel`, { method: 'POST' }));
    if (ok) {
      await reload();
      await refresh();
    }
  };

  if (loading && !data) return <PLoading />;
  if (!data) return <PError error={error} />;

  return (
    <div>
      <h1 className="mb-2 text-3xl font-bold">Đơn đổi quà của tôi</h1>
      <p className="mb-5 text-slate-400">Đưa mã đơn cho nhân viên quầy để nhận quà.</p>
      <PError error={action.error} />
      {data.items.length === 0 ? (
        <PCard className="text-center text-slate-400">Bạn chưa đổi quà nào.</PCard>
      ) : (
        <div className="space-y-3">
          {data.items.map((r) => (
            <PCard key={r.id} className="flex flex-wrap items-center gap-4 p-4">
              <ItemImage path={r.imagePath} icon={itemIcon('')} className="h-16 w-16 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="num text-xl font-black tracking-wider text-cyan-300">{r.code}</div>
                <div className="font-medium">
                  {r.quantity} × {r.itemName}
                </div>
                <div className="text-xs text-slate-400">
                  {fmtDateTime(r.createdAt)} · −{fmtVoucher(r.totalX100)} voucher
                  {r.reason ? ` · Lý do: ${r.reason}` : ''}
                </div>
              </div>
              <span className={`rounded-full px-3 py-1 text-sm ${STATUS_STYLE[r.status]}`}>{REDEMPTION_LABEL[r.status]}</span>
              {r.status === 'PENDING' && (
                <PButton variant="danger" disabled={action.busy} onClick={() => cancel(r)}>
                  Hủy đơn
                </PButton>
              )}
            </PCard>
          ))}
        </div>
      )}
    </div>
  );
}
