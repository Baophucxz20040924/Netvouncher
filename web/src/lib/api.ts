export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type Area = 'player' | 'admin';

/** Phát sự kiện khi phiên hết hạn để khu tương ứng quay về trang đăng nhập. */
export const AUTH_EVENT = 'nv:auth';

export async function api<T>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined || opts.form ? 'POST' : 'GET');
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  });
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) {
    const err = data?.error ?? {};
    const area: Area = path.startsWith('/admin') ? 'admin' : 'player';
    if (res.status === 401 || err.code === 'PASSWORD_CHANGE_REQUIRED' || err.code === 'ACCOUNT_LOCKED') {
      window.dispatchEvent(new CustomEvent(AUTH_EVENT, { detail: { area, code: err.code ?? 'UNAUTHORIZED' } }));
    }
    throw new ApiError(res.status, err.code ?? 'ERROR', err.message ?? `Lỗi ${res.status}`, err.details);
  }
  return data as T;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof TypeError) return 'Không kết nối được tới máy tính tiền. Hãy kiểm tra máy tính tiền đã bật chưa.';
  return e instanceof Error ? e.message : 'Có lỗi xảy ra.';
}
