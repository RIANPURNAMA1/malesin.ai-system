import { Router, Response, NextFunction } from 'express';
import prisma from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { createError } from '../../middlewares/error.middleware';
import { success } from '../../utils/response';
import { AuthRequest } from '../../types/express.d';
import { ensureProfile, createConnectUrl, getAccount, ZERNIO_PROVIDER } from './zernio.client';

/**
 * Hubungkan WhatsApp resmi lewat Zernio (hosted Embedded Signup).
 * 1. POST /channels/zernio/connect  → { authUrl }, frontend mengarahkan browser ke sana.
 * 2. Zernio redirect ke FRONTEND_URL/channels?zernio=whatsapp&accountId=..&username=..
 * 3. Frontend memanggil POST /channels/zernio/complete { accountId, username } → kanal dibuat.
 */
const router = Router();
router.use(authenticate, authorize('OWNER', 'ADMIN'));

router.post('/connect', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const profileId = await ensureProfile(req.user!.companyId);
    const frontend = (process.env.FRONTEND_URL || '').replace(/\/+$/, '');
    if (!frontend) throw createError('FRONTEND_URL belum diset di server', 500);
    const authUrl = await createConnectUrl(profileId, `${frontend}/channels?zernio=whatsapp`, process.env.ZERNIO_BRAND_NAME || 'Malesin AI');
    success(res, { authUrl });
  } catch (err) { next(err); }
});

router.post('/complete', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const accountId = String(req.body?.accountId || '').trim();
    if (!accountId) throw createError('accountId wajib diisi', 400);

    // Jangan percaya query string dari browser: pastikan akun memang milik profile company ini.
    const profileId = await ensureProfile(companyId);
    const account = await getAccount(accountId).catch(() => null);
    if (!account || account.profileId !== profileId || account.platform !== 'whatsapp') {
      throw createError('Akun WhatsApp tidak ditemukan untuk company ini', 403);
    }

    const existing = await prisma.channel.findFirst({
      where: { companyId, type: 'WHATSAPP', metadata: { path: '$.zernioAccountId', equals: accountId } },
    });
    if (existing) return success(res, existing, 'WhatsApp sudah terhubung');

    const phone = String(req.body?.username || '').trim();
    const channel = await prisma.channel.create({
      data: {
        companyId,
        type: 'WHATSAPP',
        name: phone ? `WhatsApp ${phone}` : 'WhatsApp Business',
        metadata: { provider: ZERNIO_PROVIDER, zernioAccountId: accountId, zernioProfileId: profileId, phone: phone || null },
      },
    });
    success(res, channel, 'WhatsApp berhasil terhubung', 201);
  } catch (err) { next(err); }
});

export default router;
