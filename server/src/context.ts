import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from './config.ts';
import type { DB } from './db/connection.ts';
import type { FnetSource } from './fnet/source.ts';

export interface Ctx {
  db: DB;
  config: AppConfig;
  log: FastifyBaseLogger;
  /** Nguồn đọc CSDL FNet; không có = chạy kiểu cũ (import Excel cộng voucher). */
  fnet?: FnetSource;
}

/** Ai đang thực hiện thao tác — dùng cho nhật ký voucher và nhật ký thao tác. */
export interface Actor {
  type: 'STAFF' | 'PLAYER' | 'SYSTEM';
  id: number | null;
  name: string;
  ip?: string;
}

export const SYSTEM_ACTOR: Actor = { type: 'SYSTEM', id: null, name: 'Hệ thống' };
