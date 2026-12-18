import { Router, Response, NextFunction } from 'express';
import prisma from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { createError } from '../../middlewares/error.middleware';
import { success } from '../../utils/response';
import { AuthRequest } from '../../types/express.d';
import { ensureProfile, createConnectUrl, createInstagramConnectUrl, getAccount, getSandbox, startSandboxSession, ZERNIO_PROVIDER } from './zernio.client';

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
    let authUrl: string;
    if (req.body?.platform === 'instagram') {
      authUrl = await createInstagramConnectUrl(profileId, `${frontend}/channels?zernio=instagram`);
    } else {
      const onboarding = req.body?.mode === 'business_app' ? 'business_app' : 'api';
      authUrl = await createConnectUrl(profileId, `${frontend}/channels?zernio=whatsapp`, process.env.ZERNIO_BRAND_NAME || 'Malesin AI', onboarding);
    }
    success(res, { authUrl });
  } catch (err) { next(err); }
});

router.post('/complete', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const accountId = String(req.body?.accountId || '').trim();
    if (!accountId) throw createError('accountId wajib diisi', 400);

    // Jangan percaya query string dari browser: pastikan akun memang milik profile company ini.
    const platform = req.body?.platform === 'instagram' ? 'instagram' : 'whatsapp';
    const type = platform === 'instagram' ? 'INSTAGRAM' : 'WHATSAPP';
    const label = platform === 'instagram' ? 'Instagram' : 'WhatsApp';

    const profileId = await ensureProfile(companyId);
    const account = await getAccount(accountId).catch(() => null);
    if (!account || account.profileId !== profileId || account.platform !== platform) {
      throw createError(`Akun ${label} tidak ditemukan untuk company ini`, 403);
    }

    const existing = await prisma.channel.findFirst({
      where: { companyId, type, metadata: { path: '$.zernioAccountId', equals: accountId } },
    });
    if (existing) return success(res, existing, `${label} sudah terhubung`);

    const username = String(req.body?.username || '').trim();
    const channel = await prisma.channel.create({
      data: {
        companyId,
        type,
        name: platform === 'instagram'
          ? `Instagram ${username ? `@${username.replace(/^@/, '')}` : ''}`.trim()
          : username ? `WhatsApp ${username}` : 'WhatsApp Business',
        metadata: {
          provider: ZERNIO_PROVIDER, zernioAccountId: accountId, zernioProfileId: profileId,
          ...(platform === 'instagram' ? { username: username || null } : { phone: username || null }),
        },
      },
    });
    success(res, channel, `${label} berhasil terhubung`, 201);
  } catch (err) { next(err); }
});

/**
 * Khusus pengujian (ZERNIO_ALLOW_SANDBOX=true): pakai nomor sandbox bersama Zernio
 * dan daftarkan HP penguji. Penguji harus membalas pesan `sandbox_start` dulu.
 */
router.post('/sandbox', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (process.env.ZERNIO_ALLOW_SANDBOX !== 'true') throw createError('Sandbox Zernio tidak diaktifkan di server', 403);
    const companyId = req.user!.companyId;
    const phone = String(req.body?.phone || '').replace(/\D/g, '');
    if (phone.length < 8) throw createError('Nomor HP penguji wajib diisi (format 62xxx)', 400);

    const sandbox = await getSandbox();
    if (!sandbox?.accountId) throw createError('Sandbox Zernio tidak tersedia', 502);
    const session = await startSandboxSession(phone);

    let channel = await prisma.channel.findFirst({
      where: { companyId, type: 'WHATSAPP', metadata: { path: '$.zernioAccountId', equals: sandbox.accountId } },
    });
    channel ??= await prisma.channel.create({
      data: {
        companyId,
        type: 'WHATSAPP',
        name: 'WhatsApp Sandbox (tes)',
        metadata: { provider: ZERNIO_PROVIDER, zernioAccountId: sandbox.accountId, phone: sandbox.phoneNumber, sandbox: true },
      },
    });
    success(res, { channel, session, sandboxNumber: sandbox.phoneNumber }, 'Balas pesan dari nomor sandbox di WhatsApp untuk mengaktifkan', 201);
  } catch (err) { next(err); }
});

export default router;
