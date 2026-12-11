import fs from 'node:fs';
import path from 'node:path';
import type { Actor, Ctx } from '../context.ts';
import { all, one, run, tx, type DB } from '../db/connection.ts';
import { backupNow } from '../jobs/backup.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { formatVnd, formatVoucher, normKey } from '../lib/text.ts';
import { nowVN } from '../lib/time.ts';
import { audit } from '../modules/audit.ts';
import { applyLedger, createPlayer } from '../modules/ledger.ts';
import { getSettings, type Settings } from '../modules/settings.ts';
import { parseRevenueFile, sha256 } from './excel-parser.ts';
import { makeClassifier, RESULT_LABEL, type RowResult } from './row-classifier.ts';
import { planCredits, settleLines, type PlayerCredit, type SettledLine } from './voucher-calc.ts';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Nguồn thu đã biết là không tính (không cần cảnh báo "nguồn thu mới"). */
const KNOWN_IGNORED_SOURCES = ['tiền giờ khách vãng lai'];

export interface BatchView {
  id: number;
  fileName: string;
  status: 'PREVIEW' | 'COMMITTED' | 'DISCARDED' | 'ROLLED_BACK';
  sheetName: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  rowsTotal: number;
  rowsCounted: number;
  rowsSkipped: number;
  totalVnd: number;
  totalVouchersX100: number;
  playersCredited: number;
  playersCreated: number;
  vndPerVoucher: number | null;
  uploadedAt: string;
  uploadedByName: string | null;
  committedAt: string | null;
  committedByName: string | null;
  rolledBackAt: string | null;
  rolledBackByName: string | null;
  rollbackReason: string | null;
}

interface RowRecord {
  id: number;
  row_number: number;
  username_raw: string;
  username: string;
  txn_date: string | null;
  txn_time: string | null;
  source: string;
  amount_vnd: number | null;
  method: string;
  staff_name: string;
  parse_error: string | null;
  fingerprint: string | null;
  result: RowResult;
  skip_reason: string | null;
}

export interface SummaryPlayer {
  playerId: number | null;
  username: string;
  displayName: string;
  isNew: boolean;
  topupCount: number;
  /** Số dòng trừ lại tiền nạp (số tiền âm) của người này trong lô. */
  reversalCount: number;
  amountVnd: number;
  balanceBeforeX100: number;
  deltaX100: number;
  balanceAfterX100: number;
  /** Voucher lẽ ra phải trừ nhưng số dư không đủ (chỉ có ở bản xem trước). */
  uncollectedX100: number;
}

export interface ImportSummary {
  batch: BatchView;
  dates: string[];
  totals: {
    rows: number;
    counted: number;
    skipped: number;
    vnd: number;
    vouchersX100: number;
    playersCredited: number;
    playersCreated: number;
  };
  byResult: Array<{ result: RowResult; label: string; rows: number; vnd: number }>;
  sources: Array<{ source: string; rows: number; vnd: number; counted: number }>;
  methods: Array<{ method: string; rows: number; vnd: number; counted: number }>;
  players: SummaryPlayer[];
  skippedRows: Array<{
    rowNumber: number;
    username: string;
    date: string | null;
    time: string | null;
    source: string;
    amountVnd: number | null;
    method: string;
    result: RowResult;
    resultLabel: string;
    reason: string | null;
  }>;
  warnings: string[];
}

const BATCH_SELECT = `
  SELECT b.id, b.file_name AS fileName, b.status, b.sheet_name AS sheetName, b.date_from AS dateFrom, b.date_to AS dateTo,
         b.rows_total AS rowsTotal, b.rows_counted AS rowsCounted, b.rows_skipped AS rowsSkipped, b.total_vnd AS totalVnd,
         b.total_vouchers_x100 AS totalVouchersX100, b.players_credited AS playersCredited, b.players_created AS playersCreated,
         b.vnd_per_voucher AS vndPerVoucher, b.uploaded_at AS uploadedAt, u.display_name AS uploadedByName,
         b.committed_at AS committedAt, c.display_name AS committedByName, b.rolled_back_at AS rolledBackAt,
         r.display_name AS rolledBackByName, b.rollback_reason AS rollbackReason
  FROM import_batches b
  LEFT JOIN staff_accounts u ON u.id = b.uploaded_by
  LEFT JOIN staff_accounts c ON c.id = b.committed_by
  LEFT JOIN staff_accounts r ON r.id = b.rolled_back_by`;

export function getBatch(db: DB, id: number): BatchView {
  const b = one<BatchView>(db, `${BATCH_SELECT} WHERE b.id = :id`, { id });
  if (!b) throw notFound('Không tìm thấy lô import.');
  return b;
}

export function listBatches(db: DB, page: number, pageSize = 20): { items: BatchView[]; total: number } {
  const total = one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM import_batches WHERE status <> 'DISCARDED'`)!.n;
  const items = all<BatchView>(
    db,
    `${BATCH_SELECT} WHERE b.status <> 'DISCARDED' ORDER BY b.id DESC LIMIT :limit OFFSET :offset`,
    { limit: pageSize, offset: (page - 1) * pageSize },
  );
  return { items, total };
}

function loadRows(db: DB, batchId: number): RowRecord[] {
  return all<RowRecord>(db, 'SELECT * FROM import_rows WHERE batch_id = :id ORDER BY row_number', { id: batchId });
}

/** Phân loại lại các dòng của một lô PREVIEW theo cài đặt và dữ liệu hiện tại (gọi trong tx). */
function reclassify(db: DB, batchId: number, settings: Settings): void {
  const classify = makeClassifier(settings);
  const isDuplicate = (fingerprint: string) =>
    !!one(
      db,
      `SELECT 1 AS x FROM import_rows WHERE fingerprint = :fp AND result = 'COUNTED' AND is_active = 1 AND batch_id <> :id LIMIT 1`,
      { fp: fingerprint, id: batchId },
    );
  for (const r of loadRows(db, batchId)) {
    const c = classify(
      { username: r.username, source: r.source, method: r.method, parseError: r.parse_error, fingerprint: r.fingerprint },
      isDuplicate,
    );
    if (c.result !== r.result || c.reason !== r.skip_reason) {
      run(db, 'UPDATE import_rows SET result = :result, skip_reason = :reason WHERE id = :id', {
        result: c.result,
        reason: c.reason,
        id: r.id,
      });
    }
  }
}

interface PlannedPlayer extends PlayerCredit {
  existing: { id: number; balance_x100: number; display_name: string } | null;
  settled: SettledLine[];
  uncollectedX100: number;
}

/**
 * Kế hoạch cộng / trừ voucher của một lô, áp lên số dư hiện tại của từng người.
 * Người chưa có tài khoản mà tiền nạp ròng không dương (chỉ có dòng trừ lại) thì bỏ qua, không tạo tài khoản.
 */
function planForBatch(db: DB, rows: RowRecord[], vndPerVoucher: number): PlannedPlayer[] {
  const credits = planCredits(
    rows
      .filter((r) => r.result === 'COUNTED')
      .map((r) => ({ username: r.username, usernameRaw: r.username_raw, date: r.txn_date!, amountVnd: r.amount_vnd! })),
    vndPerVoucher,
  );
  const out: PlannedPlayer[] = [];
  for (const p of credits) {
    const existing =
      one<{ id: number; balance_x100: number; display_name: string }>(
        db,
        'SELECT id, balance_x100, display_name FROM players WHERE username = :u',
        { u: p.username },
      ) ?? null;
    if (!existing && p.amountVnd <= 0) continue;
    const s = settleLines(p.lines, existing?.balance_x100 ?? 0);
    out.push({
      ...p,
      existing,
      settled: s.lines,
      uncollectedX100: s.uncollectedX100,
      deltaX100: s.lines.reduce((sum, l) => sum + l.deltaX100, 0),
    });
  }
  return out;
}

function reversalNote(line: SettledLine): string | null {
  if (line.amountVnd >= 0) return null;
  return line.uncollectedX100 > 0
    ? `Trừ lại tiền nạp; số dư không đủ nên còn ${formatVoucher(line.uncollectedX100)} voucher chưa trừ`
    : 'Trừ lại tiền nạp';
}

function groupBy<K>(rows: RowRecord[], key: (r: RowRecord) => K) {
  const m = new Map<K, { rows: number; vnd: number; counted: number }>();
  for (const r of rows) {
    const k = key(r);
    const g = m.get(k) ?? { rows: 0, vnd: 0, counted: 0 };
    g.rows += 1;
    g.vnd += r.amount_vnd ?? 0;
    if (r.result === 'COUNTED') g.counted += 1;
    m.set(k, g);
  }
  return m;
}

function buildSummary(db: DB, batchId: number): ImportSummary {
  const batch = getBatch(db, batchId);
  const rows = loadRows(db, batchId);
  const settings = getSettings(db);
  const counted = rows.filter((r) => r.result === 'COUNTED');
  const dates = [...new Set(rows.map((r) => r.txn_date).filter((d): d is string => !!d))].sort();

  const reversals = counted.filter((r) => (r.amount_vnd ?? 0) < 0);
  const reversalsByUser = new Map<string, number>();
  for (const r of reversals) reversalsByUser.set(r.username, (reversalsByUser.get(r.username) ?? 0) + 1);

  let players: SummaryPlayer[];
  if (batch.status === 'PREVIEW' || batch.status === 'DISCARDED') {
    players = planForBatch(db, rows, settings.vndPerVoucher).map((p) => {
      const before = p.existing?.balance_x100 ?? 0;
      return {
        playerId: p.existing?.id ?? null,
        username: p.username,
        displayName: p.existing?.display_name ?? p.displayName,
        isNew: !p.existing,
        topupCount: p.topupCount,
        reversalCount: p.reversalCount,
        amountVnd: p.amountVnd,
        balanceBeforeX100: before,
        deltaX100: p.deltaX100,
        balanceAfterX100: before + p.deltaX100,
        uncollectedX100: p.uncollectedX100,
      };
    });
  } else {
    const entries = all<{
      player_id: number;
      username: string;
      display_name: string;
      created_batch_id: number | null;
      delta_x100: number;
      balance_after_x100: number;
      amount_vnd: number;
      topup_count: number;
    }>(
      db,
      `SELECT l.player_id, p.username, p.display_name, p.created_batch_id, l.delta_x100, l.balance_after_x100, l.amount_vnd, l.topup_count
       FROM voucher_ledger l JOIN players p ON p.id = l.player_id
       WHERE l.batch_id = :id AND l.type = 'IMPORT_EARN' ORDER BY l.id`,
      { id: batchId },
    );
    const map = new Map<number, SummaryPlayer>();
    for (const e of entries) {
      let p = map.get(e.player_id);
      if (!p) {
        p = {
          playerId: e.player_id,
          username: e.username,
          displayName: e.display_name,
          isNew: e.created_batch_id === batchId,
          topupCount: 0,
          reversalCount: reversalsByUser.get(e.username) ?? 0,
          amountVnd: 0,
          balanceBeforeX100: e.balance_after_x100 - e.delta_x100,
          deltaX100: 0,
          balanceAfterX100: 0,
          uncollectedX100: 0,
        };
        map.set(e.player_id, p);
      }
      p.topupCount += e.topup_count;
      p.amountVnd += e.amount_vnd;
      p.deltaX100 += e.delta_x100;
      p.balanceAfterX100 = e.balance_after_x100;
    }
    players = [...map.values()].sort((a, b) => a.username.localeCompare(b.username));
  }

  const resultGroups = groupBy(rows, (r) => r.result);
  const byResult = [...resultGroups.entries()].map(([result, g]) => ({
    result,
    label: RESULT_LABEL[result],
    rows: g.rows,
    vnd: g.vnd,
  }));
  const sources = [...groupBy(rows, (r) => r.source).entries()].map(([source, g]) => ({ source, ...g }));
  const methods = [...groupBy(rows, (r) => r.method).entries()].map(([method, g]) => ({ method, ...g }));

  const warnings: string[] = [];
  if (batch.status === 'PREVIEW') {
    if (dates.length > 1) warnings.push(`File chứa ${dates.length} ngày khác nhau (${dates.join(', ')}). Hãy kiểm tra lại đúng file chưa.`);
    for (const d of dates) {
      const prev = one<{ id: number }>(
        db,
        `SELECT id FROM import_batches WHERE status = 'COMMITTED' AND id <> :id AND date_from <= :d AND date_to >= :d LIMIT 1`,
        { id: batchId, d },
      );
      if (prev) warnings.push(`Ngày ${d} đã có lô import #${prev.id}. Các giao dịch trùng sẽ tự được bỏ qua, chỉ giao dịch mới được tính.`);
    }
  }
  if (reversals.length) {
    const list = reversals
      .slice(0, 12)
      .map((r) => `${r.username_raw} ${formatVnd(r.amount_vnd!)}${r.txn_time ? ` lúc ${r.txn_time}` : ''}`)
      .join(', ');
    warnings.push(
      `Có ${reversals.length} dòng trừ lại tiền nạp (số tiền âm, thường do nạp nhầm tài khoản hoặc bấm trùng): ${list}${reversals.length > 12 ? ', …' : ''}. Voucher được tính trên tiền nạp ròng trong ngày.`,
    );
  }
  const credited = new Set(players.map((p) => p.username));
  const zeroed = [...new Set(counted.map((r) => r.username))].filter((u) => !credited.has(u)).sort();
  if (zeroed.length) {
    warnings.push(`Không cộng voucher cho ${zeroed.join(', ')}: tiền nạp đã bị trừ lại hết.`);
  }
  for (const p of players.filter((x) => x.uncollectedX100 > 0)) {
    warnings.push(
      `Số dư của ${p.username} không đủ để trừ lại ${formatVoucher(p.uncollectedX100)} voucher; hệ thống chỉ trừ về 0, không để số dư âm.`,
    );
  }
  const invalid = resultGroups.get('SKIPPED_INVALID');
  if (invalid) warnings.push(`Có ${invalid.rows} dòng dữ liệu lỗi không được tính — xem bảng "Dòng bị bỏ qua".`);
  const bonus = resultGroups.get('SKIPPED_BONUS');
  if (bonus) warnings.push(`Có ${bonus.rows} dòng tiền tặng / khuyến mãi đã bị loại, không tính voucher.`);
  const eligible = new Set(settings.eligibleSources.map(normKey));
  const unknownSources = sources.filter(
    (s) => s.source && !eligible.has(normKey(s.source)) && !KNOWN_IGNORED_SOURCES.includes(normKey(s.source)),
  );
  if (unknownSources.length) {
    warnings.push(`Có nguồn thu chưa gặp trước đây, đang KHÔNG được tính: ${unknownSources.map((s) => `"${s.source}" (${s.rows} dòng)`).join(', ')}.`);
  }
  if (counted.length === 0) warnings.push('Không có giao dịch nào được tính voucher trong file này.');

  const totalX100 = players.reduce((s, p) => s + p.deltaX100, 0);
  return {
    batch,
    dates,
    totals: {
      rows: rows.length,
      counted: counted.length,
      skipped: rows.length - counted.length,
      vnd: players.reduce((s, p) => s + p.amountVnd, 0),
      vouchersX100: totalX100,
      playersCredited: players.length,
      playersCreated: players.filter((p) => p.isNew).length,
    },
    byResult,
    sources,
    methods,
    players,
    skippedRows: rows
      .filter((r) => r.result !== 'COUNTED')
      .map((r) => ({
        rowNumber: r.row_number,
        username: r.username_raw,
        date: r.txn_date,
        time: r.txn_time,
        source: r.source,
        amountVnd: r.amount_vnd,
        method: r.method,
        result: r.result,
        resultLabel: RESULT_LABEL[r.result],
        reason: r.skip_reason,
      })),
    warnings,
  };
}

/** Bản xem trước của lô PREVIEW được tính lại mỗi lần mở, theo dữ liệu mới nhất. */
export function getImportSummary(db: DB, batchId: number): ImportSummary {
  const b = getBatch(db, batchId);
  if (b.status === 'PREVIEW') tx(db, () => reclassify(db, batchId, getSettings(db)));
  return buildSummary(db, batchId);
}

function findCommittedByHash(db: DB, sha: string) {
  return one<{ id: number; committed_at: string }>(
    db,
    `SELECT id, committed_at FROM import_batches WHERE file_sha256 = :sha AND status = 'COMMITTED'`,
    { sha },
  );
}

/** Bước 1: đọc file, lưu thành lô PREVIEW. Chưa thay đổi gì với tài khoản người chơi. */
export function createPreview(ctx: Ctx, buf: Buffer, fileName: string, actor: Actor): ImportSummary {
  const { db } = ctx;
  if (buf.length === 0) throw badRequest('File rỗng.');
  if (buf.length > MAX_FILE_BYTES) throw badRequest('File quá lớn (tối đa 10 MB).');
  const sha = sha256(buf);
  const dup = findCommittedByHash(db, sha);
  if (dup) {
    throw conflict(`File này đã được import ở lô #${dup.id} lúc ${dup.committed_at}. Không cộng voucher lần nữa.`, 'DUPLICATE_FILE', {
      batchId: dup.id,
    });
  }
  const parsed = parseRevenueFile(buf);
  if (parsed.rows.length === 0) throw badRequest('File không có dòng giao dịch nào.', 'EMPTY_FILE');

  const batchId = tx(db, () => {
    const id = run(
      db,
      `INSERT INTO import_batches(file_name, file_sha256, status, sheet_name, rows_total, uploaded_by, uploaded_at)
       VALUES (:fileName, :sha, 'PREVIEW', :sheet, :total, :by, :at)`,
      { fileName, sha, sheet: parsed.sheetName, total: parsed.rows.length, by: actor.id, at: nowVN() },
    ).lastInsertRowid;
    for (const r of parsed.rows) {
      run(
        db,
        `INSERT INTO import_rows(batch_id, row_number, username_raw, username, txn_date, txn_time, source, amount_vnd, method,
                                 staff_name, parse_error, fingerprint, result)
         VALUES (:batchId, :rowNumber, :usernameRaw, :username, :date, :time, :source, :amount, :method, :staff, :parseError, :fp, 'SKIPPED_INVALID')`,
        {
          batchId: id,
          rowNumber: r.rowNumber,
          usernameRaw: r.usernameRaw,
          username: r.username,
          date: r.date,
          time: r.time,
          source: r.source,
          amount: r.amountVnd,
          method: r.method,
          staff: r.staff,
          parseError: r.parseError,
          fp: r.fingerprint,
        },
      );
    }
    reclassify(db, id, getSettings(db));
    return id;
  });

  // Lưu file gốc để đối chiếu về sau.
  try {
    const dir = path.join(ctx.config.dataDir, 'uploads', 'imports');
    fs.mkdirSync(dir, { recursive: true });
    const ext = path.extname(fileName).toLowerCase() === '.xls' ? '.xls' : '.xlsx';
    const filePath = path.join(dir, `${batchId}-${sha.slice(0, 8)}${ext}`);
    fs.writeFileSync(filePath, buf);
    run(db, 'UPDATE import_batches SET file_path = :p WHERE id = :id', { p: filePath, id: batchId });
  } catch (err) {
    ctx.log.warn({ err }, 'Không lưu được file import gốc');
  }

  return buildSummary(db, batchId);
}

/** Bước 3: cộng voucher. Toàn bộ chạy trong một transaction; lỗi bất kỳ thì không thay đổi gì. */
export async function commitBatch(ctx: Ctx, batchId: number, actor: Actor): Promise<ImportSummary> {
  const { db } = ctx;
  tx(db, () => {
    const batch = getBatch(db, batchId);
    if (batch.status !== 'PREVIEW') throw conflict('Lô này không còn ở bước xem trước nên không thể xác nhận.', 'BATCH_NOT_PREVIEW');
    const sha = one<{ file_sha256: string }>(db, 'SELECT file_sha256 FROM import_batches WHERE id = :id', { id: batchId })!.file_sha256;
    const dup = findCommittedByHash(db, sha);
    if (dup) throw conflict(`File này đã được import ở lô #${dup.id}.`, 'DUPLICATE_FILE', { batchId: dup.id });

    const settings = getSettings(db);
    reclassify(db, batchId, settings);
    const rows = loadRows(db, batchId);
    const plan = planForBatch(db, rows, settings.vndPerVoucher);
    let created = 0;

    for (const p of plan) {
      let player = p.existing ? { id: p.existing.id } : null;
      if (!player) {
        player = { id: createPlayer(db, { username: p.username, displayName: p.displayName, via: 'IMPORT', batchId }) };
        created += 1;
      }
      for (const line of p.settled) {
        applyLedger(db, {
          playerId: player.id,
          type: 'IMPORT_EARN',
          deltaX100: line.deltaX100,
          amountVnd: line.amountVnd,
          topupCount: line.topupCount,
          businessDate: line.date,
          batchId,
          note: reversalNote(line),
          actor,
        });
      }
      run(
        db,
        `UPDATE players SET lifetime_topup_vnd = lifetime_topup_vnd + :amount, lifetime_vouchers_x100 = lifetime_vouchers_x100 + :delta
         WHERE id = :id`,
        { amount: p.amountVnd, delta: p.deltaX100, id: player.id },
      );
      run(db, `UPDATE import_rows SET player_id = :pid WHERE batch_id = :b AND username = :u AND result = 'COUNTED'`, {
        pid: player.id,
        b: batchId,
        u: p.username,
      });
    }
    run(db, `UPDATE import_rows SET is_active = 1 WHERE batch_id = :b AND result = 'COUNTED'`, { b: batchId });

    const counted = rows.filter((r) => r.result === 'COUNTED');
    const dates = counted.map((r) => r.txn_date!).sort();
    const allDates = rows.map((r) => r.txn_date).filter((d): d is string => !!d).sort();
    const totals = {
      vnd: plan.reduce((s, p) => s + p.amountVnd, 0),
      x100: plan.reduce((s, p) => s + p.deltaX100, 0),
    };
    run(
      db,
      `UPDATE import_batches SET status = 'COMMITTED', date_from = :from, date_to = :to, rows_counted = :counted,
              rows_skipped = :skipped, total_vnd = :vnd, total_vouchers_x100 = :x100, players_credited = :credited,
              players_created = :created, vnd_per_voucher = :rate, committed_by = :by, committed_at = :at
       WHERE id = :id`,
      {
        from: dates[0] ?? allDates[0] ?? null,
        to: dates[dates.length - 1] ?? allDates[allDates.length - 1] ?? null,
        counted: counted.length,
        skipped: rows.length - counted.length,
        vnd: totals.vnd,
        x100: totals.x100,
        credited: plan.length,
        created,
        rate: settings.vndPerVoucher,
        by: actor.id,
        at: nowVN(),
        id: batchId,
      },
    );
    audit(db, actor, 'IMPORT_COMMIT', { type: 'import_batch', id: batchId }, {
      fileName: batch.fileName,
      totalVnd: totals.vnd,
      totalVouchersX100: totals.x100,
      playersCredited: plan.length,
      playersCreated: created,
    });
  });
  await backupNow(ctx, `import-${batchId}`);
  return buildSummary(db, batchId);
}

export function discardBatch(db: DB, batchId: number, actor: Actor): void {
  tx(db, () => {
    const batch = getBatch(db, batchId);
    if (batch.status !== 'PREVIEW') throw conflict('Chỉ hủy được lô đang ở bước xem trước.', 'BATCH_NOT_PREVIEW');
    run(db, `UPDATE import_batches SET status = 'DISCARDED' WHERE id = :id`, { id: batchId });
    audit(db, actor, 'IMPORT_DISCARD', { type: 'import_batch', id: batchId }, { fileName: batch.fileName });
  });
}

export interface RollbackImpact {
  playerId: number;
  username: string;
  deltaX100: number;
  balanceNowX100: number;
  balanceAfterX100: number;
}

/** Xem trước ảnh hưởng của hoàn tác: ai bị trừ bao nhiêu, ai sẽ bị âm số dư. */
export function rollbackPreview(db: DB, batchId: number): { players: RollbackImpact[]; negative: RollbackImpact[] } {
  const batch = getBatch(db, batchId);
  if (batch.status !== 'COMMITTED') throw conflict('Chỉ hoàn tác được lô đã cộng voucher.', 'BATCH_NOT_COMMITTED');
  const players = all<RollbackImpact>(
    db,
    `SELECT l.player_id AS playerId, p.username, SUM(l.delta_x100) AS deltaX100, p.balance_x100 AS balanceNowX100,
            p.balance_x100 - SUM(l.delta_x100) AS balanceAfterX100
     FROM voucher_ledger l JOIN players p ON p.id = l.player_id
     WHERE l.batch_id = :id AND l.type = 'IMPORT_EARN'
     GROUP BY l.player_id ORDER BY p.username`,
    { id: batchId },
  );
  return { players, negative: players.filter((p) => p.balanceAfterX100 < 0) };
}

/** Hoàn tác: ghi nhật ký ngược thay vì xóa; các dòng của lô hết hiệu lực nên import lại được. */
export async function rollbackBatch(ctx: Ctx, batchId: number, reason: string, actor: Actor): Promise<ImportSummary> {
  const { db } = ctx;
  if (!reason.trim()) throw badRequest('Vui lòng nhập lý do hoàn tác.');
  tx(db, () => {
    const batch = getBatch(db, batchId);
    if (batch.status !== 'COMMITTED') throw conflict('Chỉ hoàn tác được lô đã cộng voucher.', 'BATCH_NOT_COMMITTED');
    const entries = all<{ player_id: number; delta_x100: number; amount_vnd: number; topup_count: number; business_date: string }>(
      db,
      `SELECT player_id, delta_x100, amount_vnd, topup_count, business_date FROM voucher_ledger
       WHERE batch_id = :id AND type = 'IMPORT_EARN' ORDER BY id`,
      { id: batchId },
    );
    for (const e of entries) {
      applyLedger(db, {
        playerId: e.player_id,
        type: 'IMPORT_ROLLBACK',
        deltaX100: -e.delta_x100,
        amountVnd: -e.amount_vnd,
        topupCount: -e.topup_count,
        businessDate: e.business_date,
        batchId,
        note: reason.trim(),
        actor,
      });
      run(
        db,
        `UPDATE players SET lifetime_topup_vnd = lifetime_topup_vnd - :amount, lifetime_vouchers_x100 = lifetime_vouchers_x100 - :delta
         WHERE id = :id`,
        { amount: e.amount_vnd, delta: e.delta_x100, id: e.player_id },
      );
    }
    run(db, 'UPDATE import_rows SET is_active = 0 WHERE batch_id = :id', { id: batchId });
    run(
      db,
      `UPDATE import_batches SET status = 'ROLLED_BACK', rolled_back_by = :by, rolled_back_at = :at, rollback_reason = :reason WHERE id = :id`,
      { by: actor.id, at: nowVN(), reason: reason.trim(), id: batchId },
    );
    audit(db, actor, 'IMPORT_ROLLBACK', { type: 'import_batch', id: batchId }, { fileName: batch.fileName, reason: reason.trim() });
  });
  await backupNow(ctx, `rollback-${batchId}`);
  return buildSummary(db, batchId);
}
