import { Router, Response, NextFunction } from 'express';
import prisma from '../../config/database';
import { success, paginate } from '../../utils/response';
import { AuthRequest } from '../../types/express.d';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { createError } from '../../middlewares/error.middleware';
import { Prisma } from '@prisma/client';
import { contactWhere, exportContacts, exportSummary } from './contact-export';
import { manualProfile, rescanProfiles, saveProfile } from './contact-profile';
import { agentScope, isStaff } from '../conversation/conversation-access';
import { dealScope } from '../crm/pipeline.service';
import { normalizePhone, isValidPhone } from '../broadcast/broadcast.policy';

class ContactService {
  async findAll(companyId: string, query: { search?: string; page?: number; limit?: number; sourceChannel?: string; leadSourceId?: string }) {
    const { search, page = 1, limit = 20, sourceChannel, leadSourceId } = query;
    const skip = (page - 1) * limit;
    const where = contactWhere(companyId, { search, sourceChannel, leadSourceId });
    const [contacts, total] = await Promise.all([
      prisma.contact.findMany({
        where, orderBy: { createdAt: 'desc' }, skip, take: limit,
        include: { leadSource: { select: { id: true, name: true, color: true } } },
      }),
      prisma.contact.count({ where }),
    ]);
    return { contacts, total, page, limit };
  }

  async findById(companyId: string, id: string) {
    const contact = await prisma.contact.findFirst({
      where: { id, companyId },
      include: { leadSource: { select: { id: true, name: true, color: true } }, conversations: { include: { channel: { select: { id: true, name: true, type: true } } }, orderBy: { lastMessageAt: 'desc' }, take: 10 } },
    });
    if (!contact) throw createError('Contact not found', 404);
    return contact;
  }

  /** Detail untuk panel di halaman Kontak. Agent hanya melihat chat dan deal yang memang boleh diaksesnya. */
  async detail(user: { companyId: string; userId: string; role: string }, id: string) {
    const contact = await prisma.contact.findFirst({
      where: { id, companyId: user.companyId },
      include: {
        leadSource: { select: { id: true, name: true, color: true } },
        conversations: {
          where: isStaff(user.role) ? {} : agentScope(user.userId),
          select: {
            id: true, status: true, lastMessage: true, lastMessageAt: true,
            channel: { select: { id: true, name: true, type: true } },
            assignments: { where: { unassignedAt: null }, take: 1, select: { user: { select: { id: true, name: true } } } },
          },
          orderBy: { lastMessageAt: 'desc' }, take: 10,
        },
        deals: {
          where: dealScope(user),
          select: {
            id: true, title: true, value: true, status: true,
            stage: { select: { name: true } }, pipeline: { select: { name: true } }, owner: { select: { name: true } },
          },
          orderBy: { lastActivityAt: 'desc' }, take: 10,
        },
      },
    });
    if (!contact) throw createError('Kontak tidak ditemukan', 404);
    return contact;
  }

  async upsertByPhone(companyId: string, phone: string, data: { name?: string; sourceChannel?: string }) {
    // Jangan pernah buat kontak dengan phone kosong/LID: unique key
    // companyId_phone akan menyimpan nilai sampah.
    if (!phone || phone.includes('@lid')) {
      throw createError('Valid phone number is required', 400);
    }
    return prisma.contact.upsert({
      where: { companyId_phone: { companyId, phone } },
      create: { companyId, phone, name: data.name || phone, sourceChannel: data.sourceChannel },
      update: { totalMessages: { increment: 1 } },
    });
  }

  async update(companyId: string, id: string, { profile, ...data }: Partial<{ name: string; email: string; phone: string; profile: unknown }>) {
    await this.findById(companyId, id);
    const contact = await prisma.contact.update({ where: { id }, data });
    if (profile === undefined) return contact;
    await saveProfile(companyId, id, manualProfile(profile));
    return prisma.contact.findUniqueOrThrow({ where: { id } });
  }

  // --- Nomor tanpa AI: contact.metadata.aiDisabled = true ---

  listAiExcluded(companyId: string) {
    return prisma.contact.findMany({
      where: { companyId, metadata: { path: '$.aiDisabled', equals: true } },
      select: { id: true, name: true, phone: true, metadata: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    });
  }

  /**
   * Tambah nomor tanpa AI dengan mengetik nomornya langsung. Nomor yang belum
   * pernah chat dibuatkan kontak, lengkap dengan whatsappId, supaya chat pertama
   * dari nomor itu langsung cocok ke kontak ini dan tidak dibalas AI.
   */
  async excludeByPhone(companyId: string, rawPhone: string, name?: string) {
    const phone = normalizePhone(rawPhone || '');
    if (!isValidPhone(phone)) throw createError('Nomor tidak valid. Contoh: 081234567890 atau 6281234567890', 400);
    const whatsappId = `${phone}@s.whatsapp.net`;
    const existing = await prisma.contact.findFirst({
      where: { companyId, OR: [{ phone }, { metadata: { path: '$.whatsappId', equals: whatsappId } }] },
      select: { id: true },
    });
    const id = existing?.id ?? (await prisma.contact.create({
      data: {
        companyId,
        phone,
        name: name?.trim().slice(0, 190) || phone,
        sourceChannel: 'MANUAL',
        metadata: { whatsappId } as Prisma.InputJsonValue,
      },
      select: { id: true },
    })).id;
    return this.setAiDisabled(companyId, id, true);
  }

  async setAiDisabled(companyId: string, id: string, disabled: boolean) {
    const contact = await prisma.contact.findFirst({ where: { id, companyId }, select: { metadata: true } });
    if (!contact) throw createError('Contact not found', 404);
    const meta = { ...((contact.metadata as Record<string, unknown> | null) ?? {}), aiDisabled: disabled };
    return prisma.contact.update({
      where: { id },
      data: { metadata: meta as Prisma.InputJsonValue },
      select: { id: true, name: true, phone: true, metadata: true, updatedAt: true },
    });
  }
}

const contactService = new ContactService();
const router = Router();
router.use(authenticate);

router.get('/', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { contacts, total, page, limit } = await contactService.findAll(req.user!.companyId, {
      search: req.query.search as string,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 20,
      sourceChannel: req.query.sourceChannel as string | undefined,
      leadSourceId: req.query.leadSourceId as string | undefined,
    });
    paginate(res, contacts, total, page, limit);
  } catch (err) { next(err); }
});

// Download data pelanggan hanya untuk Owner/Admin.
const exportFilter = (q: AuthRequest['query']) => ({
  search: q.search ? String(q.search) : undefined,
  sourceChannel: q.sourceChannel ? String(q.sourceChannel) : undefined,
  leadSourceId: q.leadSourceId ? String(q.leadSourceId) : undefined,
});
router.get('/export/summary', authorize('OWNER', 'ADMIN'), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    success(res, await exportSummary(req.user!.companyId, exportFilter(req.query)));
  } catch (err) { next(err); }
});
router.get('/export', authorize('OWNER', 'ADMIN'), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const groupBy = req.query.groupBy === 'lead' ? 'lead' : 'channel';
    const file = await exportContacts(req.user!.companyId, exportFilter(req.query), groupBy, String(req.query.keys ?? '').split(',').filter(Boolean));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="kontak.xlsx"');
    res.send(file);
  } catch (err) { next(err); }
});

// Isi data diri dari formulir di chat lama.
router.post('/profile/rescan', authorize('OWNER', 'ADMIN'), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = await rescanProfiles(req.user!.companyId);
    success(res, data, data.updated ? `Data diri ${data.updated} kontak terisi dari chat lama` : 'Tidak ada data diri baru di chat lama');
  } catch (err) { next(err); }
});

router.get('/ai-excluded', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    success(res, await contactService.listAiExcluded(req.user!.companyId));
  } catch (err) { next(err); }
});

router.post('/ai-excluded', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = await contactService.excludeByPhone(req.user!.companyId, String(req.body?.phone ?? ''), req.body?.name);
    success(res, data, 'AI tidak akan membalas nomor ini');
  } catch (err) { next(err); }
});

router.patch('/:id/ai', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const disabled = !!req.body.disabled;
    const data = await contactService.setAiDisabled(req.user!.companyId, req.params.id, disabled);
    success(res, data, disabled ? 'AI tidak akan membalas nomor ini' : 'AI kembali membalas nomor ini');
  } catch (err) { next(err); }
});

router.get('/:id/detail', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    success(res, await contactService.detail(req.user!, req.params.id));
  } catch (err) { next(err); }
});

router.get('/:id', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = await contactService.findById(req.user!.companyId, req.params.id);
    success(res, data);
  } catch (err) { next(err); }
});

router.put('/:id', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = await contactService.update(req.user!.companyId, req.params.id, req.body);
    success(res, data, 'Contact updated');
  } catch (err) { next(err); }
});

export { contactService };
export default router;
