/**
 * Sao chép chữ và âm báo cho máy quầy.
 * Máy quầy mở trang qua http://<ip LAN> (không phải https), nên navigator.clipboard có thể không dùng được: có cách dự phòng.
 */

export async function copyText(text: string): Promise<boolean> {
  try {
    if (window.isSecureContext && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* dùng cách dự phòng bên dưới */
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

const SOUND_KEY = 'nv_admin_sound';

export function soundEnabled(): boolean {
  return localStorage.getItem(SOUND_KEY) !== 'off';
}

export function setSoundEnabled(on: boolean): void {
  localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
}

let audio: AudioContext | null = null;

/**
 * Trình duyệt chỉ cho phát âm thanh sau khi người dùng đã bấm vào trang ít nhất một lần.
 * Gọi hàm này trong một sự kiện bấm để mở khóa sẵn.
 */
export function unlockSound(): void {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
  } catch {
    /* trình duyệt không hỗ trợ: bỏ qua */
  }
}

/** Ba tiếng "ting" ngắn, không cần file âm thanh. */
export function playChime(): void {
  if (!soundEnabled()) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
    const t0 = audio.currentTime;
    [880, 1175, 1568].forEach((freq, i) => {
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t = t0 + i * 0.18;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      osc.connect(gain).connect(audio!.destination);
      osc.start(t);
      osc.stop(t + 0.4);
    });
  } catch {
    /* bỏ qua */
  }
}
