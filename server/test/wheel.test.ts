import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../src/context.ts';
import { one } from '../src/db/connection.ts';
import { DEFAULT_WHEEL_PRIZES } from '../src/modules/settings.ts';
import { pickPrize } from '../src/modules/wheel.ts';
import { buildTestApp } from './helpers.ts';

let app: FastifyInstance;
let ctx: Ctx;
let admin = '';
let player = '';
let playerId = 0;

async function call(method: 'GET' | 'POST' | 'PUT', url: string, opts: { staff?: string; player?: string; body?: object } = {}) {
  const cookies: Record<string, string> = {};
  if (opts.staff) cookies.nv_staff = opts.staff;
  if (opts.player) cookies.nv_player = opts.player;
  const res = await app.inject({ method, url, cookies, payload: opts.body });
  return { status: res.statusCode, body: res.json() };
}

const balance = () => one<{ b: number }>(ctx.db, 'SELECT balance_x100 AS b FROM players WHERE id = :id', { id: playerId })!.b;

before(async () => {
  ({ app, ctx } = await buildTestApp());
  const setup = await app.inject({
    method: 'POST',
    url: '/api/admin/setup',
    payload: { username: 'chuquan', displayName: 'Chủ quán', password: 'matkhau123' },
  });
  admin = setup.cookies.find((c) => c.name === 'nv_staff')!.value;
  const created = await call('POST', '/api/admin/players', { staff: admin, body: { username: 'quaythu' } });
  playerId = created.body.id;
  await call('POST', `/api/admin/players/${playerId}/adjust`, { staff: admin, body: { deltaX100: 1200, note: 'Thử vòng quay' } });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'quaythu', password: '1' } });
  player = login.cookies.find((c) => c.name === 'nv_player')!.value;
  await call('POST', '/api/me/password', { player, body: { newPassword: 'pass1234' } });
});
after(async () => {
  await app.close();
});

describe('Vòng quay may mắn', () => {
  it('chọn ô đúng theo trọng số', () => {
    const prizes = [
      { id: 'a', label: 'A', kind: 'NONE' as const, valueVnd: 0, weight: 3 },
      { id: 'b', label: 'B', kind: 'ITEM' as const, valueVnd: 1, weight: 0 },
      { id: 'c', label: 'C', kind: 'CREDIT' as const, valueVnd: 2, weight: 1 },
    ];
    assert.deepEqual([0, 1, 2, 3].map((r) => pickPrize(prizes, () => r).id), ['a', 'a', 'a', 'c']);
  });

  it('mặc định: 5 voucher/lượt, chi phí kỳ vọng thấp hơn giá trị 5 voucher ở cửa hàng', () => {
    const total = DEFAULT_WHEEL_PRIZES.reduce((s, p) => s + p.weight, 0);
    const ev = DEFAULT_WHEEL_PRIZES.reduce((s, p) => s + p.valueVnd * p.weight, 0) / total;
    assert.equal(Math.round(ev), 2620);
  });

  it('khách thấy tên các ô nhưng không thấy tỉ lệ và giá vốn', async () => {
    const r = await call('GET', '/api/wheel', { player });
    assert.equal(r.status, 200);
    assert.equal(r.body.enabled, true);
    assert.equal(r.body.costX100, 500);
    assert.equal(r.body.prizes.length, 6);
    assert.equal(r.body.prizes[0].weight, undefined);
    assert.equal(r.body.prizes[0].valueVnd, undefined);
  });

  it('quay: trừ 5 voucher, ghi lượt quay và nhật ký voucher', async () => {
    const r = await call('POST', '/api/wheel/spin', { player });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.code, /^VQ-\d{6}$/);
    assert.equal(balance(), 700);
    assert.equal(r.body.status, r.body.prizeKind === 'NONE' ? 'NONE' : 'PENDING');
    const l = one<{ type: string; delta_x100: number; note: string }>(ctx.db, 'SELECT type, delta_x100, note FROM voucher_ledger ORDER BY id DESC LIMIT 1')!;
    assert.equal(l.type, 'REDEEM');
    assert.equal(l.delta_x100, -500);
    assert.ok(l.note.includes(r.body.code));
  });

  it('không đủ voucher thì không quay được, không trừ gì', async () => {
    await call('POST', '/api/wheel/spin', { player }); // còn 2
    const r = await call('POST', '/api/wheel/spin', { player });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'INSUFFICIENT_BALANCE');
    assert.equal(balance(), 200);
  });

  it('quầy trao quà trúng; không trao lại được lần hai', async () => {
    // Ép trúng quà: chỉ để một ô có tỉ lệ.
    const prizes = DEFAULT_WHEEL_PRIZES.map((p) => ({ ...p, weight: p.id === 'sting' ? 1 : 0 }));
    assert.equal((await call('PUT', '/api/admin/settings', { staff: admin, body: { wheelPrizes: prizes } })).status, 200);
    await call('POST', `/api/admin/players/${playerId}/adjust`, { staff: admin, body: { deltaX100: 500, note: 'Thêm lượt' } });
    const spin = await call('POST', '/api/wheel/spin', { player });
    assert.equal(spin.body.prizeLabel, 'Sting vàng');
    assert.equal(spin.body.status, 'PENDING');

    const count = await call('GET', '/api/admin/redemptions/pending-count', { staff: admin });
    assert.ok(count.body.spins >= 1);
    const pending = await call('GET', '/api/admin/wheel/spins?status=PENDING', { staff: admin });
    assert.ok(pending.body.items.some((s: { id: number }) => s.id === spin.body.id));

    const ok = await call('POST', `/api/admin/wheel/spins/${spin.body.id}/fulfill`, { staff: admin });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.status, 'FULFILLED');
    const again = await call('POST', `/api/admin/wheel/spins/${spin.body.id}/fulfill`, { staff: admin });
    assert.equal(again.status, 409);

    const stats = await call('GET', '/api/admin/wheel/stats', { staff: admin });
    assert.equal(stats.body.spins, 3);
    assert.equal(stats.body.spentX100, 1500);
  });

  it('thưởng tiền không bấm "Đã trao" tay được, chỉ tự xác nhận từ FNet', async () => {
    const prizes = DEFAULT_WHEEL_PRIZES.map((p) => ({ ...p, weight: p.id === 'credit-5k' ? 1 : 0 }));
    await call('PUT', '/api/admin/settings', { staff: admin, body: { wheelPrizes: prizes } });
    await call('POST', `/api/admin/players/${playerId}/adjust`, { staff: admin, body: { deltaX100: 500, note: 'Thêm lượt' } });
    const spin = await call('POST', '/api/wheel/spin', { player });
    assert.equal(spin.body.prizeKind, 'CREDIT');
    const r = await call('POST', `/api/admin/wheel/spins/${spin.body.id}/fulfill`, { staff: admin });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'CREDIT_AUTO_ONLY');
    const pending = await call('GET', '/api/admin/wheel/spins?status=PENDING', { staff: admin });
    assert.ok(pending.body.items.some((s: { id: number }) => s.id === spin.body.id));
  });

  it('tắt vòng quay thì khách không quay được', async () => {
    await call('PUT', '/api/admin/settings', { staff: admin, body: { wheelEnabled: false } });
    await call('POST', `/api/admin/players/${playerId}/adjust`, { staff: admin, body: { deltaX100: 500, note: 'Thêm lượt' } });
    const r = await call('POST', '/api/wheel/spin', { player });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'WHEEL_CLOSED');
  });

  it('cài đặt sai bị từ chối: tất cả tỉ lệ bằng 0', async () => {
    const prizes = DEFAULT_WHEEL_PRIZES.map((p) => ({ ...p, weight: 0 }));
    const r = await call('PUT', '/api/admin/settings', { staff: admin, body: { wheelPrizes: prizes } });
    assert.equal(r.status, 400);
  });
});
