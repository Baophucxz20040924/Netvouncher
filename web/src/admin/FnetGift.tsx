import { useState } from 'react';
import { Card, Table, td } from '../components/ui.tsx';
import { fmtDateTime, fmtVnd } from '../lib/format.ts';
import { useApi, useAutoRefresh } from '../lib/hooks.ts';
import { copyText } from '../lib/notify.ts';

/** Phần dùng chung cho quà tiền (thưởng vòng quay mã VQ, đơn giờ chơi mã DV) mà quầy tặng trên FNet. */

interface GiftIssue {
  id: number;
  fnetVoucherId: number;
  createdAt: string;
  codes: string[];
  note: string;
  reason: string;
}

/** Lần tặng tiền có ghi chú mã VQ/DV nhưng cần quầy kiểm tra. prefix: chỉ hiện các mã VQ hoặc DV. */
export function GiftIssues({ prefix }: { prefix?: 'VQ' | 'DV' }) {
  const issues = useApi<{ items: GiftIssue[] }>('/admin/gift-issues');
  useAutoRefresh(() => void issues.reload(), 30_000);
  const items = (issues.data?.items ?? []).filter((i) => !prefix || i.codes.some((c) => c.startsWith(`${prefix}-`)));
  if (!items.length) return null;
  return (
    <Card title="Tặng tiền cần kiểm tra (7 ngày gần nhất)">
      <p className="mb-2 text-sm text-slate-600">
        Tặng nhầm tài khoản: trừ lại trên FNet (không ghi mã khi trừ) rồi tặng đúng người kèm mã. Tặng dư: đã chuyển xong, quầy tự quyết định có trừ lại phần dư
        không.
      </p>
      <Table head={['Lúc', 'Giao dịch FNet', 'Ghi chú', 'Lý do']}>
        {items.map((i) => (
          <tr key={i.id}>
            <td className={td}>{fmtDateTime(i.createdAt)}</td>
            <td className={`${td} font-mono`}>#{i.fnetVoucherId}</td>
            <td className={td}>{i.note}</td>
            <td className={`${td} text-rose-700`}>{i.reason}</td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

/** Nút nhỏ sao chép chữ để dán vào FNet. */
export function CopyChip({ text, label, title }: { text: string; label?: string; title?: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  return (
    <button
      type="button"
      title={title ?? `Sao chép ${text}`}
      className="ml-1 inline-flex items-center rounded border border-slate-300 bg-white px-1.5 py-0.5 align-middle text-xs font-normal text-slate-600 hover:bg-slate-100"
      onClick={() =>
        void copyText(text).then((ok) => {
          setState(ok ? 'ok' : 'fail');
          setTimeout(() => setState('idle'), 1500);
        })
      }
    >
      {state === 'ok' ? '✓ Đã chép' : state === 'fail' ? 'Không chép được' : `📋 ${label ?? 'Chép'}`}
    </button>
  );
}

/** Đã tặng bao nhiêu, còn thiếu hay dư bao nhiêu. */
export function GiftProgress({ given, expected }: { given: number; expected: number }) {
  if (expected <= 0 || given === 0) return null;
  const diff = given - expected;
  return (
    <div className="mt-0.5 text-xs">
      Đã tặng {fmtVnd(given)}
      {diff < 0 && <span className="font-semibold text-amber-700"> · còn thiếu {fmtVnd(-diff)}</span>}
      {diff > 0 && <span className="font-semibold text-rose-700"> · dư {fmtVnd(diff)}</span>}
    </div>
  );
}

/** "Tặng 10.000đ trên FNet, ghi chú DV-000012" hoặc "Tặng thêm …" khi đã tặng một phần. */
export function giftInstruction(code: string, expected: number, given: number, pending: boolean): string {
  if (pending && given > 0 && given < expected) return `Tặng thêm ${fmtVnd(expected - given)} trên FNet, ghi chú ${code}`;
  return `Tặng ${fmtVnd(expected)} trên FNet, ghi chú ${code}`;
}
