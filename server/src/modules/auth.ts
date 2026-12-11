import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Actor, Ctx } from '../context.ts';
import { one, run, type DB } from '../db/connection.ts';
import { forbidden, tooMany, unauthorized } from '../lib/errors.ts';
import { nowVN } from '../lib/time.ts';
import { getSettings } from './settings.ts';

export const PLAYER_COOKIE = 'nv_player';
export const STAFF_COOKIE = 'nv_staff';

/**
 * Không tự đăng xuất khi không thao tác, cho cả người chơi lẫn nhân viên / admin (chủ quán chốt 11/12/2026):
 * máy trạm được reset về image gốc sau mỗi lượt chơi, và cookie là cookie phiên nên đóng Chrome là mất.
 * Phiên chỉ hết hạn sau 24 giờ để dọn dữ liệu cũ — quán không mở qua 0h nên không ảnh hưởng ca làm.
 */
const SESSION_MAX_MS = 24 * 60 * 60_000;

export interface PlayerRecord {
  id: number;
  username: string;
  display_name: string;
  password_hash: string | null;
  must_change_password: number;
  status: 'ACTIVE' | 'LOCKED';
  balance_x100: number;
  lifetime_topup_vnd: number;
  lifetime_vouchers_x100: number;
}

export interface StaffRecord {
  id: number;
  username: string;
  display_name: string;
  password_hash: string;
  role: 'ADMIN' | 'STAFF';
  must_change_password: number;
  is_active: number;
}

declare module 'fastify' {
  interface FastifyRequest {
    player?: PlayerRecord;
    staff?: StaffRecord;
  }
}

type AccountType = 'PLAYER' | 'STAFF';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export function createSession(db: DB, type: AccountType, accountId: number, req: FastifyRequest, reply: FastifyReply): void {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  // Máy trạm reset là mất cookie nên phiên cũ không bao giờ được dùng lại: dọn các phiên đã hết hạn.
  run(db, 'DELETE FROM sessions WHERE expires_ms < :now', { now });
  run(
    db,
    `INSERT INTO sessions(id, account_type, account_id, created_at, last_seen_ms, expires_ms, ip, user_agent)
     VALUES (:id, :type, :accountId, :at, :now, :exp, :ip, :ua)`,
    {
      id: hashToken(token),
      type,
      accountId,
      at: nowVN(),
      now,
      exp: now + SESSION_MAX_MS,
      ip: req.ip,
      ua: String(req.headers['user-agent'] ?? '').slice(0, 300),
    },
  );
  // Cookie phiên (không maxAge): đóng trình duyệt là mất.
  reply.setCookie(type === 'PLAYER' ? PLAYER_COOKIE : STAFF_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'strict' });
}

export function destroySession(db: DB, type: AccountType, req: FastifyRequest, reply: FastifyReply): void {
  const name = type === 'PLAYER' ? PLAYER_COOKIE : STAFF_COOKIE;
  const token = req.cookies[name];
  if (token) run(db, 'DELETE FROM sessions WHERE id = :id', { id: hashToken(token) });
  reply.clearCookie(name, { path: '/' });
}

/** Đăng xuất mọi phiên của một tài khoản (trừ phiên hiện tại nếu truyền vào). */
export function destroyAllSessions(db: DB, type: AccountType, accountId: number, exceptReq?: FastifyRequest): void {
  const keepToken = exceptReq?.cookies[type === 'PLAYER' ? PLAYER_COOKIE : STAFF_COOKIE];
  run(db, 'DELETE FROM sessions WHERE account_type = :type AND account_id = :id AND id <> :keep', {
    type,
    id: accountId,
    keep: keepToken ? hashToken(keepToken) : '',
  });
}

function resolveSession(db: DB, type: AccountType, req: FastifyRequest): number | null {
  const token = req.cookies[type === 'PLAYER' ? PLAYER_COOKIE : STAFF_COOKIE];
  if (!token) return null;
  const id = hashToken(token);
  const s = one<{ account_id: number; expires_ms: number }>(
    db,
    'SELECT account_id, expires_ms FROM sessions WHERE id = :id AND account_type = :type',
    { id, type },
  );
  if (!s) return null;
  if (Date.now() > s.expires_ms) {
    run(db, 'DELETE FROM sessions WHERE id = :id', { id });
    return null;
  }
  return s.account_id;
}

export function playerActor(req: FastifyRequest): Actor {
  return { type: 'PLAYER', id: req.player!.id, name: req.player!.username, ip: req.ip };
}

export function staffActor(req: FastifyRequest): Actor {
  return { type: 'STAFF', id: req.staff!.id, name: req.staff!.display_name, ip: req.ip };
}

export function mustChangePlayerPassword(p: PlayerRecord, forcePasswordChange: boolean): boolean {
  return forcePasswordChange && p.must_change_password === 1;
}

/**
 * preHandler cho API người chơi. Mặc định chặn khi người chơi chưa đổi mật khẩu bắt buộc
 * (trừ các API đổi mật khẩu / xem thông tin / đăng xuất).
 */
export function requirePlayer(ctx: Ctx, opts: { allowMustChange?: boolean } = {}) {
  return async (req: FastifyRequest) => {
    const id = resolveSession(ctx.db, 'PLAYER', req);
    if (!id) throw unauthorized('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.', 'SESSION_EXPIRED');
    const p = one<PlayerRecord>(ctx.db, 'SELECT * FROM players WHERE id = :id', { id });
    if (!p) throw unauthorized();
    if (p.status === 'LOCKED') {
      destroyAllSessions(ctx.db, 'PLAYER', p.id);
      throw forbidden('Tài khoản đang bị khóa, vui lòng liên hệ quầy.', 'ACCOUNT_LOCKED');
    }
    req.player = p;
    if (!opts.allowMustChange && mustChangePlayerPassword(p, getSettings(ctx.db).forcePasswordChange)) {
      throw forbidden('Bạn cần đổi mật khẩu trước khi tiếp tục.', 'PASSWORD_CHANGE_REQUIRED');
    }
  };
}

/** preHandler cho khu quản lý. roles: những vai trò được phép; mặc định cả ADMIN và STAFF. */
export function requireStaff(ctx: Ctx, roles: Array<'ADMIN' | 'STAFF'> = ['ADMIN', 'STAFF'], opts: { allowMustChange?: boolean } = {}) {
  return async (req: FastifyRequest) => {
    const id = resolveSession(ctx.db, 'STAFF', req);
    if (!id) throw unauthorized('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.', 'SESSION_EXPIRED');
    const s = one<StaffRecord>(ctx.db, 'SELECT * FROM staff_accounts WHERE id = :id', { id });
    if (!s || !s.is_active) throw unauthorized('Tài khoản không còn hoạt động.');
    req.staff = s;
    if (!opts.allowMustChange && s.must_change_password === 1) {
      throw forbidden('Bạn cần đổi mật khẩu trước khi tiếp tục.', 'PASSWORD_CHANGE_REQUIRED');
    }
    if (!roles.includes(s.role)) throw forbidden();
  };
}

/** Chặn dò mật khẩu: theo tài khoản (5 lần sai / 5 phút) và theo IP (20 lần sai / 10 phút). Lưu trong bộ nhớ. */
export class LoginLimiter {
  private failures = new Map<string, number[]>();

  private recent(key: string, windowMs: number): number[] {
    const now = Date.now();
    const list = (this.failures.get(key) ?? []).filter((t) => now - t < windowMs);
    this.failures.set(key, list);
    return list;
  }

  check(kind: AccountType, username: string, ip: string): void {
    if (this.recent(`${kind}:u:${username}`, 5 * 60_000).length >= 5) {
      throw tooMany('Bạn nhập sai quá nhiều lần. Vui lòng thử lại sau 5 phút.');
    }
    if (this.recent(`ip:${ip}`, 10 * 60_000).length >= 20) {
      throw tooMany('Máy này nhập sai quá nhiều lần. Vui lòng thử lại sau 10 phút.');
    }
  }

  fail(kind: AccountType, username: string, ip: string): void {
    const now = Date.now();
    for (const key of [`${kind}:u:${username}`, `ip:${ip}`]) {
      this.failures.set(key, [...(this.failures.get(key) ?? []), now]);
    }
  }

  success(kind: AccountType, username: string): void {
    this.failures.delete(`${kind}:u:${username}`);
  }
}

export function isLocalRequest(req: FastifyRequest): boolean {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip);
}
