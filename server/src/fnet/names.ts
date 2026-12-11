/**
 * Học tên đăng nhập cho UserId của FNet từ file "Thống kê doanh thu".
 *
 * FNet mã hóa tên trong CSDL nên không đọc được tên trực tiếp. Mỗi dòng "Tiền nạp hội viên" trong file Excel
 * khớp đúng một giao dịch trong paymenttb theo (ngày, giờ, số tiền); từ đó biết UserId nào mang tên nào.
 * Chỉ ghép tên — KHÔNG cộng hay trừ voucher (voucher lấy từ đọc trực tiếp FNet).
 */
import type { Actor } from '../context.ts';
import { all, one, run, tx, type DB } from '../db/connection.ts';
import type { ParsedRow } from '../import/excel-parser.ts';
import { normKey } from '../lib/text.ts';
import { nowVN } from '../lib/time.ts';
import { audit } from '../modules/audit.ts';
import { applyLedger } from '../modules/ledger.ts';
import { getSettings } from '../modules/settings.ts';
import type { FnetPayment } from './source.ts';

export interface NameMatch {
  fnetUserId: number;
  username: string;
  displayName: string;
}

export interface MatchResult {
  matches: NameMatch[];
  /** Dòng Excel không tìm thấy giao dịch tương ứng trong FNet. */
  unmatchedRows: Array<{ rowNumber: number; username: string; date: string | null; time: string | null; amountVnd: number | null }>;
  /** UserId khớp với nhiều tên khác nhau (không ghép, cần kiểm tra). */
  conflicts: Array<{ fnetUserId: number; usernames: string[] }>;
  rowsUsed: number;
}

/** So khớp dòng Excel với giao dịch FNet. Hàm thuần, không đụng CSDL. */
export function matchNames(rows: ParsedRow[], payments: FnetPayment[], eligibleSources: string[]): MatchResult {
  const eligible = new Set(eligibleSources.map(normKey));
  const byKey = new Map<string, FnetPayment[]>();
  for (const p of payments) {
    const k = `${p.date}|${p.time}|${p.amountVnd}`;
    const list = byKey.get(k);
    if (list) list.push(p);
    else byKey.set(k, [p]);
  }
  const used = new Set<number>();
  const names = new Map<number, Map<string, string>>(); // UserId -> username -> tên hiển thị
  const unmatchedRows: MatchResult['unmatchedRows'] = [];
  let rowsUsed = 0;
  for (const r of rows) {
    if (!eligible.has(normKey(r.source)) || !r.username || !r.date || !r.time || r.amountVnd === null) continue;
    rowsUsed += 1;
    const cands = (byKey.get(`${r.date}|${r.time}|${r.amountVnd}`) ?? []).filter((p) => !used.has(p.voucherId));
    if (!cands.length) {
      unmatchedRows.push({ rowNumber: r.rowNumber, username: r.usernameRaw, date: r.date, time: r.time, amountVnd: r.amountVnd });
      continue;
    }
    // Nhiều giao dịch cùng giây, cùng số tiền: ưu tiên UserId đã gặp với đúng tên này.
    const pick = cands.find((p) => names.get(p.fnetUserId)?.has(r.username)) ?? cands[0];
    used.add(pick.voucherId);
    const m = names.get(pick.fnetUserId) ?? new Map<string, string>();
    if (!m.has(r.username)) m.set(r.username, r.usernameRaw || r.username);
    names.set(pick.fnetUserId, m);
  }
  const matches: NameMatch[] = [];
  const conflicts: MatchResult['conflicts'] = [];
  for (const [fnetUserId, m] of names) {
    if (m.size > 1) conflicts.push({ fnetUserId, usernames: [...m.keys()].sort() });
    else {
      const [[username, displayName]] = [...m.entries()];
      matches.push({ fnetUserId, username, displayName });
    }
  }
  matches.sort((a, b) => a.fnetUserId - b.fnetUserId);
  return { matches, unmatchedRows, conflicts, rowsUsed };
}

export interface ApplyResult {
  /** Tài khoản mới tạo (chưa từng nạp kể từ khi hệ thống chạy). */
  created: number;
  /** Tài khoản "chưa xác nhận" đã được điền tên thật. */
  named: number;
  /** UserId được nối thêm vào tài khoản đã có cùng tên (FNet có tên trùng / tài khoản tạo lại). */
  linked: number;
  /** Tài khoản chưa xác nhận được gộp số dư sang tài khoản có sẵn cùng tên. */
  merged: number;
  unchanged: number;
  /** UserId đã gắn với tên khác — không đổi, cần admin kiểm tra. */
  mismatched: Array<{ fnetUserId: number; current: string; fromFile: string }>;
}

/** Ghi kết quả so khớp vào CSDL. Không cộng voucher (chỉ chuyển số dư khi gộp tài khoản trùng tên). */
export function applyNames(db: DB, matches: NameMatch[], source: 'SEED' | 'EXCEL', actor: Actor): ApplyResult {
  const res: ApplyResult = { created: 0, named: 0, linked: 0, merged: 0, unchanged: 0, mismatched: [] };
  tx(db, () => {
    const at = nowVN();
    for (const m of matches) {
      const link = one<{ player_id: number }>(db, 'SELECT player_id FROM fnet_users WHERE fnet_user_id = :u', { u: m.fnetUserId });
      const named = one<{ id: number }>(db, 'SELECT id FROM players WHERE username = :u', { u: m.username });
      if (!link) {
        let playerId = named?.id;
        if (playerId) res.linked += 1;
        else {
          playerId = run(
            db,
            `INSERT INTO players(username, display_name, password_hash, must_change_password, created_via, created_at, name_confirmed)
             VALUES (:u, :d, NULL, 1, 'IMPORT', :at, 1)`,
            { u: m.username, d: m.displayName, at },
          ).lastInsertRowid;
          res.created += 1;
        }
        run(db, 'INSERT INTO fnet_users(fnet_user_id, player_id, name_source, created_at, named_at) VALUES (:u, :p, :s, :at, :at)', {
          u: m.fnetUserId,
          p: playerId,
          s: source,
          at,
        });
        continue;
      }
      const cur = one<{ id: number; username: string; name_confirmed: number; balance_x100: number }>(
        db,
        'SELECT id, username, name_confirmed, balance_x100 FROM players WHERE id = :id',
        { id: link.player_id },
      )!;
      if (cur.name_confirmed) {
        if (cur.username === m.username) res.unchanged += 1;
        else res.mismatched.push({ fnetUserId: m.fnetUserId, current: cur.username, fromFile: m.username });
        continue;
      }
      if (!named) {
        // Tài khoản chưa xác nhận: điền tên thật, giữ nguyên số dư và lịch sử.
        run(db, 'UPDATE players SET username = :u, display_name = :d, name_confirmed = 1 WHERE id = :id', {
          u: m.username,
          d: m.displayName,
          id: cur.id,
        });
        run(db, 'UPDATE fnet_users SET name_source = :s, named_at = :at WHERE player_id = :p', { s: source, at, p: cur.id });
        res.named += 1;
        continue;
      }
      // Đã có tài khoản cùng tên (UserId khác của cùng người): chuyển số dư sang đó, nối UserId vào đó.
      if (cur.balance_x100 !== 0) {
        applyLedger(db, { playerId: cur.id, type: 'ADJUST', deltaX100: -cur.balance_x100, note: `Gộp vào tài khoản ${m.username}`, actor });
        applyLedger(db, { playerId: named.id, type: 'ADJUST', deltaX100: cur.balance_x100, note: `Gộp từ ${cur.username} (cùng tên trên FNet)`, actor });
      }
      run(db, `UPDATE redemptions SET player_id = :to WHERE player_id = :from AND status = 'PENDING'`, { to: named.id, from: cur.id });
      run(db, 'UPDATE fnet_users SET player_id = :to, name_source = :s, named_at = :at WHERE player_id = :from', {
        to: named.id,
        from: cur.id,
        s: source,
        at,
      });
      run(db, `UPDATE players SET status = 'LOCKED', display_name = :d WHERE id = :id`, { d: `Đã gộp vào ${m.username}`, id: cur.id });
      run(db, `DELETE FROM sessions WHERE account_type = 'PLAYER' AND account_id = :id`, { id: cur.id });
      res.merged += 1;
    }
    audit(db, actor, source === 'SEED' ? 'FNET_SEED_NAMES' : 'FNET_LEARN_NAMES', {}, {
      created: res.created,
      named: res.named,
      linked: res.linked,
      merged: res.merged,
      mismatched: res.mismatched.length,
    });
  });
  return res;
}

/** Hội viên chưa xác nhận tên, kèm những ngày cần xuất file Thống kê doanh thu để hệ thống học tên. */
export function unconfirmedPlayers(db: DB) {
  const players = all<{ id: number; username: string; balanceX100: number; createdAt: string }>(
    db,
    `SELECT id, username, balance_x100 AS balanceX100, created_at AS createdAt
     FROM players WHERE name_confirmed = 0 AND status = 'ACTIVE' ORDER BY id`,
  );
  return players.map((p) => {
    const links = all<{ fnet_user_id: number }>(db, 'SELECT fnet_user_id FROM fnet_users WHERE player_id = :p', { p: p.id });
    const ids = links.map((l) => l.fnet_user_id);
    const dates = all<{ d: string; machine: string | null }>(
      db,
      `SELECT txn_date AS d, MAX(machine_name) AS machine FROM fnet_payments
       WHERE fnet_user_id IN (SELECT fnet_user_id FROM fnet_users WHERE player_id = :p) AND amount_vnd > 0
       GROUP BY txn_date ORDER BY txn_date`,
      { p: p.id },
    );
    return { ...p, fnetUserIds: ids, topupDates: dates.map((d) => d.d), lastMachine: dates.at(-1)?.machine ?? null };
  });
}

export function eligibleSources(db: DB): string[] {
  return getSettings(db).eligibleSources;
}
