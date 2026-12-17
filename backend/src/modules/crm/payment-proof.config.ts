/**
 * Pengaturan verifikasi bukti pembayaran per pipeline (`pipelines.paymentProofConfig`).
 * AI hanya MEMBACA gambar; keputusan cocok/tidak dibuat oleh aturan di kode berdasarkan
 * daftar nominal sah di sini.
 */
export interface PaymentAmount { label: string; amount: number }
export interface PaymentProofConfig {
  enabled: boolean;
  /** Nominal yang dianggap sah (mis. booking & harga paket). */
  amounts: PaymentAmount[];
  /** Selisih nominal yang masih dianggap sama (Rp), mis. biaya admin. */
  tolerance: number;
  /** Bukti lebih tua dari N hari dianggap tidak wajar. */
  maxAgeDays: number;
  /** Kata kunci nama/bank penerima yang sah (kosong = tidak dicek). */
  receivers: string[];
  /** Model untuk membaca gambar (provider sama dengan agent). null = model agent. */
  visionModel: string | null;
}

const toInt = (v: unknown) => Math.round(Number(String(v ?? '').replace(/[^\d]/g, ''))) || 0;

export function normalizePaymentProofConfig(raw: unknown): PaymentProofConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<PaymentProofConfig>;
  const amounts = (Array.isArray(r.amounts) ? r.amounts : [])
    .map(a => ({ label: String(a?.label ?? '').trim().slice(0, 60), amount: toInt(a?.amount) }))
    .filter(a => a.amount > 0)
    .slice(0, 20);
  const receivers = (Array.isArray(r.receivers) ? r.receivers : [])
    .map(x => String(x ?? '').trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, 10);
  const model = typeof r.visionModel === 'string' && r.visionModel.trim() ? r.visionModel.trim().slice(0, 120) : null;
  return {
    enabled: r.enabled === true,
    amounts,
    tolerance: Math.min(1_000_000, Math.max(0, toInt(r.tolerance))),
    maxAgeDays: Math.min(60, Math.max(1, toInt(r.maxAgeDays) || 3)),
    receivers,
    visionModel: model,
  };
}
