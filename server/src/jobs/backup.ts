import fs from 'node:fs';
import path from 'node:path';
import { backup } from 'node:sqlite';
import type { Ctx } from '../context.ts';
import { fileStamp, todayVN } from '../lib/time.ts';

const KEEP = 30;

function backupDir(ctx: Ctx): string {
  return path.join(ctx.config.dataDir, 'backups');
}

/** Sao lưu CSDL (SQLite online backup) và chỉ giữ 30 bản mới nhất. Lỗi sao lưu không làm hỏng thao tác chính. */
export async function backupNow(ctx: Ctx, reason: string): Promise<string | null> {
  if (!ctx.config.backups) return null;
  try {
    const dir = backupDir(ctx);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `netvoucher-${fileStamp()}-${reason}.db`);
    await backup(ctx.db, file);
    const files = fs
      .readdirSync(dir)
      .filter((f) => /^netvoucher-.*\.db$/.test(f))
      .sort();
    for (const old of files.slice(0, Math.max(0, files.length - KEEP))) {
      fs.rmSync(path.join(dir, old), { force: true });
    }
    ctx.log.info({ file }, 'Đã sao lưu CSDL');
    return file;
  } catch (err) {
    ctx.log.error({ err }, 'Sao lưu CSDL thất bại');
    return null;
  }
}

/** Máy tính tiền tắt mỗi tối nên sao lưu lúc khởi động, tối đa một bản mỗi ngày. */
export async function startupBackup(ctx: Ctx): Promise<void> {
  if (!ctx.config.backups) return;
  const dir = backupDir(ctx);
  const today = todayVN().replace(/-/g, '');
  const hasToday = fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.startsWith(`netvoucher-${today}-`));
  if (!hasToday) await backupNow(ctx, 'startup');
}
