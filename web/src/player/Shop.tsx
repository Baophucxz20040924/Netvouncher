import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api.ts';
import { fmtVnd, fmtVoucher, itemIcon } from '../lib/format.ts';
import { useAction, useApi, useAutoRefresh } from '../lib/hooks.ts';
import type { Redemption, ShopItem } from '../lib/types.ts';
import { usePlayer } from './PlayerApp.tsx';
import { ItemImage, PButton, PCard, PError, PLoading } from './pui.tsx';

interface ShopData {
  shopOpen: boolean;
  categories: string[];
  vndPerVoucher: number;
  items: ShopItem[];
}

export function PlayerShop() {
  const { me, refresh } = usePlayer();
  const shop = useApi<ShopData>('/shop/items');
  useAutoRefresh(() => void shop.reload(), 30_000);
  const [category, setCategory] = useState('');
  const [picked, setPicked] = useState<ShopItem | null>(null);
  const balance = me?.balanceX100 ?? 0;

  if (shop.loading && !shop.data) return <PLoading />;
  if (!shop.data) return <PError error={shop.error} />;
  const { items, categories, shopOpen, vndPerVoucher } = shop.data;
  const usedCategories = categories.filter((c) => items.some((i) => i.category === c));
  const shown = items.filter((i) => !category || i.category === category);

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Cửa hàng đổi quà</h1>
          <p className="text-slate-400">
            Bạn đang có <b className="num text-cyan-300">{fmtVoucher(balance)} voucher</b>
          </p>
        </div>
        {usedCategories.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {['', ...usedCategories].map((c) => (
              <button
                key={c || 'all'}
                type="button"
                onClick={() => setCategory(c)}
                className={`rounded-full px-4 py-1.5 text-sm ${category === c ? 'bg-cyan-400 font-semibold text-slate-950' : 'bg-white/10 text-slate-300 hover:bg-white/15'}`}
              >
                {c ? `${itemIcon(c)} ${c}` : 'Tất cả'}
              </button>
            ))}
          </div>
        )}
      </div>

      {!shopOpen && <div className="mb-4 rounded-xl bg-amber-400/15 px-4 py-3 text-amber-100">Cửa hàng đang tạm đóng, bạn vẫn xem được quà.</div>}
      {shown.length === 0 && <PCard className="text-center text-slate-400">Chưa có quà nào. Quay lại sau nhé!</PCard>}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
        {shown.map((item) => {
          const soldOut = item.stock !== null && item.stock <= 0;
          const missing = item.priceX100 - balance;
          return (
            <div key={item.id} className="flex flex-col rounded-2xl border border-white/10 bg-white/[0.04] p-3">
              <ItemImage path={item.imagePath} icon={itemIcon(item.category)} className="aspect-square" />
              <div className="mt-3 flex-1">
                <div className="font-semibold">{item.name}</div>
                {item.description && <div className="mt-0.5 line-clamp-2 text-xs text-slate-400">{item.description}</div>}
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="num text-lg font-bold text-cyan-300">{fmtVoucher(item.priceX100)}</span>
                <span className="text-xs text-slate-500">{item.stock === null ? '' : soldOut ? 'Hết hàng' : `Còn ${item.stock}`}</span>
              </div>
              <PButton className="mt-2 w-full" disabled={!shopOpen || soldOut || missing > 0} onClick={() => setPicked(item)}>
                {soldOut ? 'Hết hàng' : missing > 0 ? `Thiếu ${fmtVoucher(missing)}` : 'Đổi ngay'}
              </PButton>
              {missing > 0 && !soldOut && (
                <div className="mt-1 text-center text-xs text-slate-500">≈ nạp thêm {fmtVnd(Math.ceil((missing * vndPerVoucher) / 100))}</div>
              )}
            </div>
          );
        })}
      </div>

      {picked && (
        <RedeemDialog
          item={picked}
          balanceX100={balance}
          onClose={() => setPicked(null)}
          onDone={() => {
            void refresh();
            void shop.reload();
          }}
        />
      )}
    </div>
  );
}

function RedeemDialog({ item, balanceX100, onClose, onDone }: { item: ShopItem; balanceX100: number; onClose: () => void; onDone: () => void }) {
  const maxQty = Math.max(1, Math.min(10, item.stock ?? 10, Math.floor(balanceX100 / item.priceX100)));
  const [qty, setQty] = useState(1);
  const [result, setResult] = useState<Redemption | null>(null);
  const { busy, error, run } = useAction();

  const confirm = async () => {
    const r = await run(() => api<Redemption>('/redemptions', { body: { itemId: item.id, quantity: qty } }));
    if (r) {
      setResult(r);
      onDone();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onMouseDown={onClose}>
      <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-slate-900 p-6" onMouseDown={(e) => e.stopPropagation()}>
        {result ? (
          <div className="text-center">
            <div className="text-5xl">🎉</div>
            <h2 className="mt-2 text-xl font-bold">Đổi quà thành công!</h2>
            <p className="mt-1 text-slate-300">Đưa mã này cho nhân viên quầy để nhận quà:</p>
            <div className="num neon-text my-4 text-4xl font-black tracking-wider">{result.code}</div>
            <p className="text-sm text-slate-400">
              {result.quantity} × {result.itemName} · −{fmtVoucher(result.totalX100)} voucher
            </p>
            <div className="mt-5 flex gap-3">
              <Link to="/don-doi-qua" className="flex-1">
                <PButton variant="ghost" className="w-full">
                  Xem đơn
                </PButton>
              </Link>
              <PButton className="flex-1" onClick={onClose}>
                Xong
              </PButton>
            </div>
          </div>
        ) : (
          <>
            <h2 className="text-xl font-bold">Đổi {item.name}?</h2>
            <div className="mt-4 flex items-center justify-between">
              <span className="text-slate-300">Số lượng</span>
              <div className="flex items-center gap-3">
                <PButton variant="ghost" className="px-3" disabled={qty <= 1} onClick={() => setQty(qty - 1)}>
                  −
                </PButton>
                <span className="num w-6 text-center text-lg font-bold">{qty}</span>
                <PButton variant="ghost" className="px-3" disabled={qty >= maxQty} onClick={() => setQty(qty + 1)}>
                  +
                </PButton>
              </div>
            </div>
            <div className="mt-4 space-y-1 rounded-xl bg-white/5 p-3 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-400">Tổng</span>
                <b className="num text-cyan-300">{fmtVoucher(item.priceX100 * qty)} voucher</b>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Còn lại sau khi đổi</span>
                <span className="num">{fmtVoucher(balanceX100 - item.priceX100 * qty)} voucher</span>
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-400">Voucher được trừ ngay. Nếu đổi ý, bạn có thể hủy đơn khi nhân viên chưa giao quà.</p>
            <div className="mt-3">
              <PError error={error} />
            </div>
            <div className="mt-4 flex gap-3">
              <PButton variant="ghost" className="flex-1" onClick={onClose}>
                Thôi
              </PButton>
              <PButton className="flex-1" disabled={busy} onClick={confirm}>
                {busy ? 'Đang đổi…' : 'Xác nhận đổi'}
              </PButton>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
