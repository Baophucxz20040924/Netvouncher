import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router';
import { api, AUTH_EVENT } from '../lib/api.ts';
import { fmtVoucher } from '../lib/format.ts';
import { useAutoRefresh } from '../lib/hooks.ts';
import type { PlayerMe } from '../lib/types.ts';
import { PlayerChangePassword } from './ChangePassword.tsx';
import { PlayerHistory } from './History.tsx';
import { PlayerHome } from './Home.tsx';
import { MANUAL_LOGIN_KEY, PlayerLogin } from './Login.tsx';
import { PlayerOrders } from './Orders.tsx';
import { PlayerShop } from './Shop.tsx';
import { PlayerWheel } from './Wheel.tsx';
import { PLoading } from './pui.tsx';

interface PlayerCtxValue {
  me: PlayerMe | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const PlayerCtx = createContext<PlayerCtxValue | null>(null);

export function usePlayer(): PlayerCtxValue {
  const v = useContext(PlayerCtx);
  if (!v) throw new Error('usePlayer ngoài PlayerApp');
  return v;
}

export function PlayerApp() {
  const [me, setMe] = useState<PlayerMe | null | undefined>(undefined);

  const refresh = useCallback(async () => {
    try {
      setMe(await api<PlayerMe>('/me'));
    } catch {
      setMe(null);
    }
  }, []);

  const logout = useCallback(async () => {
    // Bấm đăng xuất thì không tự vào lại theo máy ngay, để đăng nhập tài khoản khác bằng mật khẩu nếu muốn.
    sessionStorage.setItem(MANUAL_LOGIN_KEY, '1');
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* vẫn đăng xuất phía giao diện */
    }
    setMe(null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Số dư tự cập nhật sau khi nạp tiền (FNet đọc mỗi 30 giây). Lỗi mạng thoáng qua thì bỏ qua,
  // không đăng xuất; hết phiên thì AUTH_EVENT bên dưới tự xử lý.
  useAutoRefresh(() => {
    if (!me) return;
    api<PlayerMe>('/me').then(setMe, () => {});
  }, 15_000);

  useEffect(() => {
    const onAuth = (e: Event) => {
      const { area, code } = (e as CustomEvent<{ area: string; code: string }>).detail;
      if (area !== 'player') return;
      if (code === 'PASSWORD_CHANGE_REQUIRED') void refresh();
      else setMe(null);
    };
    window.addEventListener(AUTH_EVENT, onAuth);
    return () => window.removeEventListener(AUTH_EVENT, onAuth);
  }, [refresh]);

  return (
    <div className="player-bg min-h-screen text-slate-100">
      {me === undefined ? (
        <PLoading />
      ) : (
        <PlayerCtx.Provider value={{ me, refresh, logout }}>
          <Routes>
            <Route path="login" element={me ? <Navigate to="/" replace /> : <PlayerLogin onLoggedIn={setMe} />} />
            <Route element={<RequireAuth />}>
              <Route path="doi-mat-khau" element={<PlayerChangePassword />} />
              <Route element={<PlayerLayout />}>
                <Route index element={<PlayerHome />} />
                <Route path="cua-hang" element={<PlayerShop />} />
                <Route path="vong-quay" element={<PlayerWheel />} />
                <Route path="lich-su" element={<PlayerHistory />} />
                <Route path="don-doi-qua" element={<PlayerOrders />} />
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </PlayerCtx.Provider>
      )}
    </div>
  );
}

function RequireAuth() {
  const { me } = usePlayer();
  const loc = useLocation();
  if (!me) return <Navigate to="/login" replace />;
  if (me.mustChangePassword && loc.pathname !== '/doi-mat-khau') return <Navigate to="/doi-mat-khau" replace />;
  return <Outlet />;
}

const NAV = [
  { to: '/', label: 'Trang chủ', end: true },
  { to: '/cua-hang', label: 'Đổi quà' },
  { to: '/vong-quay', label: 'Vòng quay' },
  { to: '/don-doi-qua', label: 'Đơn của tôi' },
  { to: '/lich-su', label: 'Lịch sử' },
];

function PlayerLayout() {
  const { me, logout } = usePlayer();
  const navigate = useNavigate();
  const doLogout = useCallback(() => {
    void logout().then(() => navigate('/login', { replace: true }));
  }, [logout, navigate]);

  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-4">
      <header className="flex flex-wrap items-center justify-between gap-3 py-4">
        <div className="flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="h-9 w-9" />
          <span className="neon-text text-xl font-extrabold tracking-tight">NET VOUCHER</span>
        </div>
        <nav className="order-3 flex w-full gap-1 overflow-x-auto sm:order-none sm:w-auto">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                `whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition ${isActive ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white'}`
              }
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          <div className="text-right leading-tight">
            <div className="text-xs text-slate-400">{me?.displayName}</div>
            <div className="num font-bold text-cyan-300">{fmtVoucher(me?.balanceX100)} voucher</div>
          </div>
          <button type="button" onClick={doLogout} className="rounded-lg border border-white/15 px-3 py-2 text-sm text-slate-300 hover:bg-white/10">
            Đăng xuất
          </button>
        </div>
      </header>
      {me && !me.nameConfirmed && (
        <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
          Tài khoản của bạn chưa được xác nhận tên trên hệ thống voucher. Voucher vẫn được cộng đầy đủ mỗi lần nạp; quầy sẽ xác nhận
          tên sau, khi đó bạn đăng nhập được bằng tên tài khoản FNet ở mọi máy.
        </div>
      )}
      <main className="flex-1 pb-10">
        <Outlet />
      </main>
    </div>
  );
}
