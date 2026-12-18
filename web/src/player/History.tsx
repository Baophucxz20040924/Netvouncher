import { useState } from 'react';
import { fmtDate, fmtDateTime, fmtSignedVoucher, fmtVnd, fmtVoucher, ledgerLabel } from '../lib/format.ts';
import { useApi, useAutoRefresh } from '../lib/hooks.ts';
import type { LedgerItem, Paged } from '../lib/types.ts';
import { PButton, PCard, PError, PLoading } from './pui.tsx';

export function PlayerHistory() {
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useApi<Paged<LedgerItem> & { pageSize: number }>(`/me/ledger?page=${page}`);
  useAutoRefresh(() => void reload(), 30_000);
  if (loading && !data) return <PLoading />;
  if (!data) return <PError error={error} />;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <div>
      <h1 className="mb-5 text-3xl font-bold">Lịch sử voucher</h1>
      {data.items.length === 0 ? (
        <PCard className="text-center text-slate-400">Chưa có giao dịch nào. Nạp tiền để bắt đầu tích voucher nhé!</PCard>
      ) : (
        <div className="space-y-2">
          {data.items.map((l) => (
            <PCard key={l.id} className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0">
                <div className="font-medium">
                  {ledgerLabel(l.type, l.deltaX100)}
                  {l.type === 'IMPORT_EARN' && l.amountVnd !== null && (
                    <span className="font-normal text-slate-400">
                      {' '}
                      · {fmtVnd(l.amountVnd)}
                      {l.topupCount && l.topupCount > 1 ? ` (${l.topupCount} lần)` : ''}
                    </span>
                  )}
                </div>
                <div className="truncate text-xs text-slate-400">
                  {l.businessDate ? `Ngày ${fmtDate(l.businessDate)}` : fmtDateTime(l.createdAt)}
                  {l.note ? ` · ${l.note}` : ''}
                </div>
              </div>
              <div className="text-right">
                <div className={`num text-lg font-bold ${l.deltaX100 >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{fmtSignedVoucher(l.deltaX100)}</div>
                <div className="num text-xs text-slate-500">Còn {fmtVoucher(l.balanceAfterX100)}</div>
              </div>
            </PCard>
          ))}
        </div>
      )}
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3">
          <PButton variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            ‹ Trước
          </PButton>
          <span className="num text-sm text-slate-400">
            {page}/{pages}
          </span>
          <PButton variant="ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Sau ›
          </PButton>
        </div>
      )}
    </div>
  );
}
