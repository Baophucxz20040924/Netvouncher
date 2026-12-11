import type { FnetSource } from './source.ts';

const TTL_MS = 10_000;
const cache = new Map<string, { uid: number | null; at: number }>();

/** IPv4 của máy trạm (bỏ tiền tố "::ffff:" khi Node nghe trên IPv6). */
export function clientIp(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

/** UserId FNet đang ngồi máy có IP này; nhớ 10 giây để không hỏi MySQL mỗi request. */
export async function userAtIp(source: FnetSource, ip: string): Promise<number | null> {
  const key = clientIp(ip);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.uid;
  const uid = await source.userAtIp(key);
  cache.set(key, { uid, at: Date.now() });
  return uid;
}

export function clearMachineCache(): void {
  cache.clear();
}
