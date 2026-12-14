import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router';
import { Loading } from '../components/ui.tsx';
import { api, AUTH_EVENT } from '../lib/api.ts';
import { useApi, useInterval } from '../lib/hooks.ts';
import { playChime, setSoundEnabled, soundEnabled, unlockSound } from '../lib/notify.ts';
import type { StaffMe } from '../lib/types.ts';
import { AdminAudit } from './Audit.tsx';
import { AdminChangePassword } from './ChangePassword.tsx';
import { AdminImport, AdminImportDetail, AdminImports } from './Import.tsx';
import { AdminLogin, AdminSetup } from './Login.tsx';
import { AdminOverview } from './Overview.tsx';
import { AdminPlayerDetail, AdminPlayers } from './Players.tsx';
import { AdminRedemptions } from './Redemptions.tsx';
import { AdminReports } from './Reports.tsx';
import { AdminSettings } from './Settings.tsx';
import { AdminShop } from './Shop.tsx';
import { AdminStaff } from './Staff.tsx';
import { AdminWheel } from './Wheel.tsx';

interface StaffCtxValue {
  me: StaffMe | null;
  setMe: (me: StaffMe | null) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const StaffCtx = createContext<StaffCtxValue | null>(null);

export function useStaff(): StaffCtxValue {
  const v = useContext(StaffCtx);
  if (!v) throw new Error('useStaff ngoài AdminApp');
  return v;
}

export function AdminApp() {
  const [me, setMe] = useState<StaffMe | null | undefined>(undefined);

  const refresh = useCallback(async () => {
    try {
      setMe(await api<StaffMe>('/admin/me'));
    } catch {
      setMe(null);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('/admin/auth/logout', { method: 'POST' });
    } catch {
      /* bỏ qua */
    }
    setMe(null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onAuth = (e: Event) => {
      const { area, code } = (e as CustomEvent<{ area: string; code: string }>).detail;
      if (area !== 'admin') return;
      if (code === 'PASSWORD_CHANGE_REQUIRED') void refresh();
      else setMe(null);
    };
    window.addEventListener(AUTH_EVENT, onAuth);
    return () => window.removeEventListener(AUTH_EVENT, onAuth);
  }, [refresh]);

  if (me === undefined) return <Loading />;

  return (
    <StaffCtx.Provider value={{ me, setMe, refresh, logout }}>
      <div className="min-h-screen bg-slate-100 text-slate-900">
        <Routes>
          <Route path="login" element={me ? <Navigate to="/admin" replace /> : <AdminLogin />} />
          <Route path="setup" element={<AdminSetup />} />
          <Route element={<RequireStaff />}>
            <Route path="doi-mat-khau" element={<AdminChangePassword />} />
            <Route element={<AdminLayout />}>
              <Route index element={me?.role === 'ADMIN' ? <AdminOverview /> : <Navigate to="don-doi-qua" replace />} />
              <Route path="don-doi-qua" element={<AdminRedemptions />} />
              <Route path="vong-quay" element={<AdminWheel />} />
              <Route path="nguoi-choi" element={<AdminPlayers />} />
              <Route path="nguoi-choi/:id" element={<AdminPlayerDetail />} />
              <Route element={<RequireAdmin />}>
                <Route path="import" element={<AdminImport />} />
                <Route path="imports" element={<AdminImports />} />
                <Route path="imports/:id" element={<AdminImportDetail />} />
                <Route path="thong-ke" element={<AdminReports />} />
                <Route path="gian-hang" element={<AdminShop />} />
                <Route path="nhan-vien" element={<AdminStaff />} />
                <Route path="cai-dat" element={<AdminSettings />} />
                <Route path="nhat-ky" element={<AdminAudit />} />
              </Route>
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </div>
    </StaffCtx.Provider>
  );
}

function RequireStaff() {
  const { me } = useStaff();
  const loc = useLocation();
  if (!me) return <Navigate to="/admin/login" replace />;
  if (me.mustChangePassword && loc.pathname !== '/admin/doi-mat-khau') return <Navigate to="/admin/doi-mat-khau" replace />;
  return <Outlet />;
}

function RequireAdmin() {
  const { me } = useStaff();
  return me?.role === 'ADMIN' ? <Outlet /> : <Navigate to="/admin/don-doi-qua" replace />;
}

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center justify-between rounded-md px-3 py-2 text-sm ${isActive ? 'bg-indigo-600 font-medium text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`;

interface PendingCount {
  count: number;
  spins: number;
  lastRedemptionId: number;
  lastSpinId: number;
}

interface CounterAlert {
  key: number;
  text: string;
  to: string;
}

/** Theo dõi đơn đổi quà / lượt trúng mới: kêu "ting", hiện thông báo góc màn hình và nhấp nháy tiêu đề tab. */
function useCounterAlerts(data: PendingCount | undefined) {
  const seen = useRef<{ r: number; s: number } | null>(null);
  const [alerts, setAlerts] = useState<CounterAlert[]>([]);

  useEffect(() => {
    if (!data) return;
    const prev = seen.current;
    seen.current = { r: Math.max(prev?.r ?? 0, data.lastRedemptionId), s: Math.max(prev?.s ?? 0, data.lastSpinId) };
    if (!prev) return; // lần tải đầu: chỉ ghi nhớ, không báo các mục đã có sẵn
    const added: CounterAlert[] = [];
    if (data.lastSpinId > prev.s) added.push({ key: Date.now() + 1, text: '🎉 Có khách vừa trúng thưởng vòng quay', to: '/admin/vong-quay' });
    if (data.lastRedemptionId > prev.r) added.push({ key: Date.now() + 2, text: '🛍️ Có đơn đổi quà mới', to: '/admin/don-doi-qua' });
    if (!added.length) return;
    playChime();
    setAlerts((a) => [...a, ...added].slice(-3));
  }, [data]);

  // Nhấp nháy tiêu đề tab khi đang có thông báo chưa xem (quầy để tab ở dưới hoặc mở FNet đè lên).
  useEffect(() => {
    if (!alerts.length) return;
    const base = document.title.replace(/^\(!\) /, '');
    let on = false;
    const id = setInterval(() => {
      on = !on;
      document.title = on ? `(!) ${base}` : base;
    }, 1000);
    return () => {
      clearInterval(id);
      document.title = base;
    };
  }, [alerts.length]);

  // Trình duyệt chỉ cho phát tiếng sau lần bấm đầu tiên vào trang.
  useEffect(() => {
    window.addEventListener('pointerdown', unlockSound, { once: true });
    return () => window.removeEventListener('pointerdown', unlockSound);
  }, []);

  const dismiss = (key: number) => setAlerts((a) => a.filter((x) => x.key !== key));
  return { alerts, dismiss };
}

function SoundToggle() {
  const [on, setOn] = useState(soundEnabled);
  return (
    <button
      type="button"
      className="text-slate-300 hover:text-white"
      title="Phát tiếng khi có đơn đổi quà hoặc khách trúng thưởng vòng quay"
      onClick={() => {
        setSoundEnabled(!on);
        setOn(!on);
        if (!on) {
          unlockSound();
          playChime();
        }
      }}
    >
      {on ? '🔔 Âm báo: bật' : '🔕 Âm báo: tắt'}
    </button>
  );
}

function AdminLayout() {
  const { me, logout } = useStaff();
  const navigate = useNavigate();
  const pending = useApi<PendingCount>('/admin/redemptions/pending-count');
  useInterval(() => void pending.reload(), 10_000);
  const { alerts, dismiss } = useCounterAlerts(pending.data);
  const isAdmin = me?.role === 'ADMIN';

  return (
    <div className="flex min-h-screen">
      <aside className="flex w-60 shrink-0 flex-col bg-slate-900 p-3 text-slate-200">
        <div className="mb-4 flex items-center gap-2 px-2 py-2">
          <img src="/favicon.svg" alt="" className="h-7 w-7" />
          <div className="leading-tight">
            <div className="font-bold text-white">Net Voucher</div>
            <div className="text-xs text-slate-400">Khu quản lý</div>
          </div>
        </div>

        <div className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Khu nhân viên</div>
        <nav className="space-y-0.5">
          <NavLink to="/admin/don-doi-qua" className={linkClass}>
            <span>Đơn đổi quà</span>
            {!!pending.data?.count && <span className="rounded-full bg-amber-400 px-2 text-xs font-bold text-slate-900">{pending.data.count}</span>}
          </NavLink>
          <NavLink to="/admin/vong-quay" className={linkClass}>
            <span>Vòng quay may mắn</span>
            {!!pending.data?.spins && <span className="rounded-full bg-amber-400 px-2 text-xs font-bold text-slate-900">{pending.data.spins}</span>}
          </NavLink>
          <NavLink to="/admin/nguoi-choi" className={linkClass}>
            Tra cứu người chơi
          </NavLink>
        </nav>

        {isAdmin && (
          <>
            <div className="px-3 pb-1 pt-5 text-xs font-semibold uppercase tracking-wider text-slate-500">Quản trị</div>
            <nav className="space-y-0.5">
              <NavLink to="/admin" end className={linkClass}>
                Tổng quan
              </NavLink>
              <NavLink to="/admin/import" className={linkClass}>
                FNet / Import
              </NavLink>
              <NavLink to="/admin/imports" className={linkClass}>
                Lịch sử import
              </NavLink>
              <NavLink to="/admin/thong-ke" className={linkClass}>
                Thống kê theo ngày
              </NavLink>
              <NavLink to="/admin/gian-hang" className={linkClass}>
                Gian hàng
              </NavLink>
              <NavLink to="/admin/nhan-vien" className={linkClass}>
                Tài khoản nhân viên
              </NavLink>
              <NavLink to="/admin/cai-dat" className={linkClass}>
                Cài đặt
              </NavLink>
              <NavLink to="/admin/nhat-ky" className={linkClass}>
                Nhật ký thao tác
              </NavLink>
            </nav>
          </>
        )}

        <div className="mt-auto border-t border-slate-800 px-2 pt-3 text-sm">
          <div className="font-medium text-white">{me?.displayName}</div>
          <div className="text-xs text-slate-400">{isAdmin ? 'Quản trị' : 'Nhân viên'}</div>
          <div className="mt-2 flex gap-3 text-xs">
            <NavLink to="/admin/doi-mat-khau" className="text-slate-300 hover:text-white">
              Đổi mật khẩu
            </NavLink>
            <button type="button" className="text-slate-300 hover:text-white" onClick={() => void logout().then(() => navigate('/admin/login'))}>
              Đăng xuất
            </button>
          </div>
          <div className="mt-2 text-xs">
            <SoundToggle />
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-6">
        <Outlet />
      </main>
      {alerts.length > 0 && (
        <div className="fixed right-4 top-4 z-50 space-y-2">
          {alerts.map((a) => (
            <div key={a.key} className="flex items-center gap-3 rounded-lg bg-amber-400 px-4 py-3 font-semibold text-slate-900 shadow-lg">
              <button
                type="button"
                className="hover:underline"
                onClick={() => {
                  dismiss(a.key);
                  navigate(a.to);
                }}
              >
                {a.text} → Xem
              </button>
              <button type="button" aria-label="Đóng" className="text-lg leading-none text-slate-700 hover:text-slate-900" onClick={() => dismiss(a.key)}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
