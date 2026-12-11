import type { Actor } from '../context.ts';
import { run, type DB } from '../db/connection.ts';
import { nowVN } from '../lib/time.ts';

/** Ghi nhật ký thao tác. Gọi bên trong cùng transaction với thao tác chính khi có thể. */
export function audit(
  db: DB,
  actor: Actor,
  action: string,
  target: { type?: string; id?: number | null } = {},
  details?: unknown,
): void {
  run(
    db,
    `INSERT INTO audit_logs(actor_type, actor_id, actor_name, action, target_type, target_id, details, ip, created_at)
     VALUES (:actorType, :actorId, :actorName, :action, :targetType, :targetId, :details, :ip, :at)`,
    {
      actorType: actor.type,
      actorId: actor.id,
      actorName: actor.name,
      action,
      targetType: target.type ?? null,
      targetId: target.id ?? null,
      details: details === undefined ? null : JSON.stringify(details),
      ip: actor.ip ?? null,
      at: nowVN(),
    },
  );
}
