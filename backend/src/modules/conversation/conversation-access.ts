import { Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { createError } from '../../middlewares/error.middleware';
import { AuthRequest } from '../../types/express.d';

/**
 * Akses chat per role. OWNER/ADMIN melihat semua chat perusahaan.
 * AGENT hanya melihat chat yang di-assign ke dirinya, atau chat dari kanal
 * WhatsApp yang dia hubungkan sendiri (channel.metadata.ownerUserId).
 */
export const isStaff = (role?: string) => role === 'OWNER' || role === 'ADMIN';

export function agentScope(userId: string): Prisma.ConversationWhereInput {
  return {
    OR: [
      { assignments: { some: { userId, unassignedAt: null } } },
      { channel: { metadata: { path: '$.ownerUserId', equals: userId } } },
    ],
  };
}

export async function canAccessConversation(
  user: { companyId: string; userId: string; role: string },
  conversationId: string,
): Promise<boolean> {
  const where: Prisma.ConversationWhereInput = {
    id: conversationId,
    companyId: user.companyId,
    ...(isStaff(user.role) ? {} : agentScope(user.userId)),
  };
  return (await prisma.conversation.count({ where })) > 0;
}

/** Middleware untuk route dengan param `id` atau `conversationId`. */
export async function requireConversationAccess(req: AuthRequest, _res: Response, next: NextFunction) {
  try {
    const id = req.params.conversationId ?? req.params.id;
    if (!id || isStaff(req.user!.role)) return next();
    if (!(await canAccessConversation(req.user!, id))) throw createError('Percakapan tidak ditemukan', 404);
    next();
  } catch (err) { next(err); }
}
