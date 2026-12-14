import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Badge, Button, Card, ErrorBox, Input, Loading, Notice, PageTitle, Pagination, Select, Stat, Table, td, tdNum } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { fmtDateTime, fmtNumber, fmtVnd, fmtVoucher, parseVoucherInput } from '../lib/format.ts';
import { useAction, useApi, useInterval } from '../lib/hooks.ts';
import { CopyChip, GiftIssues, GiftProgress, giftInstruction } from './FnetGift.tsx';
import type { Paged, Settings, WheelPrize, WheelPrizeKind, WheelSpin, WheelStats } from '../lib/types.ts';
import { useStaff } from './AdminApp.tsx';

const TABS = [
  { key: 'PENDING', label: 'Chờ trao' },
  { key: 'FULFILLED', label: 'Đã trao' },
  { key: '', label: 'Tất cả lượt quay' },
];

const KIND_LABEL: Record<WheelPrizeKind, string> = { NONE: 'Không trúng', CREDIT: 'Tiền vào tài khoản', ITEM: 'Quà tại quầy' };

function howToGive(s: WheelSpin): string {
  if (s.prizeKind === 'CREDIT') return giftInstruction(s.code, s.prizeValueVnd, s.givenVnd, s.status === 'PENDING');
  if (s.prizeKind === 'ITEM') return `Đưa 1 ${s.prizeLabel}`;
  return '';
}

export function AdminWheel() {
  const { me } = useStaff();
  const isAdmin = me?.role === 'ADMIN';
  return (
    <div className="space-y-5">
      <PageTitle subtitle="Khách đưa mã lượt quay (VQ-xxxxxx) → kiểm tra đúng người → trao thưởng. Danh sách tự làm mới mỗi 10 giây; có khách trúng thưởng mới thì máy kêu “ting”.">
        Vòng quay may mắn
      </PageTitle>
      <Notice tone="warn">
        <b>Thưởng tiền:</b> trên FNet dùng <b>“Quản lý tặng tiền”</b> (không dùng “Tiền nạp hội viên”), tặng đúng tài khoản của khách, đúng số tiền, và{' '}
        <b>gõ mã VQ-xxxxxx vào ô ghi chú</b>. Khoảng 30 giây sau hệ thống tự chuyển sang “Đã trao”; thưởng tiền không có nút bấm tay. Tặng thiếu thì danh sách báo còn
        thiếu bao nhiêu: tặng thêm phần đó, ghi cùng mã, đủ là tự chuyển. Quà tại quầy (nước) vẫn bấm “Đã trao” như cũ.
      </Notice>
      <GiftIssues prefix="VQ" />
      <SpinQueue />
      {isAdmin && <WheelStatsCard />}
      {isAdmin && <WheelConfig />}
    </div>
  );
}

function SpinQueue() {
  const [status, setStatus] = useState('PENDING');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [flash, setFlash] = useState('');
  const list = useApi<Paged<WheelSpin> & { pageSize: number }>(`/admin/wheel/spins?status=${status}&q=${encodeURIComponent(query)}&page=${page}`);
  const action = useAction();
  useInterval(() => void list.reload(), status === 'PENDING' ? 10_000 : null);

  const fulfill = async (s: WheelSpin) => {
    const ok = await action.run(() => api<WheelSpin>(`/admin/wheel/spins/${s.id}/fulfill`, { method: 'POST' }));
    if (ok) {
      setFlash(`Đã trao ${s.prizeLabel} cho ${s.username} (${s.code}).`);
      void list.reload();
    }
  };

  const search = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setQuery(q);
  };

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => {
              setStatus(t.key);
              setPage(1);
            }}
            className={`rounded-full px-3 py-1.5 text-sm ${status === t.key ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
          >
            {t.label}
          </button>
        ))}
        <form onSubmit={search} className="ml-auto flex gap-2">
          <Input className="w-56" placeholder="Mã VQ hoặc tên khách" value={q} onChange={(e) => setQ(e.target.value)} />
          <Button type="submit" variant="secondary">
            Tìm
          </Button>
        </form>
      </div>
      {flash && <div className="mb-3 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{flash}</div>}
      <ErrorBox error={action.error ?? list.error} />
      {list.loading && !list.data ? (
        <Loading />
      ) : (
        <>
          <Table head={['Mã', 'Khách', 'Kết quả', 'Cách trao', 'Voucher', 'Quay lúc', 'Trạng thái', '']}>
            {list.data?.items.map((s) => (
              <tr key={s.id}>
                <td className={`${td} whitespace-nowrap`}>
                  <span className="font-mono text-base font-bold">{s.code}</span>
                  {s.status === 'PENDING' && s.prizeKind === 'CREDIT' && <CopyChip text={s.code} title="Chép mã để dán vào ô ghi chú khi tặng tiền trên FNet" />}
                </td>
                <td className={td}>
                  <Link to={`/admin/nguoi-choi/${s.playerId}`} className="text-indigo-700 hover:underline">
                    {s.username}
                  </Link>
                  {s.status === 'PENDING' && s.prizeKind === 'CREDIT' && <CopyChip text={s.username} title="Chép tên đăng nhập để tìm tài khoản trên FNet" />}
                  {s.fnetUserIds && <div className="text-xs text-slate-500">FNet UserId: {s.fnetUserIds}</div>}
                </td>
                <td className={td}>{s.prizeLabel}</td>
                <td className={`${td} text-sm text-slate-600`}>
                  {howToGive(s)}
                  {s.status === 'PENDING' && s.prizeKind === 'CREDIT' && (
                    <CopyChip
                      text={String(Math.max(s.prizeValueVnd - s.givenVnd, 0))}
                      label="Chép số tiền"
                      title="Chép số tiền (chỉ chữ số) để dán vào ô số tiền trên FNet"
                    />
                  )}
                  <GiftProgress given={s.givenVnd} expected={s.prizeKind === 'CREDIT' ? s.prizeValueVnd : 0} />
                </td>
                <td className={tdNum}>{fmtVoucher(s.costX100)}</td>
                <td className={td}>{fmtDateTime(s.createdAt)}</td>
                <td className={td}>
                  {s.status === 'PENDING' && <Badge color="amber">Chờ trao</Badge>}
                  {s.status === 'FULFILLED' && <Badge color="green">Đã trao</Badge>}
                  {s.status === 'NONE' && <Badge color="gray">Không trúng</Badge>}
                  {s.status === 'FULFILLED' && (
                    <div className="text-xs text-slate-500">
                      {s.fnetVoucherId ? `Tự động từ FNet (#${s.fnetVoucherId})` : s.handledByName} · {fmtDateTime(s.handledAt)}
                    </div>
                  )}
                </td>
                <td className={`${td} whitespace-nowrap text-right`}>
                  {s.status === 'PENDING' && s.prizeKind === 'CREDIT' && <span className="text-xs text-slate-500">Chờ tặng tiền trên FNet</span>}
                  {s.status === 'PENDING' && s.prizeKind !== 'CREDIT' && (
                    <Button size="sm" variant="success" disabled={action.busy} onClick={() => fulfill(s)}>
                      Đã trao
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </Table>
          {list.data && list.data.items.length === 0 && (
            <p className="py-8 text-center text-sm text-slate-500">{status === 'PENDING' ? 'Không có thưởng nào đang chờ 👍' : 'Chưa có lượt quay nào.'}</p>
          )}
          {list.data && <Pagination page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
        </>
      )}
    </Card>
  );
}

function WheelStatsCard() {
  const stats = useApi<WheelStats>('/admin/wheel/stats');
  const settings = useApi<Settings>('/admin/settings');
  if (!stats.data || !settings.data) return null;
  const s = stats.data;
  // Tiền nạp đã tạo ra số voucher khách dùng để quay.
  const topupVnd = (s.spentX100 / 100) * settings.data.vndPerVoucher;
  return (
    <Card title="Từ trước tới nay">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Lượt quay" value={fmtNumber(s.spins)} hint={`${fmtNumber(s.wins)} lượt trúng thưởng`} />
        <Stat label="Voucher đã dùng để quay" value={fmtVoucher(s.spentX100)} hint={`≈ ${fmtVnd(topupVnd)} tiền nạp`} />
        <Stat label="Chi phí thưởng đã trúng" value={fmtVnd(s.prizeCostVnd)} hint={topupVnd ? `${((s.prizeCostVnd / topupVnd) * 100).toFixed(1)}% số tiền nạp đó` : undefined} />
        <Stat label="Đang chờ trao" value={fmtNumber(s.pending)} tone={s.pending ? 'warn' : 'default'} />
      </div>
    </Card>
  );
}

function newPrizeId(prizes: WheelPrize[]): string {
  let i = prizes.length + 1;
  while (prizes.some((p) => p.id === `o-${i}`)) i++;
  return `o-${i}`;
}

function WheelConfig() {
  const { data, error, loading, reload } = useApi<Settings>('/admin/settings');
  const [enabled, setEnabled] = useState(true);
  const [cost, setCost] = useState('');
  const [prizes, setPrizes] = useState<WheelPrize[]>([]);
  const [saved, setSaved] = useState(false);
  const action = useAction();

  useEffect(() => {
    if (!data) return;
    setEnabled(data.wheelEnabled);
    setCost(String(data.wheelCostX100 / 100));
    setPrizes(data.wheelPrizes);
  }, [data]);

  if (loading && !data) return <Loading />;
  if (!data) return <ErrorBox error={error} />;

  const costX100 = parseVoucherInput(cost);
  const totalWeight = prizes.reduce((s, p) => s + (p.weight || 0), 0);
  const ev = totalWeight ? prizes.reduce((s, p) => s + p.valueVnd * (p.weight || 0), 0) / totalWeight : 0;
  const winRate = totalWeight ? prizes.filter((p) => p.kind !== 'NONE').reduce((s, p) => s + p.weight, 0) / totalWeight : 0;
  const spinTopup = costX100 ? (costX100 / 100) * data.vndPerVoucher : 0;

  const update = (i: number, patch: Partial<WheelPrize>) => {
    setSaved(false);
    setPrizes(prizes.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  };

  const save = async () => {
    const ok = await action.run(() =>
      api('/admin/settings', {
        method: 'PUT',
        body: { wheelEnabled: enabled, wheelCostX100: costX100 ?? 0, wheelPrizes: prizes.map((p) => ({ ...p, label: p.label.trim() })) },
      }),
    );
    if (ok) {
      setSaved(true);
      await reload();
    }
  };

  return (
    <Card
      title="Cài đặt vòng quay"
      actions={
        <Button onClick={save} disabled={action.busy || costX100 === null}>
          Lưu vòng quay
        </Button>
      }
    >
      <div className="space-y-4">
        {saved && <Notice tone="good">Đã lưu. Khách thấy vòng quay mới khi mở lại trang.</Notice>}
        <ErrorBox error={action.error} />
        <div className="flex flex-wrap items-center gap-6">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => {
                setSaved(false);
                setEnabled(e.target.checked);
              }}
            />{' '}
            Mở vòng quay cho khách
          </label>
          <label className="flex items-center gap-2 text-sm">
            Voucher mỗi lượt
            <Input
              className="w-24"
              value={cost}
              inputMode="decimal"
              onChange={(e) => {
                setSaved(false);
                setCost(e.target.value);
              }}
            />
          </label>
        </div>

        <Table head={['Tên ô (khách thấy)', 'Loại', 'Giá trị (VND)', 'Tỉ lệ (trọng số)', 'Xác suất', '']}>
          {prizes.map((p, i) => (
            <tr key={p.id}>
              <td className={td}>
                <Input value={p.label} onChange={(e) => update(i, { label: e.target.value })} />
              </td>
              <td className={td}>
                <Select value={p.kind} onChange={(e) => update(i, { kind: e.target.value as WheelPrizeKind, valueVnd: e.target.value === 'NONE' ? 0 : p.valueVnd })}>
                  {(Object.keys(KIND_LABEL) as WheelPrizeKind[]).map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </Select>
              </td>
              <td className={td}>
                <Input
                  className="w-28"
                  inputMode="numeric"
                  disabled={p.kind === 'NONE'}
                  value={String(p.valueVnd)}
                  onChange={(e) => update(i, { valueVnd: Math.max(0, Math.floor(Number(e.target.value.replace(/\D/g, '')) || 0)) })}
                />
              </td>
              <td className={td}>
                <Input
                  className="w-20"
                  inputMode="numeric"
                  value={String(p.weight)}
                  onChange={(e) => update(i, { weight: Math.max(0, Math.floor(Number(e.target.value.replace(/\D/g, '')) || 0)) })}
                />
              </td>
              <td className={tdNum}>{totalWeight ? `${((p.weight / totalWeight) * 100).toFixed(1)}%` : '—'}</td>
              <td className={`${td} text-right`}>
                <Button size="sm" variant="ghost" disabled={prizes.length <= 2} onClick={() => {
                    setSaved(false);
                    setPrizes(prizes.filter((_, j) => j !== i));
                  }}
                >
                  Xóa
                </Button>
              </td>
            </tr>
          ))}
        </Table>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            variant="secondary"
            disabled={prizes.length >= 12}
            onClick={() => {
              setSaved(false);
              setPrizes([...prizes, { id: newPrizeId(prizes), label: 'Ô mới', kind: 'NONE', valueVnd: 0, weight: 0 }]);
            }}
          >
            + Thêm ô
          </Button>
          <div className="text-sm text-slate-600">
            Trúng thưởng <b>{(winRate * 100).toFixed(0)}%</b> · Chi phí trung bình mỗi lượt <b>{fmtVnd(Math.round(ev))}</b>
            {spinTopup > 0 && (
              <>
                {' '}
                (= <b>{((ev / spinTopup) * 100).toFixed(1)}%</b> của {fmtVnd(spinTopup)} tiền nạp tạo ra {fmtVoucher(costX100)} voucher)
              </>
            )}
          </div>
        </div>
        <p className="text-xs text-slate-500">
          “Giá trị” của tiền vào tài khoản là số tiền nạp tặng; của quà tại quầy là giá vốn, chỉ để tính chi phí. Khách chỉ thấy tên các ô, không thấy tỉ lệ.
          Đổi tỉ lệ không ảnh hưởng các lượt đã quay.
        </p>
      </div>
    </Card>
  );
}
