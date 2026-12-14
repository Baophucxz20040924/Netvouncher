import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { SYSTEM_ACTOR, type Ctx } from '../src/context.ts';
import { one, run } from '../src/db/connection.ts';
import { pollOnce } from '../src/fnet/sync.ts';
import { updateSettings } from '../src/modules/settings.ts';
import { codesInNote } from '../src/modules/fnet-gifts.ts';
import { createRedemption, fulfillRedemption, getRedemption, rejectRedemption } from '../src/modules/redemptions.ts';
import { buildTestApp, FakeFnet } from './helpers.ts';

const fnet = new FakeFnet();
let app: FastifyInstance;
let ctx: Ctx;
let hours10k: number;
let drink: number;

const D = '2026-12-22'; // thứ Ba
const playerOf = (fnetUserId: number) =>
  one<{ player_id: number }>(ctx.db, 'SELECT player_id FROM fnet_users WHERE fnet_user_id = :id', { id: fnetUserId })!.player_id;
const mismatches = () => one<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'FNET_GIFT_MISMATCH'`)!.n;
const lastIssue = () =>
  one<{ details: string }>(ctx.db, `SELECT details FROM audit_logs WHERE action = 'FNET_GIFT_MISMATCH' ORDER BY id DESC LIMIT 1`)!.details;
const addItem = (name: string, category: string, creditVnd: number) =>
  Number(
    run(
      ctx.db,
      `INSERT INTO shop_items(name, category, price_x100, stock, created_at, updated_at, credit_vnd)
       VALUES (:name, :category, 500, NULL, '2026-12-01 00:00:00', '2026-12-01 00:00:00', :credit)`,
      { name, category, credit: creditVnd },
    ).lastInsertRowid,
  );
const order = (fnetUserId: number, itemId: number, qty = 1) => createRedemption(ctx.db, playerOf(fnetUserId), itemId, qty, SYSTEM_ACTOR);

before(async () => {
  ({ app, ctx } = await buildTestApp({ fnet }));
  await pollOnce(ctx, fnet); // ghi nhớ vị trí
  fnet.pay(301, D, '10:00:00', 600000);
  fnet.pay(302, D, '10:01:00', 300000);
  await pollOnce(ctx, fnet);
  updateSettings(ctx.db, { maxPendingRedemptions: 20 }, null);
  hours10k = addItem('10k', 'Giờ chơi', 10000);
  drink = addItem('Sting vàng', 'Đồ uống', 0);
});
after(async () => {
  await app.close();
});

describe('Quà giờ chơi: tự xác nhận từ ghi chú "Quản lý tặng tiền" có mã DV', () => {
  it('đọc mã DV và VQ trong cùng ghi chú', () => {
    assert.deepEqual(codesInNote('dv 15, VQ-000002'), ['DV-000015', 'VQ-000002']);
  });

  it('đặt đơn giờ chơi lưu số tiền phải tặng theo số lượng', () => {
    const r = order(301, hours10k, 2);
    assert.equal(r.creditVnd, 20000);
    assert.equal(r.givenVnd, 0);
  });

  it('không bấm "Đã giao" tay được, quà thường vẫn bấm được', () => {
    const r = order(301, hours10k);
    assert.throws(() => fulfillRedemption(ctx.db, r.id, SYSTEM_ACTOR), (e: { code?: string }) => e.code === 'CREDIT_AUTO_ONLY');
    const d = order(301, drink);
    assert.equal(fulfillRedemption(ctx.db, d.id, SYSTEM_ACTOR).status, 'FULFILLED');
  });

  it('tặng đủ một lần: tự chuyển Đã giao', async () => {
    const r = order(301, hours10k);
    const g = fnet.gift(301, 10000, r.code);
    await pollOnce(ctx, fnet);
    const v = getRedemption(ctx.db, r.id);
    assert.equal(v.status, 'FULFILLED');
    assert.equal(v.fnetVoucherId, g.voucherId);
    assert.equal(v.fnetUserIds, '301');
  });

  it('tặng thiếu rồi tặng thêm: đủ thì tự chuyển Đã giao', async () => {
    const r = order(301, hours10k);
    fnet.gift(301, 4000, r.code);
    await pollOnce(ctx, fnet);
    assert.equal(getRedemption(ctx.db, r.id).status, 'PENDING');
    assert.equal(getRedemption(ctx.db, r.id).givenVnd, 4000);
    fnet.gift(301, 6000, r.code);
    await pollOnce(ctx, fnet);
    assert.equal(getRedemption(ctx.db, r.id).status, 'FULFILLED');
  });

  it('tặng dư: chuyển Đã giao và báo dư', async () => {
    const r = order(301, hours10k);
    fnet.gift(301, 15000, r.code);
    await pollOnce(ctx, fnet);
    assert.equal(getRedemption(ctx.db, r.id).status, 'FULFILLED');
    assert.ok(lastIssue().includes('dư 5.000đ'), lastIssue());
  });

  it('tặng nhầm tài khoản: không ghi nhận, vẫn chờ', async () => {
    const r = order(301, hours10k);
    const before = mismatches();
    fnet.gift(302, 10000, r.code);
    await pollOnce(ctx, fnet);
    assert.equal(getRedemption(ctx.db, r.id).status, 'PENDING');
    assert.equal(getRedemption(ctx.db, r.id).givenVnd, 0);
    assert.equal(mismatches(), before + 1);
  });

  it('mã của quà thường (nước): không tự xác nhận', async () => {
    const r = order(302, drink);
    fnet.gift(302, 9000, r.code);
    await pollOnce(ctx, fnet);
    assert.equal(getRedemption(ctx.db, r.id).status, 'PENDING');
    assert.ok(lastIssue().includes('không phải quà giờ chơi'));
  });

  it('đơn đã tặng một phần thì không từ chối được; đơn chưa tặng thì từ chối bình thường', async () => {
    const partly = order(301, hours10k);
    fnet.gift(301, 3000, partly.code);
    await pollOnce(ctx, fnet);
    assert.throws(() => rejectRedemption(ctx.db, partly.id, 'thử', SYSTEM_ACTOR), (e: { code?: string }) => e.code === 'REDEMPTION_PARTLY_GIVEN');
    const fresh = order(301, hours10k);
    assert.equal(rejectRedemption(ctx.db, fresh.id, 'đặt nhầm', SYSTEM_ACTOR).status, 'REJECTED');
  });

  it('tặng cho đơn đã bị từ chối: báo để quầy kiểm tra', async () => {
    const r = order(301, hours10k);
    rejectRedemption(ctx.db, r.id, 'đặt nhầm', SYSTEM_ACTOR);
    fnet.gift(301, 10000, r.code);
    await pollOnce(ctx, fnet);
    assert.equal(getRedemption(ctx.db, r.id).status, 'REJECTED');
    assert.ok(lastIssue().includes('đã bị hủy hoặc từ chối'));
  });
});

describe('Điền sẵn số tiền cho quà "Giờ chơi" khi nâng cấp', () => {
  it('món tên "10k" trong nhóm Giờ chơi được điền 10.000đ, món khác giữ 0', () => {
    // Chạy lại đúng câu UPDATE của migration trên vài món mẫu.
    const a = addItem('20K', 'Giờ chơi', 0);
    const b = addItem('Giờ chơi 1 tiếng', 'Giờ chơi', 0);
    const c = addItem('5k', 'Đồ ăn', 0);
    run(
      ctx.db,
      `UPDATE shop_items SET credit_vnd = CAST(rtrim(trim(name), 'kK') AS INTEGER) * 1000
       WHERE category = 'Giờ chơi' AND trim(name) GLOB '[0-9]*[kK]' AND rtrim(trim(name), 'kK') NOT GLOB '*[^0-9]*'`,
    );
    const credit = (id: number) => one<{ c: number }>(ctx.db, 'SELECT credit_vnd AS c FROM shop_items WHERE id = :id', { id })!.c;
    assert.equal(credit(a), 20000);
    assert.equal(credit(b), 0);
    assert.equal(credit(c), 0);
  });
});
