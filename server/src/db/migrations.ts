/**
 * Migration theo thứ tự; phần tử thứ i nâng CSDL từ phiên bản i lên i+1 (PRAGMA user_version).
 * Không sửa migration đã phát hành — luôn thêm migration mới.
 *
 * Quy ước: tiền là số nguyên VND; voucher là số nguyên đơn vị 0,01 voucher (cột *_x100).
 */
export const MIGRATIONS: string[] = [
  /* 1 — lược đồ ban đầu */ `
CREATE TABLE staff_accounts (
  id                   INTEGER PRIMARY KEY,
  username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name         TEXT NOT NULL,
  password_hash        TEXT NOT NULL,
  role                 TEXT NOT NULL CHECK (role IN ('ADMIN','STAFF')),
  must_change_password INTEGER NOT NULL DEFAULT 0,
  is_active            INTEGER NOT NULL DEFAULT 1,
  created_at           TEXT NOT NULL,
  last_login_at        TEXT
);

CREATE TABLE import_batches (
  id                  INTEGER PRIMARY KEY,
  file_name           TEXT NOT NULL,
  file_sha256         TEXT NOT NULL,
  file_path           TEXT,
  status              TEXT NOT NULL CHECK (status IN ('PREVIEW','COMMITTED','DISCARDED','ROLLED_BACK')),
  sheet_name          TEXT,
  date_from           TEXT,
  date_to             TEXT,
  rows_total          INTEGER NOT NULL DEFAULT 0,
  rows_counted        INTEGER NOT NULL DEFAULT 0,
  rows_skipped        INTEGER NOT NULL DEFAULT 0,
  total_vnd           INTEGER NOT NULL DEFAULT 0,
  total_vouchers_x100 INTEGER NOT NULL DEFAULT 0,
  players_credited    INTEGER NOT NULL DEFAULT 0,
  players_created     INTEGER NOT NULL DEFAULT 0,
  vnd_per_voucher     INTEGER,
  uploaded_by         INTEGER REFERENCES staff_accounts(id),
  uploaded_at         TEXT NOT NULL,
  committed_by        INTEGER REFERENCES staff_accounts(id),
  committed_at        TEXT,
  rolled_back_by      INTEGER REFERENCES staff_accounts(id),
  rolled_back_at      TEXT,
  rollback_reason     TEXT
);
CREATE UNIQUE INDEX ux_batches_sha_committed ON import_batches(file_sha256) WHERE status = 'COMMITTED';

CREATE TABLE players (
  id                     INTEGER PRIMARY KEY,
  username               TEXT NOT NULL UNIQUE,
  display_name           TEXT NOT NULL,
  password_hash          TEXT,              -- NULL = đang dùng mật khẩu mặc định trong Cài đặt
  must_change_password   INTEGER NOT NULL DEFAULT 1,
  status                 TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','LOCKED')),
  balance_x100           INTEGER NOT NULL DEFAULT 0,
  lifetime_topup_vnd     INTEGER NOT NULL DEFAULT 0,
  lifetime_vouchers_x100 INTEGER NOT NULL DEFAULT 0,
  created_via            TEXT NOT NULL CHECK (created_via IN ('IMPORT','MANUAL')),
  created_batch_id       INTEGER REFERENCES import_batches(id),
  created_at             TEXT NOT NULL,
  last_login_at          TEXT,
  password_changed_at    TEXT
);

CREATE TABLE import_rows (
  id           INTEGER PRIMARY KEY,
  batch_id     INTEGER NOT NULL REFERENCES import_batches(id),
  row_number   INTEGER NOT NULL,
  username_raw TEXT,
  username     TEXT,
  txn_date     TEXT,
  txn_time     TEXT,
  source       TEXT,
  amount_vnd   INTEGER,
  method       TEXT,
  staff_name   TEXT,
  parse_error  TEXT,             -- lỗi đọc dữ liệu (cố định), NULL nếu dòng đọc được
  fingerprint  TEXT,
  result       TEXT NOT NULL,    -- COUNTED | SKIPPED_SOURCE | SKIPPED_BONUS | SKIPPED_WALKIN | SKIPPED_INVALID | SKIPPED_DUPLICATE
  skip_reason  TEXT,
  player_id    INTEGER REFERENCES players(id),
  is_active    INTEGER NOT NULL DEFAULT 0  -- 1 khi lô đã cộng và chưa hoàn tác
);
CREATE INDEX ix_rows_batch ON import_rows(batch_id, row_number);
CREATE UNIQUE INDEX ux_rows_fingerprint_active ON import_rows(fingerprint) WHERE result = 'COUNTED' AND is_active = 1;

CREATE TABLE shop_items (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  image_path  TEXT,
  category    TEXT NOT NULL DEFAULT '',
  price_x100  INTEGER NOT NULL CHECK (price_x100 >= 10),
  stock       INTEGER CHECK (stock IS NULL OR stock >= 0),   -- NULL = không giới hạn
  is_active   INTEGER NOT NULL DEFAULT 1,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE redemptions (
  id              INTEGER PRIMARY KEY,
  code            TEXT UNIQUE,
  player_id       INTEGER NOT NULL REFERENCES players(id),
  item_id         INTEGER NOT NULL REFERENCES shop_items(id),
  item_name       TEXT NOT NULL,
  unit_price_x100 INTEGER NOT NULL,
  quantity        INTEGER NOT NULL CHECK (quantity > 0),
  total_x100      INTEGER NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('PENDING','FULFILLED','CANCELLED','REJECTED')),
  reason          TEXT,
  created_at      TEXT NOT NULL,
  handled_by      INTEGER REFERENCES staff_accounts(id),
  handled_at      TEXT
);
CREATE INDEX ix_redemptions_status ON redemptions(status, id);
CREATE INDEX ix_redemptions_player ON redemptions(player_id, id);

CREATE TABLE voucher_ledger (
  id                 INTEGER PRIMARY KEY,
  player_id          INTEGER NOT NULL REFERENCES players(id),
  type               TEXT NOT NULL CHECK (type IN ('IMPORT_EARN','IMPORT_ROLLBACK','REDEEM','REDEEM_REFUND','ADJUST')),
  delta_x100         INTEGER NOT NULL,
  balance_after_x100 INTEGER NOT NULL,
  amount_vnd         INTEGER,
  topup_count        INTEGER,
  business_date      TEXT,
  batch_id           INTEGER REFERENCES import_batches(id),
  redemption_id      INTEGER REFERENCES redemptions(id),
  note               TEXT,
  actor_type         TEXT NOT NULL,
  actor_id           INTEGER,
  created_at         TEXT NOT NULL
);
CREATE INDEX ix_ledger_player ON voucher_ledger(player_id, id);
CREATE INDEX ix_ledger_date ON voucher_ledger(business_date);
CREATE INDEX ix_ledger_batch ON voucher_ledger(batch_id);

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,   -- SHA-256 của token trong cookie
  account_type TEXT NOT NULL CHECK (account_type IN ('PLAYER','STAFF')),
  account_id   INTEGER NOT NULL,
  created_at   TEXT NOT NULL,
  last_seen_ms INTEGER NOT NULL,
  expires_ms   INTEGER NOT NULL,
  ip           TEXT,
  user_agent   TEXT
);
CREATE INDEX ix_sessions_account ON sessions(account_type, account_id);

CREATE TABLE audit_logs (
  id          INTEGER PRIMARY KEY,
  actor_type  TEXT NOT NULL,
  actor_id    INTEGER,
  actor_name  TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   INTEGER,
  details     TEXT,
  ip          TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_by INTEGER,
  updated_at TEXT NOT NULL
);
`,
  /* 2 — đọc trực tiếp CSDL FNet (MySQL): voucher theo UserId của FNet, tên học từ file Excel */ `
-- 0 = hội viên FNet chưa biết tên đăng nhập (FNet mã hóa tên trong CSDL); tên tạm là "#<UserId>".
ALTER TABLE players ADD COLUMN name_confirmed INTEGER NOT NULL DEFAULT 1;
ALTER TABLE sessions ADD COLUMN via TEXT NOT NULL DEFAULT 'PASSWORD';  -- PASSWORD | MACHINE
ALTER TABLE sessions ADD COLUMN fnet_user_id INTEGER;                  -- phiên MACHINE: UserId FNet đang ngồi máy
ALTER TABLE sessions ADD COLUMN machine_ip TEXT;

-- Mỗi UserId của FNet thuộc về đúng một tài khoản; một tài khoản có thể có nhiều UserId (FNet có tên trùng).
CREATE TABLE fnet_users (
  fnet_user_id INTEGER PRIMARY KEY,
  player_id    INTEGER NOT NULL REFERENCES players(id),
  name_source  TEXT,          -- SEED | EXCEL | NULL (chưa biết tên)
  created_at   TEXT NOT NULL,
  named_at     TEXT
);
CREATE INDEX ix_fnet_users_player ON fnet_users(player_id);

-- Giao dịch "Tiền nạp hội viên" (PaymentType 4) đã đọc từ bảng paymenttb của FNet.
CREATE TABLE fnet_payments (
  voucher_id   INTEGER PRIMARY KEY,   -- paymenttb.VoucherId
  fnet_user_id INTEGER NOT NULL,
  txn_date     TEXT NOT NULL,
  txn_time     TEXT NOT NULL,
  amount_vnd   INTEGER NOT NULL,
  machine_name TEXT,
  read_at      TEXT NOT NULL
);
CREATE INDEX ix_fnet_payments_user_date ON fnet_payments(fnet_user_id, txn_date);
CREATE INDEX ix_fnet_payments_date ON fnet_payments(txn_date);

-- Đã cộng bao nhiêu cho mỗi (UserId, ngày): voucher tính trên tiền nạp RÒNG trong ngày, như khi import Excel.
CREATE TABLE fnet_day_credits (
  fnet_user_id    INTEGER NOT NULL,
  txn_date        TEXT NOT NULL,
  credited_x100   INTEGER NOT NULL DEFAULT 0,
  credited_vnd    INTEGER NOT NULL DEFAULT 0,
  credited_topups INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (fnet_user_id, txn_date)
);

CREATE TABLE fnet_state (
  key   TEXT PRIMARY KEY,   -- cursor | last_ok_at | last_error | last_error_at
  value TEXT
);
`,
  /* 3 — vòng quay may mắn: mỗi lượt quay trừ voucher, quà trúng chờ nhân viên trao tại quầy */ `
CREATE TABLE wheel_spins (
  id              INTEGER PRIMARY KEY,
  code            TEXT UNIQUE,
  player_id       INTEGER NOT NULL REFERENCES players(id),
  cost_x100       INTEGER NOT NULL,
  prize_id        TEXT NOT NULL,
  prize_label     TEXT NOT NULL,
  prize_kind      TEXT NOT NULL CHECK (prize_kind IN ('NONE','CREDIT','ITEM')),
  prize_value_vnd INTEGER NOT NULL DEFAULT 0,   -- CREDIT: số tiền nạp vào tài khoản; ITEM: giá vốn ước tính
  status          TEXT NOT NULL CHECK (status IN ('NONE','PENDING','FULFILLED')),
  created_at      TEXT NOT NULL,
  handled_by      INTEGER REFERENCES staff_accounts(id),
  handled_at      TEXT
);
CREATE INDEX ix_spins_status ON wheel_spins(status, id);
CREATE INDEX ix_spins_player ON wheel_spins(player_id, id);
`,
  /* 4 — thưởng tiền vòng quay được tự xác nhận khi quầy tặng tiền trên FNet kèm ghi chú mã VQ */ `
ALTER TABLE wheel_spins ADD COLUMN fnet_voucher_id INTEGER;   -- paymenttb.VoucherId của lần tặng tiền đã xác nhận lượt này
`,
  /* 5 — cộng dồn nhiều lần tặng tiền cho một mã VQ: thiếu thì tặng thêm, đủ thì tự chuyển Đã trao */ `
CREATE TABLE wheel_spin_gifts (
  id              INTEGER PRIMARY KEY,
  spin_id         INTEGER NOT NULL REFERENCES wheel_spins(id),
  fnet_voucher_id INTEGER NOT NULL,              -- paymenttb.VoucherId của lần tặng tiền
  amount_vnd      INTEGER NOT NULL,
  created_at      TEXT NOT NULL,
  UNIQUE (spin_id, fnet_voucher_id)
);
CREATE INDEX ix_spin_gifts_spin ON wheel_spin_gifts(spin_id);
`,
  /* 6 — quà "giờ chơi" ở khu đổi quà: tự xác nhận khi quầy tặng tiền trên FNet kèm ghi chú mã DV (cộng dồn như vòng quay) */ `
ALTER TABLE shop_items ADD COLUMN credit_vnd INTEGER NOT NULL DEFAULT 0;    -- > 0: quà là tiền nạp vào tài khoản FNet, mỗi phần bao nhiêu đồng
ALTER TABLE redemptions ADD COLUMN credit_vnd INTEGER NOT NULL DEFAULT 0;   -- tổng tiền phải tặng của đơn (giá trị mỗi phần × số lượng lúc đặt)
ALTER TABLE redemptions ADD COLUMN fnet_voucher_id INTEGER;                 -- paymenttb.VoucherId của lần tặng làm đủ tiền
CREATE TABLE redemption_gifts (
  id              INTEGER PRIMARY KEY,
  redemption_id   INTEGER NOT NULL REFERENCES redemptions(id),
  fnet_voucher_id INTEGER NOT NULL,
  amount_vnd      INTEGER NOT NULL,
  created_at      TEXT NOT NULL,
  UNIQUE (redemption_id, fnet_voucher_id)
);
CREATE INDEX ix_redemption_gifts_redemption ON redemption_gifts(redemption_id);
-- Quà nhóm "Giờ chơi" đặt tên dạng "10k", "20K": điền sẵn số tiền. Đơn đang chờ từ trước vẫn giao tay như cũ.
UPDATE shop_items SET credit_vnd = CAST(rtrim(trim(name), 'kK') AS INTEGER) * 1000
 WHERE category = 'Giờ chơi' AND trim(name) GLOB '[0-9]*[kK]' AND rtrim(trim(name), 'kK') NOT GLOB '*[^0-9]*';
`,
];
