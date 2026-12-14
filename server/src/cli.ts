/**
 * Công cụ dòng lệnh (chạy từ thư mục gốc dự án):
 *   npm run import:dry -- <file.xlsx> [...]        xem trước kết quả import, KHÔNG ghi vào CSDL
 *   npm run fnet:seed-names -- <file.xlsx> [...]   ghép tên đăng nhập cho UserId của FNet (không cộng voucher)
 *   npm run reset-data -- --yes [--all]            làm trống dữ liệu (xem resetData bên dưới)
 *   npm run fnet:check -- [IP máy trạm ...]         kiểm tra kết nối FNet (chỉ đọc)
 */
import fs from 'node:fs';
import mysql from 'mysql2/promise';
import path from 'node:path';
import { backup } from 'node:sqlite';
import { loadConfig } from './config.ts';
import type { Actor } from './context.ts';
import { openDb, run, tx, type DB } from './db/connection.ts';
import { applyNames, matchNames } from './fnet/names.ts';
import { createMysqlSource } from './fnet/source.ts';
import { setState } from './fnet/sync.ts';
import { parseRevenueFile, type ParsedRow } from './import/excel-parser.ts';
import { makeClassifier, RESULT_LABEL } from './import/row-classifier.ts';
import { planCredits } from './import/voucher-calc.ts';
import { formatVnd, formatVoucher } from './lib/text.ts';
import { fileStamp, nowVN } from './lib/time.ts';
import { audit } from './modules/audit.ts';
import { DEFAULT_SETTINGS, getSettings } from './modules/settings.ts';

const CLI_ACTOR: Actor = { type: 'SYSTEM', id: null, name: 'Lệnh quản trị (CLI)' };
const [command, ...args] = process.argv.slice(2);

function importDry(files: string[]): void {
  const classify = makeClassifier(DEFAULT_SETTINGS);
  for (const file of files) {
    const parsed = parseRevenueFile(fs.readFileSync(file));
    const rows = parsed.rows.map((r) => ({ ...r, c: classify(r, () => false) }));
    const counted = rows.filter((r) => r.c.result === 'COUNTED');
    const plan = planCredits(
      counted.map((r) => ({ username: r.username, usernameRaw: r.usernameRaw, date: r.date!, amountVnd: r.amountVnd! })),
      DEFAULT_SETTINGS.vndPerVoucher,
    );
    console.log(`\n=== ${path.basename(file)} (sheet "${parsed.sheetName}")`);
    console.log(`Dòng: ${rows.length} · Được tính: ${counted.length} · Bỏ qua: ${rows.length - counted.length}`);
    console.log(
      `Tiền hợp lệ: ${formatVnd(plan.reduce((s, p) => s + p.amountVnd, 0))} · Voucher: ${formatVoucher(plan.reduce((s, p) => s + p.deltaX100, 0))} · Người chơi: ${plan.length}`,
    );
    for (const r of rows.filter((x) => x.c.result !== 'COUNTED')) {
      console.log(`  Bỏ qua dòng ${r.rowNumber}: ${r.usernameRaw} ${formatVnd(r.amountVnd ?? 0)} — ${RESULT_LABEL[r.c.result]}: ${r.c.reason}`);
    }
    for (const r of counted.filter((x) => x.amountVnd! < 0)) {
      console.log(`  Trừ lại dòng ${r.rowNumber}: ${r.usernameRaw} ${formatVnd(r.amountVnd!)} lúc ${r.time ?? '?'}`);
    }
    const credited = new Set(plan.map((p) => p.username));
    const zeroed = [...new Set(counted.map((r) => r.username))].filter((u) => !credited.has(u));
    if (zeroed.length) console.log(`  Không cộng (nạp rồi bị trừ lại hết): ${zeroed.join(', ')}`);
    console.table(
      plan.map((p) => ({ 'Người dùng': p.username, 'Số lần nạp': p.topupCount, 'Tiền nạp': formatVnd(p.amountVnd), Voucher: formatVoucher(p.deltaX100) })),
    );
  }
}

/**
 * Ghép tên cho UserId của FNet từ một hoặc nhiều file "Thống kê doanh thu" (có thể là một file dài nhiều tháng).
 * Chỉ tạo tài khoản / điền tên với số dư 0 — KHÔNG cộng voucher, KHÔNG ghi tiền nạp.
 */
async function seedNames(files: string[]): Promise<void> {
  const config = loadConfig();
  if (!config.fnet) throw new Error('config.json chưa có mục "fnet". Chạy deploy\\fnet-create-readonly-user.ps1 trước.');
  const rows: ParsedRow[] = [];
  for (const file of files) {
    const parsed = parseRevenueFile(fs.readFileSync(file));
    console.log(`Đọc ${path.basename(file)}: ${parsed.rows.length} dòng`);
    rows.push(...parsed.rows);
  }
  const dates = [...new Set(rows.map((r) => r.date).filter((d): d is string => !!d))].sort();
  if (!dates.length) throw new Error('Các file không có dòng giao dịch nào có ngày.');
  const from = dates[0];
  const to = dates[dates.length - 1];

  const source = createMysqlSource(config.fnet);
  let payments;
  try {
    payments = await source.topupsBetween(from, to);
  } finally {
    await source.close();
  }
  console.log(`FNet: ${payments.length} giao dịch tiền nạp hội viên từ ${from} đến ${to}`);

  const db = openDb(config.dbFile);
  try {
    const match = matchNames(rows, payments, getSettings(db).eligibleSources);
    const r = applyNames(db, match.matches, 'SEED', CLI_ACTOR);
    console.log('');
    console.log(`Dòng "Tiền nạp hội viên" trong file: ${match.rowsUsed}`);
    console.log(`Ghép được tên cho ${match.matches.length} UserId:`);
    console.log(`  tạo tài khoản mới (số dư 0):       ${r.created}`);
    console.log(`  điền tên cho tài khoản chưa xác nhận: ${r.named}`);
    console.log(`  nối thêm vào tài khoản cùng tên:     ${r.linked}`);
    console.log(`  gộp tài khoản chưa xác nhận:          ${r.merged}`);
    console.log(`  đã đúng từ trước:                    ${r.unchanged}`);
    if (r.mismatched.length) {
      console.log(`  KHÁC tên đã lưu (không đổi, cần kiểm tra): ${r.mismatched.length}`);
      for (const m of r.mismatched.slice(0, 20)) console.log(`    UserId ${m.fnetUserId}: đang là ${m.current}, file ghi ${m.fromFile}`);
    }
    if (match.conflicts.length) {
      console.log(`UserId khớp với nhiều tên (bỏ qua): ${match.conflicts.length}`);
      for (const c of match.conflicts.slice(0, 20)) console.log(`    UserId ${c.fnetUserId}: ${c.usernames.join(', ')}`);
    }
    if (match.unmatchedRows.length) {
      console.log(`Dòng trong file không tìm thấy trong FNet: ${match.unmatchedRows.length}`);
      for (const u of match.unmatchedRows.slice(0, 10)) console.log(`    dòng ${u.rowNumber}: ${u.username} ${u.date} ${u.time} ${formatVnd(u.amountVnd ?? 0)}`);
    }
  } finally {
    db.close();
  }
}

/**
 * Làm trống dữ liệu để chạy thật sau thời gian thử:
 *   - xóa người chơi, voucher, đơn đổi quà, lô import, dữ liệu FNet đã đọc, phiên đăng nhập người chơi, nhật ký thao tác;
 *   - GIỮ tài khoản admin / nhân viên, cài đặt và danh sách quà (--all: xóa luôn, làm lại từ đầu như mới cài);
 *   - đặt con trỏ FNet ở giao dịch mới nhất: tiền nạp TRƯỚC lúc làm trống không bao giờ được cộng voucher.
 * Luôn sao lưu CSDL trước khi xóa.
 */
async function resetData(flags: string[]): Promise<void> {
  if (!flags.includes('--yes')) {
    console.log('Lệnh này XÓA dữ liệu người chơi và voucher. Chạy lại kèm --yes để xác nhận (thêm --all để xóa cả admin, cài đặt, quà).');
    process.exitCode = 1;
    return;
  }
  const all = flags.includes('--all');
  const config = loadConfig();
  fs.mkdirSync(path.join(config.dataDir, 'backups'), { recursive: true });

  let maxId: number | null = null;
  if (config.fnet) {
    const source = createMysqlSource(config.fnet);
    try {
      maxId = await source.maxVoucherId();
    } finally {
      await source.close();
    }
  }

  let db: DB = openDb(config.dbFile);
  const backupFile = path.join(config.dataDir, 'backups', `netvoucher-${fileStamp()}-before-reset.db`);
  await backup(db, backupFile);
  console.log(`Đã sao lưu: ${backupFile}`);

  if (all) {
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.rmSync(config.dbFile + suffix, { force: true });
      } catch (err) {
        throw new Error(`Không xóa được ${config.dbFile}${suffix}: server có thể đang chạy. Dừng server rồi chạy lại. (${String(err)})`);
      }
    }
    db = openDb(config.dbFile);
  } else {
    tx(db, () => {
      for (const t of [
        'voucher_ledger',
        'wheel_spin_gifts',
        'wheel_spins',
        'redemption_gifts',
        'redemptions',
        'import_rows',
        'fnet_day_credits',
        'fnet_payments',
        'fnet_users',
        'players',
        'import_batches',
        'audit_logs',
        'fnet_state',
      ]) {
        run(db, `DELETE FROM ${t}`);
      }
      run(db, `DELETE FROM sessions WHERE account_type = 'PLAYER'`);
    });
  }
  tx(db, () => {
    if (maxId !== null) {
      setState(db, 'cursor', String(maxId));
      setState(db, 'gift_cursor', String(maxId));
    }
    audit(db, CLI_ACTOR, 'DATA_RESET', {}, { all, fnetCursor: maxId, backup: path.basename(backupFile), at: nowVN() });
  });
  db.close();
  fs.rmSync(path.join(config.dataDir, 'uploads', 'imports'), { recursive: true, force: true });

  console.log(all ? 'Đã xóa toàn bộ dữ liệu. Mở /admin/setup để tạo lại tài khoản admin.' : 'Đã làm trống dữ liệu người chơi và voucher (giữ admin, nhân viên, cài đặt, quà).');
  if (maxId !== null) console.log(`FNet: chỉ cộng voucher cho giao dịch sau mã ${maxId} (giao dịch trước lúc làm trống không được tính).`);
  else console.log('Chưa cấu hình FNet: con trỏ sẽ được đặt khi server bật đọc FNet lần đầu.');
}

/** Kiểm tra kết nối FNet (chỉ đọc): mã giao dịch mới nhất, vài lần nạp gần đây, ai đang ngồi máy có IP cho trước. */
async function fnetCheck(ips: string[]): Promise<void> {
  const config = loadConfig();
  if (!config.fnet) throw new Error('config.json chưa có mục "fnet". Chạy deploy\\fnet-create-readonly-user.ps1 trước.');
  const source = createMysqlSource(config.fnet);
  try {
    const max = await source.maxVoucherId();
    console.log(`Kết nối FNet OK (${config.fnet.user}@${config.fnet.host}:${config.fnet.port}/${config.fnet.database}).`);
    console.log(`Mã giao dịch mới nhất: ${max}`);
    const recent = await source.topupsAfter(Math.max(0, max - 300), 300);
    console.log('5 lần nạp gần nhất (UserId, ngày, giờ, số tiền, máy):');
    for (const p of recent.slice(-5)) console.log(`  #${p.voucherId}  UserId ${p.fnetUserId}  ${p.date} ${p.time}  ${formatVnd(p.amountVnd)}  ${p.machineName ?? ''}`);
    for (const ip of ips) {
      const uid = await source.userAtIp(ip);
      console.log(`Máy ${ip}: ${uid === null ? 'chưa có hội viên đăng nhập' : `UserId ${uid} đang chơi`}`);
    }
  } finally {
    await source.close();
  }
}

/** Chỉ đọc: các lần "Quản lý tặng tiền" gần nhất (PaymentType 11), để xem ghi chú nhập tay nằm ở cột nào. */
async function fnetGifts(args: string[]): Promise<void> {
  const config = loadConfig();
  if (!config.fnet) throw new Error('config.json chưa có mục "fnet". Chạy deploy\\fnet-create-readonly-user.ps1 trước.');
  const limit = Math.min(50, Math.max(1, Number(args[0]) || 10));
  const c = config.fnet;
  const conn = await mysql.createConnection({ host: c.host, port: c.port, user: c.user, password: c.password, database: c.database, dateStrings: true, decimalNumbers: true, connectTimeout: 5000 });
  try {
    const [rows] = await conn.query(
      'SELECT VoucherId, UserId, VoucherDate, VoucherTime, Amount, Note, UserNote, MachineName FROM paymenttb WHERE PaymentType = 11 ORDER BY VoucherId DESC LIMIT ?',
      [limit],
    );
    const list = rows as Array<Record<string, unknown>>;
    console.log(`${list.length} lần tặng tiền gần nhất (mới nhất trước):`);
    for (const g of list) {
      console.log(`  #${g.VoucherId}  UserId ${g.UserId}  ${g.VoucherDate} ${g.VoucherTime}  ${formatVnd(Number(g.Amount))}`);
      console.log(`      Note    : ${JSON.stringify(g.Note ?? null)}`);
      console.log(`      UserNote: ${JSON.stringify(g.UserNote ?? null)}`);
    }
  } finally {
    await conn.end();
  }
}

async function main(): Promise<void> {
  if (command === 'import-dry' && args.length) importDry(args);
  else if (command === 'fnet-check') await fnetCheck(args);
  else if (command === 'fnet-gifts') await fnetGifts(args);
  else if (command === 'fnet-seed-names' && args.length) await seedNames(args);
  else if (command === 'reset-data') await resetData(args);
  else {
    console.log('Cách dùng:');
    console.log('  node src/cli.ts import-dry <file.xlsx> [...]');
    console.log('  node src/cli.ts fnet-seed-names <file.xlsx> [...]');
    console.log('  node src/cli.ts reset-data --yes [--all]');
    console.log('  node src/cli.ts fnet-check [IP máy trạm ...]');
    console.log('  node src/cli.ts fnet-gifts [số dòng]');
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`Lỗi: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
