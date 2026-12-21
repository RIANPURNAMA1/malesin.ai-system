import { Request, Response, NextFunction } from 'express';
import multer, { FileFilterCallback } from 'multer';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import prisma from '../../config/database';
import { createError } from '../../middlewares/error.middleware';
import { success } from '../../utils/response';
import { AuthRequest } from '../../types/express.d';
import { UPLOADS_ROOT, toPublicUrl } from '../knowledge/knowledge-upload';
import { probe, mixMusic, photosToReel, resolveOwnUpload, newOutputPath } from './media-processing';
import { catalogConfigured, searchCatalog, downloadCatalogTrack } from './music-catalog.service';

/** Perpustakaan musik company + proses pasang musik ke video / buat Reel dari foto. */

const MUSIC_MAX_BYTES = 30 * 1024 * 1024;
const AUDIO_EXT: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/ogg': '.ogg',
};

const musicStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    try {
      const companyId = (req as AuthRequest).user?.companyId;
      if (!companyId) throw createError('Unauthorized', 401);
      const dir = path.join(UPLOADS_ROOT, 'music', companyId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    } catch (err) {
      cb(err as Error, '');
    }
  },
  filename: (_req, file, cb) => cb(null, `${Date.now()}-${randomUUID()}${AUDIO_EXT[file.mimetype.toLowerCase()] ?? '.mp3'}`),
});

const musicUpload = multer({
  storage: musicStorage,
  limits: { fileSize: MUSIC_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb: FileFilterCallback) => {
    if (!AUDIO_EXT[file.mimetype.toLowerCase()]) return cb(createError('Format musik harus MP3, M4A, AAC, WAV, atau OGG', 400));
    cb(null, true);
  },
});

export function musicUploadMiddleware(req: Request, res: Response, next: NextFunction) {
  musicUpload.single('file')(req, res, (err: unknown) => {
    if (!err) return next();
    if ((err as { code?: string }).code === 'LIMIT_FILE_SIZE') return next(createError(`Ukuran musik maksimal ${MUSIC_MAX_BYTES / (1024 * 1024)}MB`, 400));
    next(err as Error);
  });
}

type TrackRow = { id: string; title: string; artist: string | null; storagePath: string; durationSec: number };
const trackDto = (req: Request, t: TrackRow) => ({
  id: t.id,
  title: t.title,
  artist: t.artist,
  durationSec: t.durationSec,
  url: toPublicUrl(req, t.storagePath),
});

export async function listMusic(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const tracks = await prisma.musicTrack.findMany({ where: { companyId: req.user!.companyId }, orderBy: { createdAt: 'desc' } });
    success(res, tracks.map(t => trackDto(req, t)));
  } catch (err) { next(err); }
}

export async function createMusic(req: AuthRequest, res: Response, next: NextFunction) {
  const file = req.file;
  try {
    if (!file) throw createError('Pilih file musik', 400);
    const info = await probe(file.path);
    if (!info.hasAudio) throw createError('File tidak berisi audio', 400);
    const title = String(req.body?.title || '').trim() || path.parse(file.originalname).name;
    const artist = String(req.body?.artist || '').trim() || null;
    const track = await prisma.musicTrack.create({
      data: {
        companyId: req.user!.companyId,
        title: title.slice(0, 150),
        artist: artist ? artist.slice(0, 150) : null,
        storagePath: path.posix.join('music', req.user!.companyId, file.filename),
        durationSec: Math.round(info.durationSec),
      },
    });
    success(res, trackDto(req, track), 'Musik ditambahkan', 201);
  } catch (err) {
    if (file) fs.promises.unlink(file.path).catch(() => undefined);
    next(err);
  }
}

export async function deleteMusic(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const track = await prisma.musicTrack.findFirst({ where: { id: req.params.id, companyId: req.user!.companyId } });
    if (!track) throw createError('Musik tidak ditemukan', 404);
    await prisma.musicTrack.delete({ where: { id: track.id } });
    fs.promises.unlink(path.join(UPLOADS_ROOT, track.storagePath)).catch(() => undefined);
    success(res, null, 'Musik dihapus');
  } catch (err) { next(err); }
}

/** Rekomendasi musik: tren / genre / pencarian dari katalog Jamendo. */
export async function catalogSearchHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    if (!catalogConfigured()) return success(res, { configured: false, tracks: [] });
    const tracks = await searchCatalog({
      q: String(req.query.q ?? '').slice(0, 100),
      tag: String(req.query.tag ?? '').replace(/[^a-z0-9+ -]/gi, '').slice(0, 40) || undefined,
      page: Number(req.query.page) || 1,
    });
    success(res, { configured: true, tracks });
  } catch (err) { next(err); }
}

/** Simpan lagu katalog ke perpustakaan company supaya bisa dicampur ke video. Lagu yang sama tidak diunduh dua kali. */
export async function catalogImportHandler(req: AuthRequest, res: Response, next: NextFunction) {
  let abs: string | undefined;
  try {
    const companyId = req.user!.companyId;
    const dl = await downloadCatalogTrack(String(req.body?.id ?? ''), companyId);
    abs = dl.abs;
    const title = dl.title.slice(0, 150);
    const artist = dl.artist.slice(0, 150);
    const dup = await prisma.musicTrack.findFirst({ where: { companyId, title, artist } });
    if (dup) {
      fs.promises.unlink(dl.abs).catch(() => undefined);
      return success(res, trackDto(req, dup));
    }
    const info = await probe(dl.abs);
    if (!info.hasAudio) throw createError('File lagu tidak berisi audio', 502);
    const track = await prisma.musicTrack.create({
      data: { companyId, title, artist, storagePath: dl.rel, durationSec: Math.round(info.durationSec) },
    });
    abs = undefined;
    success(res, trackDto(req, track), 'Lagu ditambahkan dari katalog', 201);
  } catch (err) {
    if (abs) fs.promises.unlink(abs).catch(() => undefined);
    next(err);
  }
}

async function trackPath(companyId: string, trackId: unknown): Promise<string> {
  const track = await prisma.musicTrack.findFirst({ where: { id: String(trackId ?? ''), companyId } });
  if (!track) throw createError('Musik tidak ditemukan', 404);
  return path.join(UPLOADS_ROOT, track.storagePath);
}

const num = (v: unknown, d: number) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));

/** Pasang/campur musik ke video yang sudah diunggah. Hasilnya video baru (video asli tidak diubah). */
export async function mixMusicHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const companyId = req.user!.companyId;
    const b = req.body ?? {};
    const videoPath = resolveOwnUpload(String(b.videoUrl || ''), companyId, ['posts']);
    const musicPath = await trackPath(companyId, b.trackId);
    const out = newOutputPath(companyId);
    await mixMusic({
      videoPath,
      musicPath,
      outPath: out.abs,
      startSec: num(b.startSec, 0),
      musicVolume: num(b.musicVolume, 1),
      keepOriginal: b.keepOriginal === true,
      originalVolume: num(b.originalVolume, 1),
    });
    success(res, { url: toPublicUrl(req, out.rel), type: 'video' }, 'Musik dipasang', 201);
  } catch (err) { next(err); }
}

/** Gabungkan foto (urutan sesuai daftar) + musik menjadi video 9:16 untuk Reel. */
export async function reelFromPhotosHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const companyId = req.user!.companyId;
    const b = req.body ?? {};
    const urls: string[] = Array.isArray(b.imageUrls) ? b.imageUrls.map(String) : [];
    if (!urls.length || urls.length > 20) throw createError('Pilih 1–20 foto', 400);
    const imagePaths = urls.map(u => resolveOwnUpload(u, companyId, ['posts']));
    const musicPath = b.trackId ? await trackPath(companyId, b.trackId) : undefined;
    const out = newOutputPath(companyId);
    await photosToReel({
      imagePaths,
      outPath: out.abs,
      secondsPerSlide: num(b.secondsPerSlide, 3),
      musicPath,
      startSec: num(b.startSec, 0),
      musicVolume: num(b.musicVolume, 1),
    });
    success(res, { url: toPublicUrl(req, out.rel), type: 'video' }, 'Reel dibuat', 201);
  } catch (err) { next(err); }
}
