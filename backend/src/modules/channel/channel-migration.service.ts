import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { createError } from '../../middlewares/error.middleware';
import { ChannelService } from './channel.service';

/**
 * Pindahkan data satu kanal WhatsApp ke kanal WhatsApp lain (mis. dari WhatsApp
 * Unofficial ke WhatsApp Business resmi) supaya riwayat chat, kontak, deal, dan
 * analytics tidak hilang saat kanal lama dihapus.
 *
 * - Percakapan dipindah ke kanal tujuan (pesan, label, penugasan ikut).
 * - Kalau kontak yang sama sudah punya percakapan di kanal tujuan, keduanya digabung.
 * - Kontak, deal & pipeline tidak disentuh (terikat ke kontak, bukan kanal).
 * - Riwayat broadcast ikut dipindah (kalau tidak, akan terhapus bersama kanal lama).
 */

const CHUNK = 500;
const ZERNIO_KEYS = ['provider', 'zernioAccountId', 'zernioProfileId', 'phone', 'sandbox', 'username'];

const chunks = <T,>(arr: T[], n = CHUNK) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

export interface MigrationOptions {
  targetChannelId: string;
  /** Salin pengaturan kanal lama (AI Agent, routing, perilaku balasan) ke kanal tujuan. */
  copySettings?: boolean;
  /** Hapus kanal lama setelah data berhasil dipindah. */
  deleteSource?: boolean;
  /** Hanya hitung, tidak mengubah apa pun. */
  dryRun?: boolean;
}

export interface MigrationSummary {
  source: { id: string; name: string; type: string };
  target: { id: string; name: string; type: string };
  conversations: number;
  messages: number;
  contacts: number;
  broadcasts: number;
  /** Percakapan yang digabung ke percakapan yang sudah ada di kanal tujuan. */
  merged: number;
  /** Percakapan yang dipindah apa adanya. */
  moved: number;
  dryRun: boolean;
  sourceDeleted: boolean;
}

export async function migrateChannelData(companyId: string, sourceId: string, opts: MigrationOptions): Promise<MigrationSummary> {
  const [source, target] = await Promise.all([
    prisma.channel.findFirst({ where: { id: sourceId, companyId } }),
    prisma.channel.findFirst({ where: { id: opts.targetChannelId, companyId } }),
  ]);
  if (!source || !target) throw createError('Kanal tidak ditemukan', 404);
  if (source.id === target.id) throw createError('Kanal asal dan tujuan tidak boleh sama', 400);
  if (!['WHATSAPP', 'WHATSAPP_UNOFFICIAL'].includes(source.type)) throw createError('Hanya kanal WhatsApp yang bisa dipindahkan datanya', 400);
  if (target.type !== 'WHATSAPP') throw createError('Kanal tujuan harus WhatsApp Business (resmi)', 400);

  const srcConvs = await prisma.conversation.findMany({
    where: { channelId: source.id, companyId },
    select: { id: true, contactId: true, createdAt: true, lastMessageAt: true },
  });
  const contactIds = [...new Set(srcConvs.map(c => c.contactId))];

  // Percakapan kanal tujuan milik kontak yang sama (ambil yang terbaru) → digabung.
  const tgtByContact = new Map<string, string>();
  for (const part of chunks(contactIds)) {
    const rows = await prisma.conversation.findMany({
      where: { channelId: target.id, companyId, contactId: { in: part } },
      orderBy: { lastMessageAt: 'asc' },
      select: { id: true, contactId: true },
    });
    rows.forEach(r => tgtByContact.set(r.contactId, r.id)); // urut naik: yang terakhir menimpa = terbaru
  }
  const mergePairs = srcConvs.filter(c => tgtByContact.has(c.contactId));
  const moveIds = srcConvs.filter(c => !tgtByContact.has(c.contactId)).map(c => c.id);

  const [messages, broadcasts] = await Promise.all([
    prisma.message.count({ where: { conversation: { channelId: source.id, companyId } } }),
    prisma.broadcast.count({ where: { channelId: source.id, companyId } }),
  ]);

  const summary: MigrationSummary = {
    source: { id: source.id, name: source.name, type: source.type },
    target: { id: target.id, name: target.name, type: target.type },
    conversations: srcConvs.length,
    messages,
    contacts: contactIds.length,
    broadcasts,
    merged: mergePairs.length,
    moved: moveIds.length,
    dryRun: !!opts.dryRun,
    sourceDeleted: false,
  };
  if (opts.dryRun) return summary;

  await prisma.$transaction(
    async tx => {
      // 1. Percakapan tanpa pasangan: cukup ganti kanal.
      for (const part of chunks(moveIds)) {
        await tx.conversation.updateMany({ where: { id: { in: part } }, data: { channelId: target.id } });
      }

      // 2. Percakapan dengan pasangan: gabungkan ke percakapan di kanal tujuan.
      for (const src of mergePairs) {
        const tgtId = tgtByContact.get(src.contactId)!;
        const [s, t] = await Promise.all([
          tx.conversation.findUnique({ where: { id: src.id } }),
          tx.conversation.findUnique({ where: { id: tgtId } }),
        ]);
        if (!s || !t) continue;

        await tx.message.updateMany({ where: { conversationId: s.id }, data: { conversationId: t.id } });

        const labels = await tx.conversationLabel.findMany({ where: { conversationId: s.id }, select: { labelId: true } });
        if (labels.length) {
          await tx.conversationLabel.createMany({ data: labels.map(l => ({ conversationId: t.id, labelId: l.labelId })), skipDuplicates: true });
        }

        // Hanya boleh ada satu penugasan aktif per percakapan.
        const tgtActive = await tx.assignment.count({ where: { conversationId: t.id, unassignedAt: null } });
        if (tgtActive) await tx.assignment.updateMany({ where: { conversationId: s.id, unassignedAt: null }, data: { unassignedAt: new Date() } });
        await tx.assignment.updateMany({ where: { conversationId: s.id }, data: { conversationId: t.id } });

        const newer = (s.lastMessageAt?.getTime() ?? 0) > (t.lastMessageAt?.getTime() ?? 0) ? s : t;
        const earliest = <K extends 'createdAt' | 'firstResponseAt' | 'handedToHumanAt'>(k: K) => {
          const dates = [s[k], t[k]].filter((d): d is Date => !!d);
          return dates.length ? new Date(Math.min(...dates.map(d => d.getTime()))) : null;
        };
        await tx.conversation.update({
          where: { id: t.id },
          data: {
            lastMessage: newer.lastMessage,
            lastMessageAt: newer.lastMessageAt,
            lastReplyBy: newer.lastReplyBy,
            createdAt: earliest('createdAt') ?? t.createdAt,
            firstResponseAt: earliest('firstResponseAt'),
            handedToHumanAt: earliest('handedToHumanAt'),
            isRead: s.isRead && t.isRead,
            status: s.status === 'OPEN' || t.status === 'OPEN' ? 'OPEN' : t.status,
          },
        });
        await tx.conversation.delete({ where: { id: s.id } });
      }

      // 3. Riwayat broadcast.
      await tx.broadcast.updateMany({ where: { channelId: source.id, companyId }, data: { channelId: target.id } });

      // 4. Pengaturan kanal (AI Agent, routing, dll.); kunci koneksi Zernio kanal tujuan tetap dipakai.
      if (opts.copySettings) {
        const srcMeta = (source.metadata ?? {}) as Record<string, unknown>;
        const tgtMeta = (target.metadata ?? {}) as Record<string, unknown>;
        const carried = Object.fromEntries(Object.entries(srcMeta).filter(([k]) => !ZERNIO_KEYS.includes(k)));
        await tx.channel.update({ where: { id: target.id }, data: { metadata: { ...tgtMeta, ...carried } as Prisma.InputJsonValue } });
      }
    },
    { timeout: 5 * 60_000, maxWait: 30_000 },
  );

  // 5. Hapus kanal lama (sekarang sudah kosong, jadi tidak ada chat/kontak yang ikut terhapus).
  if (opts.deleteSource) {
    await new ChannelService().delete(companyId, source.id);
    summary.sourceDeleted = true;
  }
  return summary;
}
