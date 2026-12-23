import axios, { AxiosInstance } from 'axios';
import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { createError } from '../../middlewares/error.middleware';

/**
 * Client Zernio (https://docs.zernio.com) untuk WhatsApp Cloud API resmi.
 * Satu API key milik Malesin dipakai untuk semua company; tiap company punya
 * satu Zernio Profile (externalId = companyId) yang menampung nomor WA-nya.
 *
 * - v2 (api.zernio.com/v2): profile, akun, kirim pesan teks/media.
 * - v1 (zernio.com/api/v1): link connect hosted Embedded Signup & kirim template
 *   (skema template v2 belum didokumentasikan).
 */
const V2_BASE = process.env.ZERNIO_API_BASE || 'https://api.zernio.com/v2';
const V1_BASE = process.env.ZERNIO_V1_BASE || 'https://zernio.com/api/v1';

export const ZERNIO_PROVIDER = 'ZERNIO';

export interface ZernioChannelMeta {
  provider?: string;
  zernioAccountId?: string;
  zernioProfileId?: string;
}

export function zernioMeta(metadata: unknown): ZernioChannelMeta | null {
  const m = (metadata ?? {}) as ZernioChannelMeta;
  return m.provider === ZERNIO_PROVIDER && m.zernioAccountId ? m : null;
}

function apiKey(): string {
  const key = process.env.ZERNIO_API_KEY?.trim();
  if (!key) throw createError('ZERNIO_API_KEY belum diset di server', 500);
  return key;
}

function http(base: string): AxiosInstance {
  return axios.create({
    baseURL: base,
    timeout: 20_000,
    headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
  });
}

const idem = () => crypto.randomUUID();

/** Nomor tujuan dalam format internasional tanpa '+' / spasi. */
const digits = (phone: string) => phone.replace(/\D/g, '');

/** Ambil/buat Zernio Profile untuk company; id disimpan di company.settings.zernio. */
export async function ensureProfile(companyId: string): Promise<string> {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true, settings: true } });
  if (!company) throw createError('Company not found', 404);
  const settings = (company.settings ?? {}) as Record<string, any>;
  const api = http(V2_BASE);

  // profileId tersimpan hanya berlaku untuk API key (akun Zernio) yang membuatnya.
  // Kalau API key diganti ke akun Zernio lain, profile lama tidak ada lagi: buat/cari ulang.
  const stored: string | undefined = settings.zernio?.profileId;
  if (stored) {
    const ok = await api.get(`/profiles/${encodeURIComponent(stored)}`).then(() => true).catch(err => {
      const status = err?.response?.status;
      if (status === 404 || status === 403) return false;
      throw err;
    });
    if (ok) return stored;
  }

  const found = await api.get('/profiles', { params: { externalId: companyId, limit: 1 } });
  let profileId: string | undefined = found.data?.data?.[0]?.id;
  if (!profileId) {
    // Kunci idempotency memuat 8 karakter terakhir API key, supaya ganti akun Zernio tidak memakai ulang jawaban lama.
    const keyTag = apiKey().slice(-8);
    const created = await api.post('/profiles', { name: company.name, externalId: companyId }, { headers: { 'Idempotency-Key': `profile-${companyId}-${keyTag}` } });
    profileId = created.data.id;
  }
  if (!profileId) throw createError('Gagal membuat profile Zernio', 502);

  await prisma.company.update({
    where: { id: companyId },
    data: { settings: { ...settings, zernio: { ...(settings.zernio ?? {}), profileId } } as Prisma.InputJsonValue },
  });
  return profileId;
}

/** URL halaman connect WhatsApp (hosted Embedded Signup di zernio.com). */
export type ZernioOnboarding = 'api' | 'business_app';

/**
 * `api`: nomor khusus Cloud API (tidak boleh aktif di aplikasi WhatsApp).
 * `business_app`: coexistence, nomor tetap dipakai di aplikasi WhatsApp Business (scan QR).
 */
export async function createConnectUrl(profileId: string, redirectUrl: string, brandName?: string, onboarding: ZernioOnboarding = 'api'): Promise<string> {
  const res = await http(V1_BASE).get('/connect/whatsapp', {
    params: { profileId, redirect_url: redirectUrl, onboarding, signup: 'hosted', ...(brandName ? { brandName } : {}) },
  });
  if (!res.data?.authUrl) throw createError('Zernio tidak mengembalikan authUrl', 502);
  return res.data.authUrl;
}

/** URL OAuth Instagram (akun Business/Creator) lewat Zernio. */
export async function createInstagramConnectUrl(profileId: string, redirectUrl: string): Promise<string> {
  const res = await http(V1_BASE).get('/connect/instagram', {
    params: { profileId, redirect_url: redirectUrl, loginMethod: 'instagram_login' },
  });
  if (!res.data?.authUrl) throw createError('Zernio tidak mengembalikan authUrl', 502);
  return res.data.authUrl;
}

/** Id komentar versi Zernio: `{accountId}:{platformPostId}:{platformCommentId}`. */
export function commentKey(accountId: string, platformPostId: string, commentId: string): string {
  if (commentId.includes(':')) return commentId;
  return [accountId, platformPostId, commentId].map(encodeURIComponent).join(':');
}

/** DM ke orang yang berkomentar (Meta: 1x per komentar, maks. 7 hari). Mengembalikan messageId. */
export async function sendPrivateReply(key: string, text: string): Promise<string | undefined> {
  const res = await http(V2_BASE).post(`/comments/${encodeURIComponent(key)}/private-replies`, { text }, { headers: { 'Idempotency-Key': `pr-${key}` } });
  return res.data?.messageId;
}

/** Balas komentar secara publik di thread-nya. */
export async function replyToComment(key: string, text: string): Promise<void> {
  await http(V2_BASE).post(`/comments/${encodeURIComponent(key)}/replies`, { text }, { headers: { 'Idempotency-Key': `rp-${key}` } });
}

/**
 * Putuskan akun di Zernio (DELETE /v2/accounts/{id}, diproses sebagai job).
 * Zernio menyimpannya selama masa tenggang (1 jam; 30 hari untuk nomor WhatsApp
 * Business App) sebelum dihapus permanen. 404 = sudah terputus, dianggap berhasil.
 */
export async function disconnectAccount(accountId: string): Promise<void> {
  try {
    await http(V2_BASE).delete(`/accounts/${encodeURIComponent(accountId)}`, { headers: { 'Idempotency-Key': `disconnect-${accountId}` } });
  } catch (err: any) {
    if (err?.response?.status === 404) return;
    throw err;
  }
}

export interface ZernioMediaItem { type: 'image' | 'video'; url: string; altText?: string }

export interface ZernioPostLeg {
  status?: string;
  platformPostUrl?: string | null;
  errorMessage?: string | null;
}

export interface ZernioPost {
  id: string;
  status: string;
  platforms?: ZernioPostLeg[];
}

/**
 * Buat post Instagram di Zernio. `scheduledFor` (ISO) = dijadwalkan; `publishNow` = langsung.
 * Feed/Reel/carousel ditentukan dari media: 1 gambar = feed, 1 video = Reel, beberapa = carousel.
 */
export async function createPost(
  accountId: string,
  opts: { content?: string; media: ZernioMediaItem[]; platformOptions?: Record<string, unknown>; scheduledFor?: string; publishNow?: boolean; idempotencyKey: string },
): Promise<ZernioPost> {
  const res = await http(V2_BASE).post(
    '/posts',
    {
      content: opts.content ?? '',
      mediaItems: opts.media,
      platforms: [{ platform: 'instagram', accountId, ...(opts.platformOptions ? { platformOptions: opts.platformOptions } : {}) }],
      ...(opts.publishNow ? { publishNow: true } : { scheduledFor: opts.scheduledFor }),
    },
    { headers: { 'Idempotency-Key': opts.idempotencyKey } },
  );
  return res.data;
}

export async function getPost(postId: string): Promise<ZernioPost> {
  const res = await http(V2_BASE).get(`/posts/${encodeURIComponent(postId)}`);
  return res.data;
}

/** Hapus post di Zernio (selain yang sudah published). 404 = sudah tidak ada. */
export async function deletePost(postId: string): Promise<void> {
  try {
    await http(V2_BASE).delete(`/posts/${encodeURIComponent(postId)}`, { headers: { 'Idempotency-Key': `del-${postId}` } });
  } catch (err: any) {
    if (err?.response?.status === 404) return;
    throw err;
  }
}

export async function getAccount(accountId: string): Promise<{ id: string; platform: string; profileId: string; [k: string]: unknown }> {
  const res = await http(V2_BASE).get(`/accounts/${encodeURIComponent(accountId)}`);
  return res.data;
}

/** Bentuk balasan disamakan dengan Meta Graph (`messages[0].id`) supaya pemanggil lama tetap jalan. */
const metaShape = (wamid?: string) => ({ messages: wamid ? [{ id: wamid }] : [] });

/**
 * Kirim pesan. Kalau percakapan Zernio sudah diketahui (dari webhook masuk),
 * balas lewat `conversationId`; selain itu buka lewat `accountId + to`.
 */
export async function sendMessage(
  accountId: string,
  to: string,
  body: { message?: string; attachmentUrl?: string; attachmentType?: 'image' | 'video' | 'audio' | 'file' },
  conversationId?: string,
) {
  const target = conversationId ? { conversationId } : { accountId, to: digits(to) };
  const res = await http(V2_BASE).post('/messages', { ...target, ...body }, { headers: { 'Idempotency-Key': idem() } });
  return metaShape(res.data?.messageId);
}

/** Nomor sandbox bersama Zernio (khusus pengujian). */
export async function getSandbox(): Promise<{ accountId: string; phoneNumber: string; template: { name: string; language: string } } | null> {
  const res = await http(V1_BASE).get('/phone-numbers');
  return res.data?.sandbox ?? null;
}

/** Daftarkan HP penguji ke sandbox; Zernio mengirim template `sandbox_start` yang harus dibalas. */
export async function startSandboxSession(phone: string) {
  const res = await http(V2_BASE).post('/channels/whatsapp/sandbox/sessions', { phone: `+${digits(phone)}` }, { headers: { 'Idempotency-Key': idem() } });
  return res.data;
}

/** Semua template akun ini, berikut statusnya (v1, sepasang dengan sendTemplate). */
export async function listTemplates(accountId: string) {
  const res = await http(V1_BASE).get('/whatsapp/templates', { params: { accountId } });
  return (res.data?.templates ?? []) as Array<{ name: string; language: string; status?: string; category?: string; components?: any[] }>;
}

/** Ajukan template baru; ditinjau Meta sebelum bisa dipakai. */
export async function createTemplate(accountId: string, template: Record<string, unknown>) {
  const res = await http(V1_BASE).post('/whatsapp/templates', { accountId, ...template });
  return res.data?.template as { name?: string; status?: string } | undefined;
}

/** Kirim template (membuka percakapan / di luar jendela 24 jam). */
export async function sendTemplate(accountId: string, to: string, templateName: string, language: string, params: string[] = [], headerImage?: string) {
  const res = await http(V1_BASE).post('/inbox/conversations', {
    accountId,
    participantId: digits(to),
    templateName,
    templateLanguage: language,
    templateParams: params,
    ...(headerImage ? { headerMedia: { link: headerImage } } : {}),
  });
  return metaShape(res.data?.data?.messageId);
}

/** Unduh media masuk (butuh API key) dan simpan di uploads/zernio/<companyId>/. Mengembalikan path relatif. */
export async function downloadMedia(url: string, companyId: string, mimeType?: string): Promise<string> {
  const res = await axios.get<ArrayBuffer>(url, {
    responseType: 'arraybuffer',
    timeout: 60_000,
    maxContentLength: 100 * 1024 * 1024,
    headers: { Authorization: `Bearer ${apiKey()}` },
  });
  const ext = (mimeType || String(res.headers['content-type'] ?? '')).split('/')[1]?.split(';')[0]?.replace(/[^a-z0-9]/gi, '') || 'bin';
  const rel = path.posix.join('zernio', companyId, `${Date.now()}-${crypto.randomUUID()}.${ext}`);
  const abs = path.join(process.cwd(), 'uploads', rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, Buffer.from(res.data));
  return rel;
}

/** Verifikasi X-Zernio-Signature: hex HMAC-SHA256 dari raw body (webhook v1). */
export function verifySignature(rawBody: Buffer | undefined, signature: string | undefined): boolean {
  const secret = process.env.ZERNIO_WEBHOOK_SECRET;
  if (!secret || !rawBody || !signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature.trim().toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
