import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import ffmpegPath from 'ffmpeg-static';
import { createError } from '../../middlewares/error.middleware';
import { UPLOADS_ROOT } from '../knowledge/knowledge-upload';

/**
 * Pengolahan media dengan ffmpeg (binary ikut terpasang lewat paket `ffmpeg-static`,
 * tidak perlu install apa pun di server):
 *  - mixMusic: pasang/campur musik ke video.
 *  - photosToReel: gabungkan beberapa foto + musik menjadi video 9:16 untuk Reel.
 * Hanya memproses file yang sudah ada di folder uploads milik company yang sama.
 */

const MAX_PARALLEL = 2;
let running = 0;
const waiting: Array<() => void> = [];

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>(resolve => waiting.push(resolve));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function ffmpeg(args: string[], timeoutMs = 10 * 60_000): Promise<string> {
  if (!ffmpegPath) throw createError('ffmpeg tidak tersedia di server', 500);
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath as string, ['-y', '-hide_banner', ...args], { timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024 }, (err, _out, stderr) => {
      if (err) {
        const tail = String(stderr || err.message).trim().split('\n').slice(-4).join(' | ');
        return reject(createError(`Gagal memproses media: ${tail}`, 422));
      }
      resolve(String(stderr));
    });
  });
}

/** Durasi (detik) dan ada-tidaknya audio, dibaca dari keluaran `ffmpeg -i`. */
export async function probe(file: string): Promise<{ durationSec: number; hasAudio: boolean; hasVideo: boolean }> {
  if (!ffmpegPath) throw createError('ffmpeg tidak tersedia di server', 500);
  const info = await new Promise<string>(resolve => {
    // `ffmpeg -i` tanpa output selalu exit code 1; informasi ada di stderr.
    execFile(ffmpegPath as string, ['-hide_banner', '-i', file], { timeout: 30_000 }, (_e, _o, stderr) => resolve(String(stderr)));
  });
  const m = info.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const durationSec = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
  return { durationSec, hasAudio: /Stream #\d+:\d+.*Audio:/.test(info), hasVideo: /Stream #\d+:\d+.*Video:/.test(info) };
}

/** URL publik `/uploads/...` → path file lokal, hanya di dalam folder uploads milik company. */
export function resolveOwnUpload(url: string, companyId: string, allowedDirs: string[] = ['posts', 'music']): string {
  const m = /\/uploads\/([^?#]+)/.exec(url);
  if (!m) throw createError('Media harus berasal dari unggahan Malesin', 400);
  const rel = decodeURIComponent(m[1]);
  const abs = path.resolve(UPLOADS_ROOT, rel);
  const ok = allowedDirs.some(d => {
    const root = path.resolve(UPLOADS_ROOT, d, companyId) + path.sep;
    return abs.startsWith(root);
  });
  if (!ok || !fs.existsSync(abs)) throw createError('File media tidak ditemukan', 404);
  return abs;
}

export function newOutputPath(companyId: string, ext = '.mp4'): { abs: string; rel: string } {
  const dir = path.join(UPLOADS_ROOT, 'posts', companyId);
  fs.mkdirSync(dir, { recursive: true });
  const name = `${Date.now()}-${randomUUID()}${ext}`;
  return { abs: path.join(dir, name), rel: path.posix.join('posts', companyId, name) };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));

const VIDEO_OUT = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'];

export interface MixOptions {
  videoPath: string;
  musicPath: string;
  outPath: string;
  /** Mulai dari detik ke berapa pada lagu. */
  startSec?: number;
  /** Volume musik 0–1. */
  musicVolume?: number;
  /** Pertahankan suara asli video (dicampur dengan musik). */
  keepOriginal?: boolean;
  originalVolume?: number;
}

export function mixMusic(o: MixOptions): Promise<void> {
  return slot(async () => {
    const v = await probe(o.videoPath);
    if (!v.hasVideo) throw createError('File bukan video', 400);
    const dur = Math.min(v.durationSec || 90, 15 * 60);
    const start = clamp(o.startSec ?? 0, 0, 6 * 3600);
    const mv = clamp(o.musicVolume ?? 1, 0, 2);
    const ov = clamp(o.originalVolume ?? 1, 0, 2);
    const keep = !!o.keepOriginal && v.hasAudio;

    const music = `[1:a]atrim=start=${start},asetpts=PTS-STARTPTS,volume=${mv},afade=t=out:st=${Math.max(0, dur - 1.2)}:d=1.2[m]`;
    const filter = keep
      ? `${music};[0:a]volume=${ov}[o];[o][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`
      : `${music.replace('[m]', '[aout]')}`;
    // Musik diulang kalau lebih pendek dari video; -t memotong sesuai durasi video.
    await ffmpeg(['-i', o.videoPath, '-stream_loop', '-1', '-i', o.musicPath, '-filter_complex', filter, '-map', '0:v:0', '-map', '[aout]', '-t', String(dur), ...VIDEO_OUT, o.outPath]);
  });
}

export interface ReelFromPhotosOptions {
  imagePaths: string[];
  outPath: string;
  secondsPerSlide?: number;
  musicPath?: string;
  startSec?: number;
  musicVolume?: number;
}

export function photosToReel(o: ReelFromPhotosOptions): Promise<void> {
  return slot(async () => {
    const n = o.imagePaths.length;
    if (!n) throw createError('Pilih minimal 1 foto', 400);
    const sec = clamp(o.secondsPerSlide ?? 3, 1, 10);
    const total = sec * n;
    const inputs: string[] = [];
    o.imagePaths.forEach(p => inputs.push('-loop', '1', '-t', String(sec), '-i', p));
    // Foto dipas ke kanvas 1080x1920 dengan latar blur supaya tidak ada bilah hitam.
    const parts = o.imagePaths.map((_, i) =>
      `[${i}:v]split=2[bg${i}][fg${i}];` +
      `[bg${i}]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=30:5[b${i}];` +
      `[fg${i}]scale=1080:1920:force_original_aspect_ratio=decrease[f${i}];` +
      `[b${i}][f${i}]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=30,format=yuv420p[v${i}]`,
    );
    const concat = `${o.imagePaths.map((_, i) => `[v${i}]`).join('')}concat=n=${n}:v=1:a=0[vout]`;
    let filter = `${parts.join(';')};${concat}`;
    const args = [...inputs];
    const maps = ['-map', '[vout]'];
    if (o.musicPath) {
      args.push('-stream_loop', '-1', '-i', o.musicPath);
      const start = clamp(o.startSec ?? 0, 0, 6 * 3600);
      filter += `;[${n}:a]atrim=start=${start},asetpts=PTS-STARTPTS,volume=${clamp(o.musicVolume ?? 1, 0, 2)},afade=t=out:st=${Math.max(0, total - 1.2)}:d=1.2[aout]`;
      maps.push('-map', '[aout]');
    }
    await ffmpeg([...args, '-filter_complex', filter, ...maps, '-t', String(total), ...VIDEO_OUT, o.outPath]);
  });
}
