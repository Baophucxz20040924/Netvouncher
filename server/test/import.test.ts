import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import { parseRevenueFile } from '../src/import/excel-parser.ts';
import { makeClassifier } from '../src/import/row-classifier.ts';
import { planCredits, settleLines, vndToX100, x100ToVnd } from '../src/import/voucher-calc.ts';
import { containsKeyword } from '../src/lib/text.ts';
import { DEFAULT_SETTINGS } from '../src/modules/settings.ts';
import { FILE_0912, FILE_1012, makeFnetFile } from './helpers.ts';

const classify = makeClassifier(DEFAULT_SETTINGS);
const notDup = () => false;

function plan(file: string | Buffer) {
  const parsed = parseRevenueFile(typeof file === 'string' ? fs.readFileSync(file) : file);
  const results = parsed.rows.map((r) => ({ row: r, c: classify(r, notDup) }));
  const counted = results.filter((x) => x.c.result === 'COUNTED').map((x) => x.row);
  const credits = planCredits(
    counted.map((r) => ({ username: r.username, usernameRaw: r.usernameRaw, date: r.date!, amountVnd: r.amountVnd! })),
    10000,
  );
  return { parsed, results, counted, credits, byUser: new Map(credits.map((c) => [c.username, c])) };
}

describe('Quy đổi voucher (số lẻ, lưu ×100)', () => {
  it('10.000đ = 1 voucher, 1.000đ = 0,1 voucher, làm tròn xuống', () => {
    assert.equal(vndToX100(10000, 10000), 100);
    assert.equal(vndToX100(1000, 10000), 10);
    assert.equal(vndToX100(14000, 10000), 140);
    assert.equal(vndToX100(9550, 10000), 95);
    assert.equal(x100ToVnd(60, 10000), 6000);
  });
});

describe('File FNet ngày 09/12/2026', () => {
  const r = plan(FILE_0912);

  it('đọc đúng sheet và số dòng', () => {
    assert.equal(r.parsed.sheetName, 'Revenue');
    assert.equal(r.parsed.rows.length, 9);
  });

  it('chỉ tính tiền nạp hội viên, bỏ 2 dòng khách vãng lai', () => {
    assert.equal(r.counted.length, 7);
    const skipped = r.results.filter((x) => x.c.result !== 'COUNTED').map((x) => [x.row.username, x.c.result]);
    assert.deepEqual(skipped, [
      ['MAY-14', 'SKIPPED_SOURCE'],
      ['MAY-19', 'SKIPPED_SOURCE'],
    ]);
  });

  it('91.000đ → 9,1 voucher cho 6 người, đúng như SPEC §5.1', () => {
    assert.equal(r.credits.reduce((s, c) => s + c.amountVnd, 0), 91000);
    assert.equal(r.credits.reduce((s, c) => s + c.deltaX100, 0), 910);
    const expected: Record<string, number> = { SAOBANG: 200, MEOMUOP99: 250, RONGDEN07: 140, THOTRANG: 100, GAUCON12: 20, CAOXANH: 200 };
    assert.deepEqual(Object.fromEntries(r.credits.map((c) => [c.username, c.deltaX100])), expected);
    assert.equal(r.byUser.get('SAOBANG')!.topupCount, 2);
  });
});

describe('File FNet ngày 10/12/2026', () => {
  const r = plan(FILE_1012);

  it('333.000đ → 33,3 voucher cho 23 người, bỏ MAY-27', () => {
    assert.equal(r.parsed.rows.length, 32);
    assert.equal(r.counted.length, 31);
    assert.equal(r.credits.length, 23);
    assert.equal(r.credits.reduce((s, c) => s + c.amountVnd, 0), 333000);
    assert.equal(r.credits.reduce((s, c) => s + c.deltaX100, 0), 3330);
  });

  it('giữ nguyên số 0 đầu của tên là số điện thoại', () => {
    assert.equal(r.byUser.get('0900000001')?.deltaX100, 10);
    assert.equal(r.byUser.get('0900000002')?.deltaX100, 10);
    assert.equal(r.byUser.get('0900000003')?.deltaX100, 200);
  });

  it('cộng dồn nhiều lần nạp trong ngày', () => {
    assert.deepEqual([r.byUser.get('SONGSAO12')!.topupCount, r.byUser.get('SONGSAO12')!.deltaX100], [3, 220]);
    assert.deepEqual([r.byUser.get('CAVOI88')!.topupCount, r.byUser.get('CAVOI88')!.deltaX100], [3, 150]);
  });

  it('mỗi dòng có dấu vân tay riêng', () => {
    assert.equal(new Set(r.parsed.rows.map((x) => x.fingerprint)).size, 32);
  });
});

describe('Quy tắc lọc dòng', () => {
  it('loại tiền tặng / khuyến mãi theo nguồn thu hoặc phương thức', () => {
    const buf = makeFnetFile([
      ['THOTRANG', '11/12/2026', '10:00:00', 'Tiền nạp hội viên', 20000, 'Tiền mặt', 'A'],
      ['THOTRANG', '11/12/2026', '10:00:01', 'Tiền tặng hội viên', 5000, 'Khuyến mãi', 'A'],
      ['THOTRANG', '11/12/2026', '10:00:02', 'Tiền nạp hội viên', 4000, 'KM', 'A'],
      ['THOTRANG', '11/12/2026', '10:00:03', 'Tiền nạp hội viên', 3000, 'Thưởng nạp lần đầu', 'A'],
    ]);
    const r = plan(buf);
    assert.deepEqual(
      r.results.map((x) => x.c.result),
      ['COUNTED', 'SKIPPED_BONUS', 'SKIPPED_BONUS', 'SKIPPED_BONUS'],
    );
    assert.equal(r.byUser.get('THOTRANG')!.deltaX100, 200);
  });

  it('từ khóa "km" chỉ khớp nguyên từ', () => {
    assert.equal(containsKeyword('Tiền mặt KM', 'km'), true);
    assert.equal(containsKeyword('Chuyển khoản', 'km'), false);
    assert.equal(containsKeyword('Tiền khuyến mãi nạp', 'khuyến mãi'), true);
  });

  it('tên dạng số 9 chữ số (mất số 0) bị đánh dấu lỗi, không đoán', () => {
    const buf = makeFnetFile([
      [900000001, '11/12/2026', '10:00:00', 'Tiền nạp hội viên', 10000, 'Tiền mặt', 'A'],
      ['0900000001', '11/12/2026', '10:00:01', 'Tiền nạp hội viên', 10000, 'Tiền mặt', 'A'],
    ]);
    const r = plan(buf);
    assert.equal(r.results[0].c.result, 'SKIPPED_INVALID');
    assert.match(r.results[0].c.reason!, /mất số 0/);
    assert.equal(r.results[1].c.result, 'COUNTED');
  });

  it('chấp nhận số tiền dạng chuỗi, ngày dạng số Excel, bỏ dòng trống và dòng tổng', () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Báo cáo doanh thu'],
      [],
      ['Người dùng', 'Ngày', 'Thời điểm', 'Nguồn thu', 'Số tiền', 'Phương thức', 'Nhân viên'],
      [' nai ', 46365, 0.5, 'Tiền nạp hội viên', '27.000đ', 'Tiền mặt', 'A'],
      [],
      ['Tổng cộng', '', '', '', '27.000', '', ''],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Revenue');
    const r = plan(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer);
    assert.equal(r.parsed.rows.length, 1);
    const row = r.parsed.rows[0];
    assert.deepEqual([row.username, row.date, row.time, row.amountVnd], ['NAI', '2026-12-09', '12:00:00', 27000]);
    assert.equal(r.counted.length, 1);
  });

  it('báo rõ cột bị thiếu', () => {
    const buf = makeFnetFile([]);
    const ws = XLSX.utils.aoa_to_sheet([['Người dùng', 'Ngày', 'Số tiền']]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Revenue');
    assert.throws(
      () => parseRevenueFile(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer),
      /thiếu cột: Thời điểm, Nguồn thu/,
    );
    assert.equal(parseRevenueFile(buf).rows.length, 0);
  });

  it('số tiền âm (trừ lại tiền nạp) đọc được; số tiền 0 là dữ liệu lỗi', () => {
    const r = plan(
      makeFnetFile([
        ['ROITAY1', '01/12/2026', '17:55:20', 'Tiền nạp hội viên', 10000, 'Tiền mặt', 'A'],
        ['ROITAY1', '01/12/2026', '17:56:15', 'Tiền nạp hội viên', -10000, 'Tiền mặt', 'A'],
        ['ZERO', '01/12/2026', '18:00:00', 'Tiền nạp hội viên', 0, 'Tiền mặt', 'A'],
      ]),
    );
    assert.deepEqual(
      r.results.map((x) => [x.row.amountVnd, x.c.result]),
      [
        [10000, 'COUNTED'],
        [-10000, 'COUNTED'],
        [0, 'SKIPPED_INVALID'],
      ],
    );
    assert.equal(r.credits.length, 0, 'nạp rồi trừ lại hết thì không cộng gì');
  });

  it('voucher tính trên tiền nạp ròng của mỗi người trong ngày', () => {
    const row = (u: string, t: string, a: number) => [u, '02/12/2026', t, 'Tiền nạp hội viên', a, 'Tiền mặt', 'A'];
    const r = plan(
      makeFnetFile([
        // Nạp nhầm tài khoản, trừ lại, nạp đúng người.
        row('NHAMLAN', '18:26:12', 20000),
        row('NHAMLAN', '18:26:52', -20000),
        row('DUNGNGUOI', '18:26:58', 20000),
        // Bấm trùng, trừ một lần.
        row('BAMTRUNG', '15:08:19', 10000),
        row('BAMTRUNG', '15:08:24', 10000),
        row('BAMTRUNG', '15:09:15', -10000),
        // Trừ một phần.
        row('TRUBOT', '11:17:15', 50000),
        row('TRUBOT', '11:18:58', -15000),
        row('TRUBOT', '16:03:20', 50000),
      ]),
    );
    assert.deepEqual(
      r.credits.map((c) => [c.username, c.amountVnd, c.topupCount, c.reversalCount, c.deltaX100]),
      [
        ['BAMTRUNG', 10000, 1, 1, 100],
        ['DUNGNGUOI', 20000, 1, 0, 200],
        ['TRUBOT', 85000, 2, 1, 850],
      ],
    );
  });

  it('dòng trừ không bao giờ làm số dư âm', () => {
    const line = (date: string, amountVnd: number) => ({
      date,
      amountVnd,
      topupCount: amountVnd > 0 ? 1 : 0,
      reversalCount: amountVnd < 0 ? 1 : 0,
      deltaX100: vndToX100(Math.abs(amountVnd), 10000) * Math.sign(amountVnd),
    });
    const s = settleLines([line('2026-12-01', 20000), line('2026-12-02', -50000)], 100);
    assert.deepEqual(
      s.lines.map((l) => [l.deltaX100, l.uncollectedX100]),
      [
        [200, 0],
        [-300, 200],
      ],
    );
    assert.equal(s.uncollectedX100, 200);
    assert.deepEqual(settleLines([line('2026-12-02', -15000)], 500).lines.map((l) => l.deltaX100), [-150]);
  });

  it('hai dòng giống hệt nhau trong một file vẫn được tính đủ', () => {
    const same = ['MEOMUOP99', '11/12/2026', '10:00:00', 'Tiền nạp hội viên', 10000, 'Tiền mặt', 'A'];
    const r = plan(makeFnetFile([same, same]));
    assert.equal(r.counted.length, 2);
    assert.notEqual(r.parsed.rows[0].fingerprint, r.parsed.rows[1].fingerprint);
    assert.equal(r.byUser.get('MEOMUOP99')!.deltaX100, 200);
  });
});
