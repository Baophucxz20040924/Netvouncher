import { useEffect, useState } from 'react';
import { Button, Card, ErrorBox, Field, Input, Loading, Notice, PageTitle, Textarea } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { fmtVnd } from '../lib/format.ts';
import { useAction, useApi } from '../lib/hooks.ts';
import type { Settings } from '../lib/types.ts';

const WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const weekdays = (s: string) =>
  s
    .split(',')
    .filter((x) => x.trim() !== '')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);

const lines = (s: string) =>
  s
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);

export function AdminSettings() {
  const { data, error, loading, reload } = useApi<Settings>('/admin/settings');
  const [form, setForm] = useState<Record<string, string | boolean>>({});
  const [saved, setSaved] = useState(false);
  const action = useAction();

  useEffect(() => {
    if (!data) return;
    setForm({
      cafeName: data.cafeName,
      announcement: data.announcement,
      vndPerVoucher: String(data.vndPerVoucher),
      eligibleSources: data.eligibleSources.join('\n'),
      bonusKeywords: data.bonusKeywords.join('\n'),
      walkinPattern: data.walkinPattern,
      defaultPassword: data.defaultPassword,
      forcePasswordChange: data.forcePasswordChange,
      maxPendingRedemptions: String(data.maxPendingRedemptions),
      shopOpen: data.shopOpen,
      categories: data.categories.join('\n'),
      noVoucherWeekdays: (data.noVoucherWeekdays ?? []).join(','),
    });
  }, [data]);

  if (loading && !data) return <Loading />;
  if (!data) return <ErrorBox error={error} />;

  const set = (k: string, v: string | boolean) => {
    setSaved(false);
    setForm({ ...form, [k]: v });
  };
  const str = (k: string) => String(form[k] ?? '');

  const save = async () => {
    // Vòng quay được cài đặt ở trang riêng "Vòng quay may mắn".
    const next: Omit<Settings, 'wheelEnabled' | 'wheelCostX100' | 'wheelPrizes'> = {
      cafeName: str('cafeName').trim(),
      announcement: str('announcement').trim(),
      vndPerVoucher: Number(str('vndPerVoucher')),
      eligibleSources: lines(str('eligibleSources')),
      bonusKeywords: lines(str('bonusKeywords')),
      walkinPattern: str('walkinPattern').trim(),
      defaultPassword: str('defaultPassword'),
      forcePasswordChange: !!form.forcePasswordChange,
      maxPendingRedemptions: Number(str('maxPendingRedemptions')),
      shopOpen: !!form.shopOpen,
      categories: lines(str('categories')),
      noVoucherWeekdays: weekdays(str('noVoucherWeekdays')),
    };
    // Chỉ gửi các mục đã thay đổi để nhật ký thao tác gọn và rõ.
    const changed = Object.fromEntries(
      Object.entries(next).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((data as unknown as Record<string, unknown>)[k])),
    );
    if (Object.keys(changed).length === 0) {
      setSaved(true);
      return;
    }
    const ok = await action.run(() => api('/admin/settings', { method: 'PUT', body: changed }));
    if (ok) {
      setSaved(true);
      await reload();
    }
  };

  return (
    <div className="max-w-3xl space-y-5">
      <PageTitle actions={<Button onClick={save} disabled={action.busy}>Lưu cài đặt</Button>}>Cài đặt</PageTitle>
      {saved && <Notice tone="good">Đã lưu.</Notice>}
      <ErrorBox error={action.error} />

      <Card title="Hiển thị cho khách">
        <div className="space-y-3">
          <Field label="Tên quán">
            <Input value={str('cafeName')} onChange={(e) => set('cafeName', e.target.value)} />
          </Field>
          <Field label="Thông báo trên trang chủ của khách" hint="Ví dụ: Cuối tuần nạp 50k tặng thêm 1 voucher! Để trống nếu không có.">
            <Textarea rows={2} value={str('announcement')} onChange={(e) => set('announcement', e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!!form.shopOpen} onChange={(e) => set('shopOpen', e.target.checked)} /> Mở cửa hàng đổi quà
          </label>
          <Field label="Danh mục quà (mỗi dòng một mục)">
            <Textarea rows={4} value={str('categories')} onChange={(e) => set('categories', e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card title="Quy tắc tính voucher">
        <div className="space-y-3">
          <Field
            label="Số tiền cho 1 voucher (VND)"
            hint={`Hiện tại: ${fmtVnd(data.vndPerVoucher)} = 1 voucher, tính lẻ tới 0,01. Thay đổi chỉ áp dụng cho các lần import sau.`}
          >
            <Input value={str('vndPerVoucher')} onChange={(e) => set('vndPerVoucher', e.target.value)} inputMode="numeric" />
          </Field>
          <Field
            label="Ngày KHÔNG cộng voucher"
            hint="Ngày quán đã tặng tiền nạp (ví dụ thứ Hai nạp x2): tiền khách thực nạp vẫn được ghi nhận nhưng không quy ra voucher. Áp dụng khi đọc trực tiếp FNet."
          >
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {WEEKDAYS.map((label, d) => {
                const chosen = weekdays(str('noVoucherWeekdays'));
                return (
                  <label key={d} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={chosen.includes(d)}
                      onChange={(e) =>
                        set('noVoucherWeekdays', (e.target.checked ? [...chosen, d] : chosen.filter((x) => x !== d)).sort().join(','))
                      }
                    />
                    {label}
                  </label>
                );
              })}
            </div>
          </Field>
          <Field label="Nguồn thu được tính voucher (mỗi dòng một nguồn)" hint="Mặc định chỉ “Tiền nạp hội viên”. Các nguồn thu khác đều bị bỏ qua.">
            <Textarea rows={2} value={str('eligibleSources')} onChange={(e) => set('eligibleSources', e.target.value)} />
          </Field>
          <Field
            label="Từ khóa nhận diện tiền tặng / khuyến mãi (mỗi dòng một từ)"
            hint="Dòng có Nguồn thu hoặc Phương thức chứa một trong các từ này sẽ không được tính."
          >
            <Textarea rows={4} value={str('bonusKeywords')} onChange={(e) => set('bonusKeywords', e.target.value)} />
          </Field>
          <Field label="Mẫu tên máy khách vãng lai (biểu thức chính quy)" hint="Mặc định ^MAY-\d+$ (MAY-14, MAY-27…)">
            <Input value={str('walkinPattern')} onChange={(e) => set('walkinPattern', e.target.value)} className="font-mono" />
          </Field>
        </div>
      </Card>

      <Card title="Tài khoản và đổi quà">
        <div className="space-y-3">
          <Field label="Mật khẩu mặc định cho tài khoản mới / vừa reset">
            <Input value={str('defaultPassword')} onChange={(e) => set('defaultPassword', e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!!form.forcePasswordChange} onChange={(e) => set('forcePasswordChange', e.target.checked)} /> Bắt khách đặt mật khẩu
            riêng ở lần đăng nhập đầu (khuyến nghị bật)
          </label>
          <Field label="Số đơn đổi quà đang chờ tối đa mỗi khách">
            <Input value={str('maxPendingRedemptions')} onChange={(e) => set('maxPendingRedemptions', e.target.value)} inputMode="numeric" />
          </Field>
        </div>
      </Card>
    </div>
  );
}
