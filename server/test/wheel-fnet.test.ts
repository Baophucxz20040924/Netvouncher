import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { SYSTEM_ACTOR, type Ctx } from '../src/context.ts';
import { one } from '../src/db/connection.ts';
import { getState, pollOnce } from '../src/fnet/sync.ts';
import { DEFAULT_WHEEL_PRIZES, updateSettings } from '../src/modules/settings.ts';
import { codesInNote } from '../src/modules/fnet-gifts.ts';
import { getSpin, spinWheel } from '../src/modules/wheel.ts';
import { buildTestApp, FakeFnet } from './helpers.ts';

const fnet = new FakeFnet();
let app: FastifyInstance;
let ctx: Ctx;

const D = '2026-12-22'; // thứ Ba
const playerOf = (fnetUserId: number) =>
  one<{ player_id: number }>(ctx.db, 'SELECT player_id FROM fnet_users WHERE fnet_user_id = :id', { id: fnetUserId })!.player_id;
const spinRow = (code: string) =>
  one<{ status: string; fnet_voucher_id: number | null }>(ctx.db, 'SELECT status, fnet_voucher_id FROM wheel_spins WHERE code = :code', { code })!;
const audits = (action: string) => one<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM audit_logs WHERE action = :a', { a: action })!.n;

/** Chỉ để một ô có tỉ lệ để kết quả quay xác định. */
function only(id: string) {
  updateSettings(ctx.db, { wheelPrizes: DEFAULT_WHEEL_PRIZES.map((p) => ({ ...p, weight: p.id === id ? 1 : 0 })) }, null);
}

before(async () => {
  fnet.gift(300, 2000, 'VQ-000001', D, '08:00:00'); // tặng tiền cũ trước khi chạy: không xét
  ({ app, ctx } = await buildTestApp({ fnet }));
  await pollOnce(ctx, fnet); // ghi nhớ vị trí
  fnet.pay(201, D, '10:00:00', 600000);
  fnet.pay(202, D, '10:01:00', 100000);
  await pollOnce(ctx, fnet);
});
after(async () => {
  await app.close();
});

describe('Tự xác nhận thưởng tiền vòng quay từ ghi chú "Quản lý tặng tiền"', () => {
  it('đọc mã VQ trong ghi chú với nhiều cách gõ', () => {
    assert.deepEqual(codesInNote('VQ-000012'), ['VQ-000012']);
    assert.deepEqual(codesInNote('thuong vq 12, VQ13'), ['VQ-000012', 'VQ-000013']);
    assert.deepEqual(codesInNote('tặng sinh nhật'), []);
  });

  it('lần đọc đầu không xét các lần tặng cũ', () => {
    assert.ok(getState(ctx.db, 'gift_cursor'));
    assert.equal(audits('FNET_GIFT_MISMATCH'), 0);
  });

  it('tặng đúng người, đúng tiền, ghi chú mã VQ: tự chuyển Đã trao', async () => {
    only('credit-5k');
    const s = spinWheel(ctx.db, playerOf(201), SYSTEM_ACTOR);
    assert.equal(s.status, 'PENDING');
    const g = fnet.gift(201, 5000, s.code);
    await pollOnce(ctx, fnet);
    assert.equal(spinRow(s.code).status, 'FULFILLED');
    assert.equal(spinRow(s.code).fnet_voucher_id, g.voucherId);
  });

  it('một lần tặng cho hai mã: tổng tiền phải bằng tổng thưởng', async () => {
    only('credit-2k');
    const a = spinWheel(ctx.db, playerOf(201), SYSTEM_ACTOR);
    const b = spinWheel(ctx.db, playerOf(201), SYSTEM_ACTOR);
    fnet.gift(201, 4000, `${a.code} ${b.code}`);
    await pollOnce(ctx, fnet);
    assert.equal(spinRow(a.code).status, 'FULFILLED');
    assert.equal(spinRow(b.code).status, 'FULFILLED');
  });

  const given = (code: string) =>
    one<{ n: number }>(
      ctx.db,
      'SELECT COALESCE(SUM(g.amount_vnd), 0) AS n FROM wheel_spin_gifts g JOIN wheel_spins w ON w.id = g.spin_id WHERE w.code = :code',
      { code },
    )!.n;
  const lastIssue = () =>
    one<{ details: string }>(ctx.db, `SELECT details FROM audit_logs WHERE action = 'FNET_GIFT_MISMATCH' ORDER BY id DESC LIMIT 1`)!.details;

  it('tặng thiếu: ghi nhận số đã tặng, vẫn chờ trao, không báo lỗi', async () => {
    only('credit-10k');
    const s = spinWheel(ctx.db, playerOf(201), SYSTEM_ACTOR);
    const before = audits('FNET_GIFT_MISMATCH');
    fnet.gift(201, 3000, s.code);
    await pollOnce(ctx, fnet);
    assert.equal(spinRow(s.code).status, 'PENDING');
    assert.equal(given(s.code), 3000);
    assert.equal(audits('FNET_GIFT_MISMATCH'), before);
    assert.equal(audits('WHEEL_GIFT_PARTIAL') >= 1, true);
  });

  it('tặng thiếu rồi tặng thêm nhiều lần: đủ thì tự chuyển Đã trao', async () => {
    only('credit-10k');
    const s = spinWheel(ctx.db, playerOf(201), SYSTEM_ACTOR);
    fnet.gift(201, 5000, s.code);
    await pollOnce(ctx, fnet);
    fnet.gift(201, 2000, s.code);
    await pollOnce(ctx, fnet);
    assert.equal(spinRow(s.code).status, 'PENDING');
    assert.equal(given(s.code), 7000);
    const last = fnet.gift(201, 3000, s.code);
    await pollOnce(ctx, fnet);
    assert.equal(spinRow(s.code).status, 'FULFILLED');
    assert.equal(spinRow(s.code).fnet_voucher_id, last.voucherId); // gắn với lần tặng làm đủ
    assert.equal(given(s.code), 10000);
  });

  it('tặng dư một lần: chuyển Đã trao và báo dư bao nhiêu', async () => {
    only('credit-2k');
    const s = spinWheel(ctx.db, playerOf(201), SYSTEM_ACTOR);
    const before = audits('FNET_GIFT_MISMATCH');
    fnet.gift(201, 5000, s.code);
    await pollOnce(ctx, fnet);
    assert.equal(spinRow(s.code).status, 'FULFILLED');
    assert.equal(audits('FNET_GIFT_MISMATCH'), before + 1);
    assert.ok(lastIssue().includes('dư 3.000đ'), lastIssue());
  });

  it('tặng thiếu rồi tặng thêm quá tay: chuyển Đã trao và báo dư', async () => {
    only('credit-5k');
    const s = spinWheel(ctx.db, playerOf(201), SYSTEM_ACTOR);
    fnet.gift(201, 2000, s.code);
    fnet.gift(201, 5000, s.code);
    await pollOnce(ctx, fnet);
    assert.equal(spinRow(s.code).status, 'FULFILLED');
    assert.equal(given(s.code), 7000);
    assert.ok(lastIssue().includes('dư 2.000đ'), lastIssue());
  });

  it('tặng thêm sau khi đã trao đủ: báo "đã được trao trước đó" và số dư', async () => {
    only('credit-5k');
    const s = spinWheel(ctx.db, playerOf(201), SYSTEM_ACTOR);
    const first = fnet.gift(201, 5000, s.code);
    await pollOnce(ctx, fnet);
    const before = audits('FNET_GIFT_MISMATCH');
    fnet.gift(201, 5000, s.code);
    await pollOnce(ctx, fnet);
    assert.equal(spinRow(s.code).status, 'FULFILLED');
    assert.equal(spinRow(s.code).fnet_voucher_id, first.voucherId); // vẫn gắn với lần tặng làm đủ
    assert.equal(audits('FNET_GIFT_MISMATCH'), before + 1);
    assert.ok(lastIssue().includes('đã được trao trước đó'));
    assert.ok(lastIssue().includes('dư 5.000đ'), lastIssue());
  });

  it('tặng nhầm tài khoản khác: không cộng vào mã, vẫn chờ trao', async () => {
    only('credit-2k');
    const s = spinWheel(ctx.db, playerOf(201), SYSTEM_ACTOR);
    const before = audits('FNET_GIFT_MISMATCH');
    fnet.gift(202, 2000, s.code);
    await pollOnce(ctx, fnet);
    assert.equal(spinRow(s.code).status, 'PENDING');
    assert.equal(given(s.code), 0);
    assert.equal(audits('FNET_GIFT_MISMATCH'), before + 1);
    assert.ok(lastIssue().includes('không thuộc tài khoản'));
  });

  it('một lần tặng cho hai mã sai tổng: không ghi nhận gì, báo để tặng riêng từng mã', async () => {
    only('credit-2k');
    const a = spinWheel(ctx.db, playerOf(201), SYSTEM_ACTOR);
    const b = spinWheel(ctx.db, playerOf(201), SYSTEM_ACTOR);
    fnet.gift(201, 3000, `${a.code} ${b.code}`);
    await pollOnce(ctx, fnet);
    assert.equal(spinRow(a.code).status, 'PENDING');
    assert.equal(given(a.code) + given(b.code), 0);
    assert.ok(lastIssue().includes('tặng riêng từng mã'));
  });

  it('mã của quà tại quầy (không phải tiền): không tự xác nhận', async () => {
    only('sting');
    const s = spinWheel(ctx.db, playerOf(202), SYSTEM_ACTOR);
    fnet.gift(202, 9000, s.code);
    await pollOnce(ctx, fnet);
    assert.equal(spinRow(s.code).status, 'PENDING');
    assert.equal(given(s.code), 0);
  });

  it('tặng tiền không có mã VQ (ví dụ x2 thứ Hai) thì bỏ qua, không ghi nhật ký', async () => {
    const before = audits('FNET_GIFT_MISMATCH');
    fnet.gift(202, 20000, 'khuyen mai');
    await pollOnce(ctx, fnet);
    assert.equal(audits('FNET_GIFT_MISMATCH'), before);
  });

  it('trang quầy thấy số đã tặng của từng lượt', async () => {
    only('credit-10k');
    const s = spinWheel(ctx.db, playerOf(201), SYSTEM_ACTOR);
    fnet.gift(201, 4000, s.code);
    await pollOnce(ctx, fnet);
    assert.equal(getSpin(ctx.db, s.id).givenVnd, 4000);
  });
});

describe('Trang quầy: danh sách ghi chú không khớp', () => {
  it('trả về lý do và mã của các lần tặng không khớp', async () => {
    const setup = await app.inject({
      method: 'POST',
      url: '/api/admin/setup',
      payload: { username: 'chuquan', displayName: 'Chủ quán', password: 'matkhau123' },
    });
    const admin = setup.cookies.find((c) => c.name === 'nv_staff')!.value;
    const res = await app.inject({ method: 'GET', url: '/api/admin/wheel/issues', cookies: { nv_staff: admin } });
    assert.equal(res.statusCode, 200);
    const items = res.json().items as Array<{ codes: string[]; reason: string }>;
    assert.ok(items.length >= 2);
    assert.ok(items.some((i) => i.reason.includes('không thuộc tài khoản')));

    // Quầy thấy UserId FNet của khách, và mã lượt trúng mới nhất để phát âm báo.
    const spins = await app.inject({ method: 'GET', url: '/api/admin/wheel/spins?status=PENDING', cookies: { nv_staff: admin } });
    const row = (spins.json().items as Array<{ playerId: number; fnetUserIds: string | null; id: number }>).find((s) => s.playerId === playerOf(201))!;
    assert.equal(row.fnetUserIds, '201');
    const count = await app.inject({ method: 'GET', url: '/api/admin/redemptions/pending-count', cookies: { nv_staff: admin } });
    const maxPending = one<{ n: number }>(ctx.db, `SELECT MAX(id) AS n FROM wheel_spins WHERE status = 'PENDING'`)!.n;
    assert.equal(count.json().lastSpinId, maxPending);
  });
});
