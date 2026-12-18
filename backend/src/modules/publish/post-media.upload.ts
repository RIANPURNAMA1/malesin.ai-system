import { Request, Response, NextFunction } from 'express';
import multer, { FileFilterCallback } from 'multer';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { createError } from '../../middlewares/error.middleware';
import { AuthRequest } from '../../types/express.d';
import { UPLOADS_ROOT, toStoragePath, toPublicUrl } from '../knowledge/knowledge-upload';

/**
 * Unggah media untuk posting Instagram. Hanya format yang diterima Instagram:
 * gambar JPG/PNG dan video MP4/MOV. File disajikan lewat /uploads (URL publik
 * tanpa login) supaya Zernio/Instagram bisa mengambilnya.
 */
const MAX_BYTES = 100 * 1024 * 1024; // 100 MB
const MAX_FILES = 10;

const EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
};

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    try {
      const companyId = (req as AuthRequest).user?.companyId;
      if (!companyId) throw createError('Unauthorized', 401);
      const dir = path.join(UPLOADS_ROOT, 'posts', companyId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    } catch (err) {
      cb(err as Error, '');
    }
  },
  filename: (_req, file, cb) => cb(null, `${Date.now()}-${randomUUID()}${EXT[file.mimetype.toLowerCase()] ?? '.bin'}`),
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_BYTES, files: MAX_FILES },
  fileFilter: (_req, file, cb: FileFilterCallback) => {
    if (!EXT[file.mimetype.toLowerCase()]) {
      return cb(createError('Format harus JPG, PNG (gambar) atau MP4, MOV (video). WebP/GIF tidak diterima Instagram.', 400));
    }
    cb(null, true);
  },
});

export function postMediaUpload(req: Request, res: Response, next: NextFunction) {
  upload.array('files', MAX_FILES)(req, res, (err: unknown) => {
    if (!err) return next();
    const e = err as { code?: string; message?: string };
    if (e.code === 'LIMIT_FILE_SIZE') return next(createError(`Ukuran file maksimal ${MAX_BYTES / (1024 * 1024)}MB`, 400));
    if (e.code === 'LIMIT_FILE_COUNT') return next(createError(`Maksimal ${MAX_FILES} file sekali upload`, 400));
    next(err as Error);
  });
}

export function postMediaResult(req: Request, res: Response) {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  const data = files.map(f => ({
    url: toPublicUrl(req, toStoragePath(f.path)),
    type: f.mimetype.startsWith('video/') ? 'video' : 'image',
    size: f.size,
  }));
  res.status(201).json({ success: true, data });
}
