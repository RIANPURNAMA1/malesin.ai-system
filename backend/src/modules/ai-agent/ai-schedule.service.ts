import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { createError } from '../../middlewares/error.middleware';

/**
 * Jadwal kerja AI agent. Di luar jadwal AI diam (tidak membalas & tidak
 * mengirim follow-up); chat ditangani admin manusia.
 *
 * `days[0]` = Minggu … `days[6]` = Sabtu. Jam "HH:MM" waktu lokal `timezone`.
 * - start < end  → jam kerja di hari yang sama (mis. 08:00–17:00).
 * - end < start  → shift lewat tengah malam (mis. 17:00–08:00 berlanjut ke hari berikutnya).
 * - start = end  → aktif 24 jam di hari itu.
 */
export interface ScheduleDay {
  active: boolean;
  start: string;
  end: string;
}
export interface ScheduleConfig {
  enabled: boolean;
  timezone: string;
  days: ScheduleDay[];
}

export const SCHEDULE_TIMEZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const;

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function normalizeScheduleConfig(raw: unknown): ScheduleConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<ScheduleConfig>;
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = (Array.isArray(r.days) ? r.days[i] : undefined) as Partial<ScheduleDay> | undefined;
    return {
      active: d?.active !== undefined ? d.active === true : true,
      start: typeof d?.start === 'string' && TIME_RE.test(d.start) ? d.start : '08:00',
      end: typeof d?.end === 'string' && TIME_RE.test(d.end) ? d.end : '17:00',
    };
  });
  const timezone = (SCHEDULE_TIMEZONES as readonly string[]).includes(r.timezone as string) ? (r.timezone as string) : 'Asia/Jakarta';
  return { enabled: r.enabled === true, timezone, days };
}

/** Hari (0=Minggu) dan menit sejak 00:00 pada zona waktu jadwal. */
function localClock(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { day, minute: Number(get('hour')) * 60 + Number(get('minute')) };
}

/** true = AI boleh bekerja sekarang. Jadwal nonaktif = selalu bekerja. */
export function isWithinSchedule(raw: unknown, now: Date = new Date()): boolean {
  const cfg = normalizeScheduleConfig(raw);
  if (!cfg.enabled) return true;
  const { day, minute } = localClock(now, cfg.timezone);

  const today = cfg.days[day];
  if (today.active) {
    const s = toMinutes(today.start);
    const e = toMinutes(today.end);
    if (s === e) return true;
    if (s < e ? minute >= s && minute < e : minute >= s) return true;
  }
  // Sisa shift malam dari hari sebelumnya (mis. Senin 17:00–08:00 → Selasa 00:00–08:00).
  const prev = cfg.days[(day + 6) % 7];
  if (prev.active) {
    const s = toMinutes(prev.start);
    const e = toMinutes(prev.end);
    if (e < s && minute < e) return true;
  }
  return false;
}

export const aiScheduleService = {
  async get(companyId: string, agentId: string) {
    const agent = await prisma.aiAgent.findFirst({ where: { id: agentId, companyId }, select: { scheduleConfig: true } });
    if (!agent) throw createError('Agent tidak ditemukan', 404);
    return { config: normalizeScheduleConfig(agent.scheduleConfig), activeNow: isWithinSchedule(agent.scheduleConfig) };
  },

  async save(companyId: string, agentId: string, raw: unknown) {
    const agent = await prisma.aiAgent.findFirst({ where: { id: agentId, companyId }, select: { id: true } });
    if (!agent) throw createError('Agent tidak ditemukan', 404);
    const config = normalizeScheduleConfig(raw);
    if (config.enabled && !config.days.some(d => d.active)) {
      throw createError('Pilih minimal satu hari kerja, atau matikan jadwal kerja.', 400);
    }
    await prisma.aiAgent.update({ where: { id: agentId }, data: { scheduleConfig: config as unknown as Prisma.InputJsonValue } });
    return { config, activeNow: isWithinSchedule(config) };
  },
};
