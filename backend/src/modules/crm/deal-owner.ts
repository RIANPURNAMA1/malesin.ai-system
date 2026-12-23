import prisma from '../../config/database';
import { emitDeal } from './pipeline.service';

/**
 * Isi pemilik deal terbuka yang masih kosong dari agen yang memegang chat.
 * `fallbackUserId` dipakai bila chat belum di-assign (mis. agen yang membalas).
 * Pemilik yang sudah ada tidak pernah ditimpa.
 */
export async function syncDealOwner(conversationId: string, fallbackUserId?: string | null) {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { companyId: true, contactId: true, assignments: { where: { unassignedAt: null }, orderBy: { assignedAt: 'desc' }, take: 1, select: { userId: true } } },
  });
  const userId = conv?.assignments[0]?.userId ?? fallbackUserId;
  if (!conv || !userId) return;
  const where = { companyId: conv.companyId, contactId: conv.contactId, status: 'OPEN', ownerId: null };
  const deals = await prisma.deal.findMany({ where, select: { id: true, pipelineId: true } });
  if (!deals.length) return;
  const user = await prisma.user.findFirst({ where: { id: userId, companyId: conv.companyId, isActive: true }, select: { name: true } });
  if (!user) return;
  for (const d of deals) {
    // Syarat ownerId null diulang supaya dua kejadian bersamaan tidak saling menimpa.
    const { count } = await prisma.deal.updateMany({ where: { id: d.id, ownerId: null }, data: { ownerId: userId } });
    if (!count) continue;
    await prisma.dealActivity.create({ data: { dealId: d.id, type: 'UPDATE', actor: 'SYSTEM', message: `Pemilik diisi otomatis: ${user.name} (menangani chat)` } });
    emitDeal(conv.companyId, d.id, d.pipelineId);
  }
}
