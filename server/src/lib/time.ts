const TZ = 'Asia/Ho_Chi_Minh';

const fmt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** Thời điểm hiện tại theo giờ Việt Nam, dạng "YYYY-MM-DD HH:mm:ss". */
export function nowVN(d: Date = new Date()): string {
  return fmt.format(d).replace('T', ' ');
}

/** Ngày hiện tại theo giờ Việt Nam, dạng "YYYY-MM-DD". */
export function todayVN(d: Date = new Date()): string {
  return nowVN(d).slice(0, 10);
}

export function addDays(isoDate: string, n: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function isIsoDate(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

/** "YYYYMMDD-HHmmss" theo giờ Việt Nam, dùng cho tên file. */
export function fileStamp(d: Date = new Date()): string {
  return nowVN(d).replace(/[-:]/g, '').replace(' ', '-');
}
