import axios from 'axios';
import fs from 'fs/promises';
import path from 'path';
import { randomUUID } from 'crypto';
import { createError } from '../../middlewares/error.middleware';
import { UPLOADS_ROOT } from '../knowledge/knowledge-upload';

/**
 * Katalog musik rekomendasi (seperti pemilih musik Instagram) dari Jamendo.
 * Katalog musik Instagram sendiri tidak bisa diakses lewat API, jadi dipakai katalog
 * berlisensi Creative Commons. Butuh JAMENDO_CLIENT_ID (gratis di devportal.jamendo.com).
 * Lagu non-komersial (CC ...-NC) disaring kecuali MUSIC_ALLOW_NONCOMMERCIAL=true.
 */
const BASE = (process.env.JAMENDO_API_BASE || 'https://api.jamendo.com/v3.0').replace(/\/+$/, '');
const MAX_BYTES = 30 * 1024 * 1024;
const PAGE_SIZE = 40;

export const catalogConfigured = () => !!process.env.JAMENDO_CLIENT_ID?.trim();
const allowNonCommercial = () => process.env.MUSIC_ALLOW_NONCOMMERCIAL === 'true';
const clientId = () => {
  const id = process.env.JAMENDO_CLIENT_ID?.trim();
  if (!id) throw createError('Katalog musik belum diaktifkan (JAMENDO_CLIENT_ID belum diset di server)', 503);
  return id;
};

interface JamendoTrack {
  id: string;
  name: string;
  duration: number;
  artist_name: string;
  image?: string;
  audio?: string;
  audiodownload?: string;
  audiodownload_allowed?: boolean;
  license_ccurl?: string;
}

export interface CatalogTrack {
  id: string;
  title: string;
  artist: string;
  durationSec: number;
  image: string | null;
  previewUrl: string;
  license: string;
  nonCommercial: boolean;
}

const isNonCommercial = (url?: string) => /licenses\/[a-z-]*nc/i.test(url ?? '');
const licenseLabel = (url?: string) => {
  const m = /licenses\/([a-z-]+)\//i.exec(url ?? '');
  return m ? `CC ${m[1].toUpperCase()}` : 'Jamendo';
};

async function call(endpoint: string, params: Record<string, string | number>): Promise<JamendoTrack[]> {
  try {
    const res = await axios.get(`${BASE}/${endpoint}/`, {
      params: { client_id: clientId(), format: 'json', ...params },
      timeout: 15_000,
    });
    const h = res.data?.headers;
    if (h && h.status && h.status !== 'success') throw createError(`Katalog musik: ${h.error_message || 'permintaan ditolak'}`, 502);
    return Array.isArray(res.data?.results) ? res.data.results : [];
  } catch (err: any) {
    if (err?.statusCode) throw err;
    throw createError('Katalog musik tidak bisa dihubungi, coba lagi sebentar', 502);
  }
}

/** Cari lagu / ambil yang sedang tren. `tag` = genre atau mood (bahasa Inggris, mis. "pop", "relaxation"). */
export async function searchCatalog(opts: { q?: string; tag?: string; page?: number }): Promise<CatalogTrack[]> {
  const q = opts.q?.trim();
  const page = Math.max(1, opts.page ?? 1);
  const rows = await call('tracks', {
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
    type: 'single albumtrack',
    audioformat: 'mp32',
    imagesize: 200,
    groupby: 'artist_id',
    order: q ? 'relevance' : 'popularity_week',
    ...(q ? { search: q } : {}),
    ...(opts.tag ? { tags: opts.tag } : {}),
  });
  return rows
    .filter(t => t.audio && t.audiodownload_allowed !== false && (allowNonCommercial() || !isNonCommercial(t.license_ccurl)))
    .map(t => ({
      id: String(t.id),
      title: t.name,
      artist: t.artist_name,
      durationSec: Math.round(t.duration || 0),
      image: t.image || null,
      previewUrl: t.audio!,
      license: licenseLabel(t.license_ccurl),
      nonCommercial: isNonCommercial(t.license_ccurl),
    }));
}

/** Unduh lagu katalog ke penyimpanan lokal (dipakai ffmpeg). Mengembalikan path relatif & absolut. */
export async function downloadCatalogTrack(id: string, companyId: string): Promise<{ title: string; artist: string; rel: string; abs: string }> {
  if (!/^\d{1,12}$/.test(id)) throw createError('ID lagu tidak valid', 400);
  const [t] = await call('tracks', { id, audiodlformat: 'mp32' });
  if (!t) throw createError('Lagu tidak ditemukan di katalog', 404);
  if (t.audiodownload_allowed === false || !t.audiodownload) throw createError('Artis tidak mengizinkan lagu ini diunduh', 403);
  if (!allowNonCommercial() && isNonCommercial(t.license_ccurl)) throw createError('Lagu ini berlisensi non-komersial', 403);

  const url = new URL(t.audiodownload);
  // Unduhan hanya boleh dari Jamendo (atau host API yang dikonfigurasi, mis. mock saat pengujian).
  const apiUrl = new URL(BASE);
  const trusted = (/(^|\.)jamendo\.com$/i.test(url.hostname) && url.protocol === 'https:') || (url.origin === apiUrl.origin && !!process.env.JAMENDO_API_BASE);
  if (!trusted) throw createError('Sumber unduhan lagu tidak valid', 502);

  let data: Buffer;
  try {
    const res = await axios.get<ArrayBuffer>(url.toString(), { responseType: 'arraybuffer', timeout: 60_000, maxContentLength: MAX_BYTES, maxRedirects: 3 });
    data = Buffer.from(res.data);
  } catch {
    throw createError('Gagal mengunduh lagu dari katalog (mungkin terlalu besar)', 502);
  }
  const rel = path.posix.join('music', companyId, `${Date.now()}-${randomUUID()}.mp3`);
  const abs = path.join(UPLOADS_ROOT, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, data);
  return { title: t.name, artist: t.artist_name, rel, abs };
}
