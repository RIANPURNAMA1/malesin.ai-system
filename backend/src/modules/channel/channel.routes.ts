import { Router } from 'express';
import { ChannelController } from './channel.controller';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { Response, NextFunction } from 'express';
import { migrateChannelData } from './channel-migration.service';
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

export default router;
