import { useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { fmtDateTime, fmtVoucher } from '../lib/format.ts';
import { useAction, useApi, useAutoRefresh } from '../lib/hooks.ts';
import type { WheelInfo, WheelPrizeKind, WheelSpin } from '../lib/types.ts';
import { usePlayer } from './PlayerApp.tsx';
import { PButton, PCard, PError, PLoading } from './pui.tsx';

const COLORS = ['#22d3ee', '#d946ef', '#f59e0b', '#10b981', '#8b5cf6', '#f43f5e', '#0ea5e9', '#84cc16', '#ec4899', '#14b8a6', '#eab308', '#6366f1'];
const SIZE = 320;
const R = 150;
const C = SIZE / 2;
const SPIN_MS = 4500;

const icon = (kind: WheelPrizeKind) => (kind === 'CREDIT' ? '💰' : kind === 'ITEM' ? '🥤' : '🍀');

/** Tách nhãn dài thành 2 dòng ở khoảng trắng gần giữa nhất. */
function twoLines(label: string): string[] {
  if (label.length <= 12) return [label];
  const mid = label.length / 2;
  let best = -1;
  for (let i = 0; i < label.length; i++) if (label[i] === ' ' && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  return best < 0 ? [label] : [label.slice(0, best), label.slice(best + 1)];
}

function point(deg: number, r = R) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return [C + r * Math.cos(rad), C + r * Math.sin(rad)] as const;
}

export function PlayerWheel() {
  const { me, refresh } = usePlayer();
  const info = useApi<WheelInfo>('/wheel');
  const action = useAction();
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [result, setResult] = useState<WheelSpin | null>(null);
  const pendingResult = useRef<WheelSpin | null>(null);
  useAutoRefresh(() => {
    if (!spinning) void info.reload();
  }, 30_000);

  if (info.loading && !info.data) return <PLoading />;
  if (!info.data) return <PError error={info.error} />;
  const { prizes, costX100, enabled, recent } = info.data;
  const seg = 360 / prizes.length;
  const balance = me?.balanceX100 ?? 0;
  const canSpin = enabled && !spinning && !action.busy && balance >= costX100;

  const spin = async () => {
    setResult(null);
    const r = await action.run(() => api<WheelSpin>('/wheel/spin', { method: 'POST' }));
    if (!r) return;
    const idx = Math.max(0, prizes.findIndex((p) => p.id === r.prizeId));
    // Đưa giữa ô trúng lên đúng mũi tên (đỉnh vòng), lệch ngẫu nhiên một chút cho tự nhiên.
    const jitter = (Math.random() - 0.5) * seg * 0.6;
    const target = (360 - ((idx + 0.5) * seg + jitter)) % 360;
    const base = rotation - (rotation % 360) + 360 * 6;
    pendingResult.current = r;
    setSpinning(true);
    setRotation(base + target);
  };

  const onSpinEnd = () => {
    if (!spinning) return;
    setSpinning(false);
    setResult(pendingResult.current);
    void refresh();
    void info.reload();
  };

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-3xl font-bold">Vòng quay may mắn</h1>
        <p className="text-slate-400">
          Mỗi lượt quay <b className="num text-cyan-300">{fmtVoucher(costX100)} voucher</b> · Bạn đang có{' '}
          <b className="num text-cyan-300">{fmtVoucher(balance)} voucher</b>
        </p>
      </div>

      {!enabled && <div className="mb-4 rounded-xl bg-amber-400/15 px-4 py-3 text-amber-100">Vòng quay đang tạm đóng. Quay lại sau nhé!</div>}

      <div className="grid gap-6 lg:grid-cols-[auto_1fr]">
        <PCard glow className="flex flex-col items-center">
          <div className="relative" style={{ width: SIZE, height: SIZE }}>
            {/* Mũi tên chỉ ô trúng */}
            <div className="absolute left-1/2 top-[-6px] z-10 -translate-x-1/2">
              <svg width="30" height="34" viewBox="0 0 30 34">
                <path d="M15 34 L2 6 Q15 -4 28 6 Z" fill="#f8fafc" stroke="#0f172a" strokeWidth="2" />
              </svg>
            </div>
            <svg
              width={SIZE}
              height={SIZE}
              viewBox={`0 0 ${SIZE} ${SIZE}`}
              onTransitionEnd={onSpinEnd}
              style={{
                transform: `rotate(${rotation}deg)`,
                transition: spinning ? `transform ${SPIN_MS}ms cubic-bezier(0.15, 0.85, 0.2, 1)` : 'none',
              }}
            >
              <circle cx={C} cy={C} r={R + 6} fill="#0f172a" stroke="rgba(255,255,255,0.15)" strokeWidth="2" />
              {prizes.map((p, i) => {
                const [x0, y0] = point(i * seg);
                const [x1, y1] = point((i + 1) * seg);
                const mid = (i + 0.5) * seg;
                const lines = twoLines(p.label);
                return (
                  <g key={p.id}>
                    <path
                      d={`M${C},${C} L${x0},${y0} A${R},${R} 0 ${seg > 180 ? 1 : 0} 1 ${x1},${y1} Z`}
                      fill={COLORS[i % COLORS.length]}
                      stroke="#0f172a"
                      strokeWidth="2"
                    />
                    <g transform={`rotate(${mid} ${C} ${C})`}>
                      <text x={C} y={C - R + 30} textAnchor="middle" fontSize="20">
                        {icon(p.kind)}
                      </text>
                      {lines.map((line, j) => (
                        <text key={j} x={C} y={C - R + 50 + j * 14} textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#0f172a">
                          {line}
                        </text>
                      ))}
                    </g>
                  </g>
                );
              })}
              <circle cx={C} cy={C} r={22} fill="#0f172a" stroke="#f8fafc" strokeWidth="3" />
            </svg>
          </div>
          <PButton className="mt-5 w-full max-w-xs py-3 text-base" disabled={!canSpin} onClick={spin}>
            {spinning || action.busy
              ? 'Đang quay…'
              : balance < costX100
                ? `Thiếu ${fmtVoucher(costX100 - balance)} voucher`
                : `Quay (−${fmtVoucher(costX100)} voucher)`}
          </PButton>
          <div className="mt-3 w-full max-w-xs">
            <PError error={action.error} />
          </div>
        </PCard>

        <div className="space-y-4">
          {result && <ResultCard spin={result} />}
          <PCard>
            <h2 className="mb-2 font-semibold">Cách nhận thưởng</h2>
            <ul className="list-disc space-y-1 pl-5 text-sm text-slate-300">
              <li>Trúng quà: đưa mã <b>VQ-xxxxxx</b> cho nhân viên quầy để nhận.</li>
              <li>Trúng tiền: quầy nạp vào tài khoản FNet của bạn sau khi xem mã.</li>
              <li>Voucher bị trừ ngay khi quay và không hoàn lại.</li>
            </ul>
          </PCard>
          <PCard>
            <h2 className="mb-2 font-semibold">Lượt quay gần đây</h2>
            {recent.length === 0 ? (
              <p className="text-sm text-slate-400">Bạn chưa quay lượt nào.</p>
            ) : (
              <ul className="divide-y divide-white/5 text-sm">
                {recent.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-3 py-2">
                    <div>
                      <div>
                        {icon(s.prizeKind)} {s.prizeLabel}
                      </div>
                      <div className="text-xs text-slate-500">
                        <span className="num">{s.code}</span> · {fmtDateTime(s.createdAt)}
                      </div>
                    </div>
                    <StatusTag status={s.status} />
                  </li>
                ))}
              </ul>
            )}
          </PCard>
        </div>
      </div>
    </div>
  );
}

function StatusTag({ status }: { status: WheelSpin['status'] }) {
  if (status === 'PENDING') return <span className="whitespace-nowrap rounded-full bg-amber-400/20 px-2.5 py-0.5 text-xs text-amber-200">Chờ nhận tại quầy</span>;
  if (status === 'FULFILLED') return <span className="whitespace-nowrap rounded-full bg-emerald-400/20 px-2.5 py-0.5 text-xs text-emerald-200">Đã nhận</span>;
  return <span className="text-xs text-slate-500">—</span>;
}

function ResultCard({ spin }: { spin: WheelSpin }) {
  if (spin.prizeKind === 'NONE') {
    return (
      <PCard className="text-center">
        <div className="text-4xl">🍀</div>
        <div className="mt-1 text-lg font-bold">{spin.prizeLabel}</div>
        <p className="text-sm text-slate-400">Lần sau chắc chắn sẽ may mắn hơn!</p>
      </PCard>
    );
  }
  return (
    <PCard glow className="text-center">
      <div className="text-4xl">🎉</div>
      <div className="mt-1 text-lg font-bold">Bạn trúng {spin.prizeLabel}!</div>
      <p className="mt-1 text-sm text-slate-300">Đưa mã này cho nhân viên quầy để nhận thưởng:</p>
      <div className="num neon-text my-3 text-4xl font-black tracking-wider">{spin.code}</div>
    </PCard>
  );
}
