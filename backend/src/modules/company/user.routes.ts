import { Router, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import prisma from '../../config/database';
import { success } from '../../utils/response';
import { AuthRequest } from '../../types/express.d';
import { authenticate, authorize } from '../../middlewares/auth.middleware';

const router = Router();
router.use(authenticate);

router.get('/', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const users = await prisma.user.findMany({
      where: { companyId: req.user!.companyId },
      select: { id: true, name: true, email: true, role: true, avatar: true, isActive: true, lastLoginAt: true, createdAt: true },
    });
    success(res, users);
  } catch (err) { next(err); }
});

router.post('/', authorize('OWNER', 'ADMIN'), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const hashedPassword = await bcrypt.hash(req.body.password || 'changeme123', 12);
    const user = await prisma.user.create({
      data: {
        companyId: req.user!.companyId,
        name: req.body.name,
        email: req.body.email,
        password: hashedPassword,
        role: req.user!.role === 'OWNER' && ['OWNER', 'ADMIN', 'AGENT'].includes(req.body.role) ? req.body.role : req.body.role === 'ADMIN' ? 'ADMIN' : 'AGENT',
      },
      select: { id: true, name: true, email: true, role: true, isActive: true, createdAt: true },
    });
    success(res, user, 'User created', 201);
  } catch (err) { next(err); }
});

router.put('/:id', authorize('OWNER', 'ADMIN'), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const target = await prisma.user.findFirst({ where: { id: req.params.id, companyId: req.user!.companyId }, select: { id: true, role: true } });
    if (!target) return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
    const isOwner = req.user!.role === 'OWNER';
    // ADMIN tidak boleh mengubah OWNER, dan hanya OWNER yang boleh mengubah role / menjadikan OWNER.
    if (!isOwner && (target.role === 'OWNER' || req.body.role !== undefined)) {
      return res.status(403).json({ success: false, message: 'Hanya Owner yang dapat mengubah role' });
    }
    if (req.body.role !== undefined && !['OWNER', 'ADMIN', 'AGENT'].includes(req.body.role)) {
      return res.status(400).json({ success: false, message: 'Role tidak valid' });
    }
    const data: any = {};
    for (const k of ['name', 'email', 'avatar', 'isActive', 'role']) if (req.body[k] !== undefined) data[k] = req.body[k];
    if (req.body.password) data.password = await bcrypt.hash(req.body.password, 12);
    const user = await prisma.user.update({
      where: { id: target.id },
      data,
      select: { id: true, name: true, email: true, role: true, isActive: true },
    });
    success(res, user, 'User updated');
  } catch (err) { next(err); }
});

router.delete('/:id', authorize('OWNER'), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { count } = await prisma.user.deleteMany({ where: { id: req.params.id, companyId: req.user!.companyId } });
    if (!count) return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
    success(res, null, 'User deleted');
  } catch (err) { next(err); }
});

export default router;
