/**
 * Thời hạn phiên đăng nhập (chủ quán chốt 11/12/2026): không tự đăng xuất khi không thao tác, cho cả
 * người chơi lẫn nhân viên / admin. Cookie là cookie phiên; phiên chỉ hết hạn sau 24 giờ để dọn dữ liệu cũ.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../src/context.ts';
import { one, run } from '../src/db/connection.ts';
import { buildTestApp } from './helpers.ts';

let app: FastifyInstance;
let ctx: Ctx;
let admin = '';
let player = '';

const MIN = 60_000;

/** Giả lập "đã đăng nhập từ `ms` trước và không thao tác gì từ đó". */
function loggedInAgo(type: 'PLAYER' | 'STAFF', ms: number) {
  const t = Date.now() - ms;
  run(ctx.db, 'UPDATE sessions SET last_seen_ms = :t, expires_ms = :t + 86400000 WHERE account_type = :type', { t, type });
}

before(async () => {
  ({ app, ctx } = await buildTestApp());
  const setup = await app.inject({
    method: 'POST',
    url: '/api/admin/setup',
    payload: { username: 'chuquan', displayName: 'Chủ quán', password: 'matkhau123' },
  });
  admin = setup.cookies.find((c) => c.name === 'nv_staff')!.value;
  const created = await app.inject({ method: 'POST', url: '/api/admin/players', cookies: { nv_staff: admin }, payload: { username: 'NAI' } });
  assert.equal(created.statusCode, 200, created.body);
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'nai', password: '1' } });
  assert.equal(login.statusCode, 200, login.body);
  player = login.cookies.find((c) => c.name === 'nv_player')!.value;
});
after(async () => {
  await app.close();
});

describe('Thời hạn phiên đăng nhập', () => {
  it('người chơi không thao tác 3 tiếng vẫn còn đăng nhập', async () => {
    loggedInAgo('PLAYER', 3 * 60 * MIN);
    const r = await app.inject({ method: 'GET', url: '/api/me', cookies: { nv_player: player } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().username, 'NAI');
  });

  it('cookie người chơi là cookie phiên (đóng Chrome hoặc reset máy là mất)', async () => {
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'nai', password: '1' } });
    const c = login.cookies.find((x) => x.name === 'nv_player')!;
    assert.equal(c.maxAge, undefined);
    assert.equal(c.expires, undefined);
  });

  it('admin / nhân viên không thao tác 3 tiếng vẫn còn đăng nhập', async () => {
    loggedInAgo('STAFF', 3 * 60 * MIN);
    assert.equal((await app.inject({ method: 'GET', url: '/api/admin/me', cookies: { nv_staff: admin } })).statusCode, 200);
  });

  it('cả ngày làm việc (16 tiếng) vẫn còn đăng nhập; quá 24 giờ thì phiên hết hạn', async () => {
    loggedInAgo('STAFF', 16 * 60 * MIN);
    assert.equal((await app.inject({ method: 'GET', url: '/api/admin/me', cookies: { nv_staff: admin } })).statusCode, 200);
    loggedInAgo('STAFF', 25 * 60 * MIN);
    assert.equal((await app.inject({ method: 'GET', url: '/api/admin/me', cookies: { nv_staff: admin } })).statusCode, 401);
  });

  it('đăng nhập mới thì các phiên đã hết hạn được dọn khỏi CSDL', async () => {
    loggedInAgo('PLAYER', 25 * 60 * MIN);
    await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'nai', password: '1' } });
    const expired = one<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM sessions WHERE expires_ms < :now', { now: Date.now() })!.n;
    assert.equal(expired, 0);
  });
});
