import { Router } from 'express';
import { ChannelController } from './channel.controller';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { Response, NextFunction } from 'express';
import { migrateChannelData } from './channel-migration.service';
import { commentHistory, testCommentReply } from './comment-dm';
import prisma from '../../config/database';
import { createError } from '../../middlewares/error.middleware';
import { success } from '../../utils/response';
import { AuthRequest } from '../../types/express.d';

const router = Router();
const ctrl = new ChannelController();

router.use(authenticate);
router.get('/', ctrl.findAll.bind(ctrl));
router.get('/:id', ctrl.findById.bind(ctrl));
router.post('/', authorize('OWNER', 'ADMIN'), ctrl.create.bind(ctrl));
router.put('/:id', authorize('OWNER', 'ADMIN'), ctrl.update.bind(ctrl));
router.delete('/:id', authorize('OWNER', 'ADMIN'), ctrl.delete.bind(ctrl));
// Pindahkan chat/kontak/analytics dari kanal WhatsApp lama ke kanal WhatsApp Business (opsional hapus kanal lama).
router.post('/:id/migrate-data', authorize('OWNER', 'ADMIN'), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const b = req.body ?? {};
    const data = await migrateChannelData(req.user!.companyId, req.params.id, {
      targetChannelId: String(b.targetChannelId || ''),
      copySettings: b.copySettings === true,
      deleteSource: b.deleteSource === true,
      dryRun: b.dryRun === true,
    });
    success(res, data, data.dryRun ? 'Pratinjau migrasi' : 'Data berhasil dipindahkan');
  } catch (err) { next(err); }
});

// Balasan Komentar Instagram: coba pengaturan tanpa mengirim, dan riwayat balasan.
router.post('/:id/comment-reply/test', authorize('OWNER', 'ADMIN'), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const text = String(req.body?.text ?? '').trim().slice(0, 1000);
    if (!text) throw createError('Tulis contoh komentarnya dulu', 400);
    const channel = await prisma.channel.findFirst({
      where: { id: req.params.id, companyId: req.user!.companyId, type: 'INSTAGRAM' },
      select: { id: true, companyId: true, metadata: true },
    });
    if (!channel) throw createError('Kanal tidak ditemukan', 404);
    success(res, await testCommentReply(channel, req.body?.config, text, String(req.body?.postUrl ?? '').trim() || undefined));
  } catch (err) { next(err); }
});
router.get('/:id/comment-reply/history', authorize('OWNER', 'ADMIN'), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    success(res, await commentHistory(req.user!.companyId, req.params.id));
  } catch (err) { next(err); }
});

export default router;
