import { useState } from 'react';
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Modal, PageTitle, Select, Table, td, tdNum, Textarea } from '../components/ui.tsx';
import { api, ApiError } from '../lib/api.ts';
import { fmtVnd, fmtVoucher, itemIcon, parseVoucherInput } from '../lib/format.ts';
import { useAction, useApi } from '../lib/hooks.ts';
import type { AdminShopItem, Settings } from '../lib/types.ts';

export function AdminShop() {
  const items = useApi<AdminShopItem[]>('/admin/shop/items');
  const settings = useApi<Settings>('/admin/settings');
  const [editing, setEditing] = useState<AdminShopItem | 'new' | null>(null);

  return (
    <div>
      <PageTitle
        subtitle="Quà khách đổi bằng voucher. Gợi ý: với tỉ lệ hoàn 10%, cứ 1.000đ giá bán ≈ 1 voucher. Nên có món rẻ (~5 voucher) để khách sớm đổi được."
        actions={<Button onClick={() => setEditing('new')}>Thêm vật phẩm</Button>}
      >
        Gian hàng đổi quà
      </PageTitle>
      <Card>
        <ErrorBox error={items.error} />
        {items.loading && !items.data ? (
          <Loading />
        ) : (
          <Table head={['', 'Tên', 'Danh mục', 'Giá', 'Tồn kho', 'Đã đổi', 'Hiển thị', '']}>
            {items.data?.map((i) => (
              <tr key={i.id} className={i.isActive ? '' : 'opacity-60'}>
                <td className={td}>
                  <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded bg-slate-100 text-2xl">
                    {i.imagePath ? <img src={i.imagePath} alt="" className="h-full w-full object-cover" /> : itemIcon(i.category)}
                  </div>
                </td>
                <td className={td}>
                  <div className="font-medium">{i.name}</div>
                  <div className="max-w-xs truncate text-xs text-slate-500">{i.description}</div>
                </td>
                <td className={td}>
                  {i.category}
                  {i.creditVnd > 0 && <div className="text-xs text-emerald-700">Nạp {fmtVnd(i.creditVnd)} qua FNet</div>}
                </td>
                <td className={`${tdNum} font-semibold`}>{fmtVoucher(i.priceX100)}</td>
                <td className={tdNum}>{i.stock === null ? '∞' : i.stock === 0 ? <Badge color="red">Hết</Badge> : i.stock}</td>
                <td className={tdNum}>{i.redeemedCount}</td>
                <td className={td}>{i.isActive ? <Badge color="green">Đang bán</Badge> : <Badge>Ẩn</Badge>}</td>
                <td className={td}>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(i)}>
                    Sửa
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        )}
        {items.data?.length === 0 && <p className="py-6 text-center text-sm text-slate-500">Chưa có vật phẩm. Bấm “Thêm vật phẩm” để bắt đầu.</p>}
      </Card>
      {editing && (
        <ItemDialog
          item={editing === 'new' ? null : editing}
          categories={settings.data?.categories ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void items.reload();
          }}
        />
      )}
    </div>
  );
}

function ItemDialog({ item, categories, onClose, onSaved }: { item: AdminShopItem | null; categories: string[]; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: item?.name ?? '',
    description: item?.description ?? '',
    category: item?.category ?? categories[0] ?? '',
    price: item ? fmtVoucher(item.priceX100) : '',
    stock: item?.stock === null || item?.stock === undefined ? '' : String(item.stock),
    sortOrder: String(item?.sortOrder ?? 0),
    isActive: item ? !!item.isActive : true,
    credit: item?.creditVnd ? String(item.creditVnd) : '',
  });
  const [image, setImage] = useState<File | null>(null);
  const action = useAction();
  const set = (k: keyof typeof form, v: string | boolean) => setForm({ ...form, [k]: v });

  const save = async () => {
    const priceX100 = parseVoucherInput(form.price);
    if (priceX100 === null || priceX100 < 10) {
      action.setError(new ApiError(400, 'BAD', 'Giá phải là số voucher hợp lệ, tối thiểu 0,1 (ví dụ 5 hoặc 1,5).'));
      return;
    }
    const creditVnd = form.credit.trim() === '' ? 0 : Number(form.credit.replace(/[.,\s]/g, ''));
    if (!Number.isInteger(creditVnd) || creditVnd < 0) {
      action.setError(new ApiError(400, 'BAD', 'Số tiền nạp vào tài khoản phải là số đồng, ví dụ 10000, hoặc để trống.'));
      return;
    }
    if (form.stock !== '' && !/^\d+$/.test(form.stock)) {
      action.setError(new ApiError(400, 'BAD', 'Tồn kho phải là số nguyên, hoặc để trống nếu không giới hạn.'));
      return;
    }
    const body = {
      name: form.name,
      description: form.description,
      category: form.category,
      priceX100,
      stock: form.stock === '' ? null : Number(form.stock),
      sortOrder: Number(form.sortOrder) || 0,
      isActive: form.isActive,
      creditVnd,
    };
    const saved = await action.run(async () => {
      const r = await api<AdminShopItem>(item ? `/admin/shop/items/${item.id}` : '/admin/shop/items', { method: item ? 'PUT' : 'POST', body });
      if (image) {
        const fd = new FormData();
        fd.append('file', image, image.name);
        await api(`/admin/shop/items/${r.id}/image`, { form: fd });
      }
      return r;
    });
    if (saved) onSaved();
  };

  return (
    <Modal
      title={item ? `Sửa: ${item.name}` : 'Thêm vật phẩm'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Thôi
          </Button>
          <Button disabled={action.busy || !form.name.trim()} onClick={save}>
            Lưu
          </Button>
        </>
      }
    >
      <Field label="Tên vật phẩm">
        <Input value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus />
      </Field>
      <Field label="Mô tả ngắn">
        <Textarea rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Danh mục">
          <Select value={form.category} onChange={(e) => set('category', e.target.value)}>
            {[...new Set([...categories, form.category])].filter(Boolean).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Giá (voucher)" hint="Cho phép số lẻ, ví dụ 1,5">
          <Input value={form.price} onChange={(e) => set('price', e.target.value)} inputMode="decimal" />
        </Field>
        <Field label="Tồn kho" hint="Để trống = không giới hạn">
          <Input value={form.stock} onChange={(e) => set('stock', e.target.value)} inputMode="numeric" />
        </Field>
        <Field label="Thứ tự hiển thị" hint="Số nhỏ hiện trước">
          <Input value={form.sortOrder} onChange={(e) => set('sortOrder', e.target.value)} inputMode="numeric" />
        </Field>
      </div>
      <Field
        label="Nạp vào tài khoản FNet (đồng)"
        hint="Chỉ điền cho quà giờ chơi, ví dụ 10000. Có số này thì đơn tự chuyển “Đã giao” khi quầy tặng tiền trên FNet kèm ghi chú mã DV; để trống cho quà phát tại quầy."
      >
        <Input value={form.credit} onChange={(e) => set('credit', e.target.value)} inputMode="numeric" placeholder="Để trống nếu không phải giờ chơi" />
      </Field>
      <Field label="Ảnh (JPG, PNG, WEBP ≤ 2 MB)">
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setImage(e.target.files?.[0] ?? null)} className="text-sm" />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} /> Đang bán (hiện trong cửa hàng)
      </label>
      <ErrorBox error={action.error} />
    </Modal>
  );
}
