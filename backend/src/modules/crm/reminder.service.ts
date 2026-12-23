import prisma from '../../config/database';
import logger from '../../utils/logger';
import { Prisma } from '@prisma/client';
import { createError } from '../../middlewares/error.middleware';
import { getIO } from '../../sockets/socket.server';
import { dealScope, emitDeal, ownedDeal, Viewer } from './pipeline.service';

const TICK_MS = 60_000;
const MAX_OPEN_PER_DEAL = 20;
const DAY = 86_400_000;

const when = (d: Date) => d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' WIB';
const cleanNote = (n: unknown) => String(n ?? '').trim().slice(0, 500) || null;

function parseDue(raw: unknown) {
  const d = new Date(String(raw ?? ''));
  if (Number.isNaN(d.getTime())) throw createError('Waktu pengingat tidak valid', 400);
  if (d.getTime() < Date.now() - 60_000) throw createError('Waktu pengingat sudah lewat', 400);
  if (d.getTime() > Date.now() + 730 * DAY) throw createError('Waktu pengingat maksimal 2 tahun ke depan', 400);
  return d;
}

async function ownedReminder(v: Viewer, id: string) {
  const r = await prisma.dealReminder.findFirst({ where: { id, deal: dealScope(v) }, include: { deal: { select: { id: true, pipelineId: true } } } });
  if (!r) throw createError('Pengingat tidak ditemukan', 404);
  return r;
}

const log = (dealId: string, userId: string, message: string) =>
  prisma.dealActivity.create({ data: { dealId, type: 'UPDATE', actor: 'USER', userId, message } });

export const reminderService = {
  /** Pengingat yang belum selesai sampai batas waktu `until`. Agen hanya melihat tugasnya sendiri. */
  async due(v: Viewer, pipelineId: string, until?: string) {
    const limit = new Date(until ?? '');
    const mine: Prisma.DealReminderWhereInput = v.role === 'AGENT'
      ? { OR: [{ deal: { ownerId: v.userId } }, { createdById: v.userId, deal: { ownerId: null } }] }
      : {};
    return prisma.dealReminder.findMany({
      where: {
        AND: [{ companyId: v.companyId, doneAt: null, deal: { pipelineId }, dueAt: { lte: Number.isNaN(limit.getTime()) ? new Date(Date.now() + DAY) : limit } }, mine],
      },
      select: {
        id: true, dealId: true, note: true, dueAt: true,
        deal: { select: { title: true, contact: { select: { name: true, phone: true } }, owner: { select: { id: true, name: true } } } },
      },
      orderBy: { dueAt: 'asc' }, take: 200,
    });
  },

  async create(v: Viewer, dealId: string, dto: { dueAt?: string; note?: string }) {
    const deal = await ownedDeal(v, dealId);
    const dueAt = parseDue(dto.dueAt);
    if (await prisma.dealReminder.count({ where: { dealId, doneAt: null } }) >= MAX_OPEN_PER_DEAL) {
      throw createError(`Maksimal ${MAX_OPEN_PER_DEAL} pengingat aktif per deal`, 400);
    }
    const note = cleanNote(dto.note);
    const r = await prisma.dealReminder.create({ data: { companyId: v.companyId, dealId, createdById: v.userId, dueAt, note } });
    await log(dealId, v.userId, `Membuat pengingat ${when(dueAt)}${note ? `: ${note}` : ''}`);
    emitDeal(v.companyId, dealId, deal.pipelineId);
    return r;
  },

  /** Selesaikan (`done`) atau jadwalkan ulang (`dueAt`). */
  async update(v: Viewer, id: string, dto: { done?: boolean; dueAt?: string; note?: string }) {
    const r = await ownedReminder(v, id);
    if (r.doneAt) throw createError('Pengingat sudah selesai', 400);
    const suffix = r.note ? `: ${r.note}` : '';
    if (dto.done) {
      const { count } = await prisma.dealReminder.updateMany({ where: { id, doneAt: null }, data: { doneAt: new Date() } });
      if (count) {
        await prisma.deal.update({ where: { id: r.dealId }, data: { lastActivityAt: new Date() } });
        await log(r.dealId, v.userId, `Follow-up selesai${suffix}`);
      }
    } else {
      const dueAt = parseDue(dto.dueAt);
      await prisma.dealReminder.update({ where: { id }, data: { dueAt, notifiedAt: null, ...(dto.note !== undefined ? { note: cleanNote(dto.note) } : {}) } });
      await log(r.dealId, v.userId, `Mengubah pengingat ke ${when(dueAt)}${suffix}`);
    }
    emitDeal(v.companyId, r.dealId, r.deal.pipelineId);
  },

  async remove(v: Viewer, id: string) {
    const r = await ownedReminder(v, id);
    await prisma.dealReminder.delete({ where: { id } });
    await log(r.dealId, v.userId, `Menghapus pengingat ${when(r.dueAt)}`);
    emitDeal(v.companyId, r.dealId, r.deal.pipelineId);
  },
};

/**
 * Kirim notifikasi pengingat yang jatuh tempo. Penerima yang sedang offline tidak
 * ditandai terkirim, jadi notifikasinya muncul begitu ia membuka aplikasi.
 */
export async function sendDueReminders() {
  const io = getIO();
  const due = await prisma.dealReminder.findMany({
    where: { doneAt: null, notifiedAt: null, dueAt: { lte: new Date(), gte: new Date(Date.now() - 7 * DAY) } },
    include: { deal: { select: { title: true, owner: { select: { id: true, isActive: true } } } } },
    orderBy: { dueAt: 'desc' }, take: 500,
  });
  const online = new Map<string, boolean>();
  for (const r of due) {
    const to = r.deal.owner?.isActive ? r.deal.owner.id : r.createdById;
    if (!online.has(to)) online.set(to, (await io.in(`user:${to}`).fetchSockets()).length > 0);
    if (!online.get(to)) continue;
    const { count } = await prisma.dealReminder.updateMany({ where: { id: r.id, notifiedAt: null, doneAt: null }, data: { notifiedAt: new Date() } });
    if (!count) continue;
    io.to(`user:${to}`).emit('notification', {
      type: 'DEAL_REMINDER', title: `Follow-up: ${r.deal.title}`, body: r.note || `Dijadwalkan ${when(r.dueAt)}`, link: `/pipeline?deal=${r.dealId}`,
    });
  }
}

let timer: NodeJS.Timeout | null = null;
export function startReminders() {
  if (timer) return;
  timer = setInterval(() => void sendDueReminders().catch(err => logger.error('Deal reminder tick failed', err)), TICK_MS);
}
