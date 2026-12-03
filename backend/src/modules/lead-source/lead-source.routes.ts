import { Router, Response, NextFunction } from 'express';
import { success } from '../../utils/response';
import { AuthRequest } from '../../types/express.d';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { leadSourceService } from './lead-source.service';

const router = Router();
router.use(authenticate);

type Handler = (req: AuthRequest, res: Response) => Promise<void>;
const wrap = (fn: Handler) => (req: AuthRequest, res: Response, next: NextFunction) => fn(req, res).catch(next);

router.get('/', wrap(async (req, res) => {
  success(res, await leadSourceService.list(req.user!.companyId));
}));

router.post('/', authorize('OWNER', 'ADMIN'), wrap(async (req, res) => {
  success(res, await leadSourceService.create(req.user!.companyId, req.body), 'Sumber lead dibuat', 201);
}));

router.post('/rescan', authorize('OWNER', 'ADMIN'), wrap(async (req, res) => {
  const result = await leadSourceService.rescan(req.user!.companyId);
  success(res, result, `${result.matched} kontak lama terbaca sumber lead-nya`);
}));

router.put('/contacts/:contactId', wrap(async (req, res) => {
  const leadSourceId = typeof req.body.leadSourceId === 'string' && req.body.leadSourceId ? req.body.leadSourceId : null;
  success(res, await leadSourceService.setForContact(req.user!.companyId, req.params.contactId, leadSourceId), 'Sumber lead kontak diperbarui');
}));

router.put('/:id', authorize('OWNER', 'ADMIN'), wrap(async (req, res) => {
  success(res, await leadSourceService.update(req.user!.companyId, req.params.id, req.body), 'Sumber lead diperbarui');
}));

router.delete('/:id', authorize('OWNER', 'ADMIN'), wrap(async (req, res) => {
  await leadSourceService.delete(req.user!.companyId, req.params.id);
  success(res, null, 'Sumber lead dihapus');
}));

export default router;
