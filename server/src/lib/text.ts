/** Chuẩn hóa Unicode NFC, gộp khoảng trắng, cắt hai đầu. */
export function normText(s: unknown): string {
  return String(s ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Khóa so sánh không phân biệt hoa thường. */
export function normKey(s: unknown): string {
  return normText(s).toLowerCase();
}

/** Tên đăng nhập dùng để so khớp: chữ HOA, không khoảng trắng thừa. */
export function normUsername(s: unknown): string {
  return normText(s).toUpperCase();
}

export function tokens(s: unknown): string[] {
  return normKey(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Kiểm tra `text` có chứa cụm từ khóa `keyword` như một (chuỗi) từ trọn vẹn — "km" không khớp "kmart". */
export function containsKeyword(text: unknown, keyword: string): boolean {
  const t = tokens(text);
  const k = tokens(keyword);
  if (k.length === 0) return false;
  outer: for (let i = 0; i <= t.length - k.length; i++) {
    for (let j = 0; j < k.length; j++) {
      if (t[i + j] !== k[j]) continue outer;
    }
    return true;
  }
  return false;
}

/** Hiển thị số voucher (lưu ×100) theo kiểu Việt Nam: 640 -> "6,4". */
export function formatVoucher(x100: number): string {
  return (x100 / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

export function formatVnd(n: number): string {
  return `${n.toLocaleString('vi-VN')}đ`;
}
