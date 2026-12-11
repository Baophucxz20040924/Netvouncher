import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';
import { errorMessage } from '../lib/api.ts';

/* Thành phần giao diện khu người chơi: nền tối, điểm nhấn neon. */

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

export function PCard({ children, className, glow }: { children: ReactNode; className?: string; glow?: boolean }) {
  return (
    <div
      className={cx(
        'rounded-2xl border border-white/10 bg-white/[0.04] p-5 backdrop-blur',
        glow && 'shadow-[0_0_40px_-10px_rgba(34,211,238,0.45)]',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function PButton({ variant = 'primary', className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' }) {
  return (
    <button
      type="button"
      {...props}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40',
        variant === 'primary' &&
          'bg-gradient-to-r from-cyan-400 to-fuchsia-500 text-slate-950 hover:brightness-110 active:brightness-95',
        variant === 'ghost' && 'border border-white/15 text-slate-200 hover:bg-white/10',
        variant === 'danger' && 'border border-rose-400/40 text-rose-300 hover:bg-rose-500/10',
        className,
      )}
    />
  );
}

export function PInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cx(
        'w-full rounded-xl border border-white/15 bg-slate-950/60 px-4 py-3 text-base text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-400/30',
        props.className,
      )}
    />
  );
}

export function PError({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-200">{errorMessage(error)}</div>;
}

export function PLoading() {
  return <div className="py-16 text-center text-slate-400">Đang tải…</div>;
}

export function ItemImage({ path, icon, className }: { path: string | null; icon: string; className?: string }) {
  return (
    <div className={cx('flex items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-slate-800 to-slate-900', className)}>
      {path ? <img src={path} alt="" className="h-full w-full object-cover" /> : <span className="text-5xl">{icon}</span>}
    </div>
  );
}

export function ProgressBar({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(100, value * 100));
  return (
    <div className="h-3 w-full overflow-hidden rounded-full bg-white/10">
      <div className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-fuchsia-500 transition-all" style={{ width: `${pct}%` }} />
    </div>
  );
}
