import { randomUUID } from 'crypto';

export type FollowUpMode = 'TEMPLATE' | 'AI';

export interface FollowUpStep {
  id: string;
  /** Menit sejak pesan terakhir kita yang belum dibalas pelanggan. */
  delayMinutes: number;
  /** TEMPLATE = kirim teks apa adanya; AI = teks dipakai sebagai instruksi untuk AI. */
  mode: FollowUpMode;
  message: string;
}

export interface FollowUpConfig {
  enabled: boolean;
  /** Jam kirim (zona Asia/Jakarta). start === end berarti 24 jam. */
  sendStartHour: number;
  sendEndHour: number;
  steps: FollowUpStep[];
}

export const MAX_FOLLOWUP_STEPS = 5;
export const MIN_DELAY_MINUTES = 5;
export const MAX_DELAY_MINUTES = 30 * 24 * 60;
const MAX_MESSAGE_CHARS = 1000;

export const DEFAULT_FOLLOWUP_CONFIG: FollowUpConfig = {
  enabled: false,
  sendStartHour: 8,
  sendEndHour: 20,
  steps: [],
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Validasi & normalisasi konfigurasi follow-up dari form/DB. */
export function normalizeFollowUpConfig(raw: unknown): FollowUpConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_FOLLOWUP_CONFIG };
  const value = raw as Record<string, unknown>;
  const steps: FollowUpStep[] = [];
  for (const item of Array.isArray(value.steps) ? value.steps : []) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    const message = String(s.message ?? '').trim().slice(0, MAX_MESSAGE_CHARS);
    if (!message) continue;
    steps.push({
      id: typeof s.id === 'string' && s.id ? s.id : randomUUID(),
      delayMinutes: clampInt(s.delayMinutes, MIN_DELAY_MINUTES, MAX_DELAY_MINUTES, 60),
      mode: s.mode === 'AI' ? 'AI' : 'TEMPLATE',
      message,
    });
  }
  steps.sort((a, b) => a.delayMinutes - b.delayMinutes);
  return {
    enabled: value.enabled === true,
    sendStartHour: clampInt(value.sendStartHour, 0, 23, DEFAULT_FOLLOWUP_CONFIG.sendStartHour),
    sendEndHour: clampInt(value.sendEndHour, 0, 23, DEFAULT_FOLLOWUP_CONFIG.sendEndHour),
    steps: steps.slice(0, MAX_FOLLOWUP_STEPS),
  };
}
