/**
 * Antrean giliran balasan AI per kanal (nomor WhatsApp / akun).
 *
 * Kalau beberapa pelanggan mengirim pesan bersamaan, AI tidak mulai membalas
 * semuanya serentak: tiap percakapan mendapat giliran mulai berjarak beberapa
 * detik. Hanya awal prosesnya yang dijeda, jadi balasan panjang di satu chat
 * tidak menahan chat lain. Kanal yang sepi langsung dapat giliran.
 */

/** Antrean sepanjang ini ke atas dipercepat supaya pelanggan terakhir tidak menunggu terlalu lama. */
const LONG_BACKLOG_MS = 60_000;
const FAST_GAP_MS = 1_000;

/** Waktu mulai giliran terakhir yang sudah dipesan, per kanal. */
const lastSlot = new Map<string, number>();

/** Pesan giliran berikutnya. Mengembalikan lama tunggu (ms); 0 = boleh langsung mulai. */
export function reserveReplyTurn(channelId: string, gapSeconds: number, now = Date.now()): number {
  if (gapSeconds <= 0) return 0;
  const last = lastSlot.get(channelId);
  let slot = now;
  if (last !== undefined) {
    // Jeda diacak 80–120% supaya ritmenya tidak terlihat seperti mesin.
    const gap = gapSeconds * 1000 * (0.8 + Math.random() * 0.4);
    slot = Math.max(now, last + (last - now >= LONG_BACKLOG_MS ? Math.min(gap, FAST_GAP_MS) : gap));
  }
  lastSlot.set(channelId, slot);
  return slot - now;
}
