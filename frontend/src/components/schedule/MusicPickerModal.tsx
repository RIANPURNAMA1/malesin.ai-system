import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Music2, Pause, Play, Search, Sparkles, Trash2, Upload, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { musicService } from '../../services/index';
import { CatalogTrack, MusicTrack } from '../../types';

export interface MusicSelection {
  track: MusicTrack;
  startSec: number;
  musicVolume: number;
  keepOriginal: boolean;
  originalVolume: number;
  /** Kredit lagu (wajib untuk lisensi CC BY), ditambahkan ke keterangan post. */
  credit?: string;
}

interface Props {
  /** Ada suara asli yang bisa dipertahankan (video). Foto → false. */
  canKeepOriginal: boolean;
  /** Teks tombol terapkan, mis. "Pasang ke video" / "Buat Reel". */
  applyLabel: string;
  applying?: boolean;
  onApply: (sel: MusicSelection) => void;
  onClose: () => void;
}

/** Satu baris pilihan, baik dari perpustakaan company maupun katalog rekomendasi. */
interface Item {
  key: string;
  source: 'library' | 'catalog';
  id: string;
  title: string;
  artist: string | null;
  durationSec: number;
  url: string;
  image?: string | null;
  license?: string;
  library?: MusicTrack;
}

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

const fromLibrary = (t: MusicTrack): Item => ({ key: `lib-${t.id}`, source: 'library', id: t.id, title: t.title, artist: t.artist, durationSec: t.durationSec, url: t.url, library: t });
const fromCatalog = (t: CatalogTrack): Item => ({ key: `cat-${t.id}`, source: 'catalog', id: t.id, title: t.title, artist: t.artist, durationSec: t.durationSec, url: t.previewUrl, image: t.image, license: t.license });

const GENRES: { label: string; tag: string }[] = [
  { label: 'Tren', tag: '' },
  { label: 'Pop', tag: 'pop' },
  { label: 'Hip-hop', tag: 'hiphop' },
  { label: 'Elektronik', tag: 'electronic' },
  { label: 'Lo-fi', tag: 'lofi' },
  { label: 'Santai', tag: 'relaxation' },
  { label: 'Semangat', tag: 'energetic' },
  { label: 'Akustik', tag: 'acoustic' },
  { label: 'Sinematik', tag: 'cinematic' },
  { label: 'Jazz', tag: 'jazz' },
  { label: 'Rock', tag: 'rock' },
];

/**
 * Pilih musik: rekomendasi dari katalog (tren, genre/mood, pencarian) atau perpustakaan
 * company (unggah sendiri). Atur titik mulai & volume, dengar pratinjau sebelum dipasang.
 */
export default function MusicPickerModal({ canKeepOriginal, applyLabel, applying, onApply, onClose }: Props) {
  const qc = useQueryClient();
  const audioRef = useRef<HTMLAudioElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const playOnSelect = useRef(false);

  const [tab, setTab] = useState<'catalog' | 'library'>('catalog');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [tag, setTag] = useState('');
  const [selected, setSelected] = useState<Item | null>(null);
  const [playing, setPlaying] = useState(false);
  const [startSec, setStartSec] = useState(0);
  const [musicVolume, setMusicVolume] = useState(100);
  const [keepOriginal, setKeepOriginal] = useState(false);
  const [originalVolume, setOriginalVolume] = useState(50);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 400);
    return () => clearTimeout(t);
  }, [search]);

  // ── Data ───────────────────────────────────────────────────────────────
  const library = useQuery({ queryKey: ['music'], queryFn: musicService.list });
  const libraryTracks = useMemo(() => {
    const list = Array.isArray(library.data) ? library.data : [];
    const q = search.trim().toLowerCase();
    return q ? list.filter(t => `${t.title} ${t.artist ?? ''}`.toLowerCase().includes(q)) : list;
  }, [library.data, search]);

  const catalog = useInfiniteQuery({
    queryKey: ['music-catalog', tag, debounced],
    queryFn: ({ pageParam }) => musicService.catalog({ q: debounced || undefined, tag: tag || undefined, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.tracks.length > 0 ? pages.length + 1 : undefined),
    enabled: tab === 'catalog',
    staleTime: 5 * 60_000,
  });
  const configured = catalog.data?.pages[0]?.configured ?? true;
  const catalogTracks = useMemo(() => {
    const seen = new Set<string>();
    return (catalog.data?.pages ?? []).flatMap(p => p.tracks).filter(t => (seen.has(t.id) ? false : (seen.add(t.id), true)));
  }, [catalog.data]);

  const upload = useMutation({
    mutationFn: (file: File) => musicService.upload(file),
    onSuccess: t => {
      qc.invalidateQueries({ queryKey: ['music'] });
      setSelected(fromLibrary(t));
      toast.success('Musik ditambahkan');
    },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal mengunggah musik'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => musicService.delete(id),
    onSuccess: (_r, id) => {
      qc.invalidateQueries({ queryKey: ['music'] });
      if (selected?.source === 'library' && selected.id === id) { setSelected(null); setPlaying(false); }
    },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal menghapus musik'),
  });

  // ── Pemutar ────────────────────────────────────────────────────────────
  useEffect(() => {
    const a = audioRef.current;
    if (a) a.volume = Math.min(1, musicVolume / 100);
  }, [musicVolume, selected?.key]);

  useEffect(() => {
    const a = audioRef.current;
    setStartSec(0);
    setPlaying(false);
    if (!a) return;
    a.pause();
    if (playOnSelect.current) {
      playOnSelect.current = false;
      a.currentTime = 0;
      void a.play().then(() => setPlaying(true)).catch(() => toast.error('Tidak bisa memutar musik ini'));
    }
  }, [selected?.key]);

  const toggle = () => {
    const a = audioRef.current;
    if (!a || !selected) return;
    if (playing) { a.pause(); setPlaying(false); return; }
    a.currentTime = startSec;
    void a.play().then(() => setPlaying(true)).catch(() => toast.error('Tidak bisa memutar musik ini'));
  };

  const playRow = (item: Item) => {
    if (selected?.key === item.key) { toggle(); return; }
    playOnSelect.current = true;
    setSelected(item);
  };

  const maxStart = Math.max(0, (selected?.durationSec ?? 0) - 5);

  const apply = async () => {
    if (!selected) return;
    let track = selected.library;
    if (selected.source === 'catalog') {
      setImporting(true);
      try {
        track = await musicService.importCatalog(selected.id);
        qc.invalidateQueries({ queryKey: ['music'] });
      } catch (e: any) {
        toast.error(e?.response?.data?.message || 'Gagal mengambil lagu dari katalog');
        return;
      } finally {
        setImporting(false);
      }
    }
    if (!track) return;
    audioRef.current?.pause();
    onApply({
      track, startSec, musicVolume: musicVolume / 100, keepOriginal: canKeepOriginal && keepOriginal, originalVolume: originalVolume / 100,
      credit: selected.source === 'catalog' ? `Musik: ${selected.title} - ${selected.artist ?? 'Tanpa artis'} (Jamendo, ${selected.license ?? 'CC'})` : undefined,
    });
  };

  const busy = applying || importing;

  const renderRow = (item: Item) => {
    const active = selected?.key === item.key;
    return (
      <div key={item.key} onClick={() => setSelected(item)} className={`flex cursor-pointer items-center gap-3 border-b border-gray-50 px-5 py-2.5 transition-colors ${active ? 'bg-primary/5' : 'hover:bg-gray-50'}`}>
        <div className="relative h-11 w-11 flex-shrink-0 overflow-hidden rounded-xl bg-primary/10 text-primary">
          {item.image
            ? <img src={item.image} alt="" className="h-full w-full object-cover" loading="lazy" />
            : <div className="flex h-full w-full items-center justify-center"><Music2 className="h-4 w-4" /></div>}
          <button type="button" onClick={e => { e.stopPropagation(); playRow(item); }}
            className={`absolute inset-0 flex items-center justify-center bg-black/40 text-white transition-opacity ${active && playing ? 'opacity-100' : 'opacity-0 hover:opacity-100'}`} aria-label={active && playing ? 'Jeda' : 'Putar'}>
            {active && playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-gray-800">{item.title}</p>
          <p className="truncate text-xs text-gray-400">{item.artist || 'Tanpa artis'} · {fmt(item.durationSec)}</p>
        </div>
        {item.license && <span className="flex-shrink-0 rounded-md bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-500">{item.license}</span>}
        {item.source === 'library' && (
          <button onClick={e => { e.stopPropagation(); if (confirm(`Hapus "${item.title}" dari perpustakaan?`)) remove.mutate(item.id); }}
            className="p-1.5 text-gray-300 hover:text-red-500" title="Hapus"><Trash2 className="h-4 w-4" /></button>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="flex max-h-[90vh] w-full max-w-lg animate-slide-up flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4">
          <h3 className="flex items-center gap-2 text-base font-semibold text-gray-900"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary"><Music2 className="h-4 w-4" /></span> Pilih musik</h3>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600" aria-label="Tutup"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex gap-1 border-b border-gray-100 px-5 pt-2">
          {([['catalog', 'Rekomendasi'], ['library', `Perpustakaanku${library.data?.length ? ` (${library.data.length})` : ''}`]] as const).map(([k, label]) => (
            <button key={k} type="button" onClick={() => setTab(k)}
              className={`border-b-2 px-3 pb-2 pt-1 text-sm font-medium transition-colors ${tab === k ? 'border-primary text-primary' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
              {k === 'catalog' && <Sparkles className="mr-1 inline h-3.5 w-3.5" />}{label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 px-5 py-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder={tab === 'catalog' ? 'Cari lagu, artis, atau suasana' : 'Cari di perpustakaan'}
              className="w-full rounded-xl border border-gray-200 py-2 pl-9 pr-3 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15" />
          </div>
          {tab === 'library' && (
            <>
              <button onClick={() => fileRef.current?.click()} disabled={upload.isPending}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 disabled:opacity-60">
                {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Unggah lagu
              </button>
              <input ref={fileRef} type="file" accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,audio/wav,audio/x-wav,audio/ogg" hidden
                onChange={e => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ''; }} />
            </>
          )}
        </div>

        {tab === 'catalog' && (
          <div className="flex gap-1.5 overflow-x-auto px-5 pb-3">
            {GENRES.map(g => (
              <button key={g.label} type="button" onClick={() => setTag(g.tag)}
                className={`flex-shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${tag === g.tag ? 'border-primary bg-primary text-white' : 'border-gray-200 text-gray-600 hover:border-primary hover:text-primary'}`}>
                {g.label}
              </button>
            ))}
          </div>
        )}

        <div className="min-h-[180px] flex-1 overflow-y-auto border-t border-gray-100">
          {tab === 'catalog' ? (
            catalog.isLoading ? (
              <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
            ) : catalog.isError ? (
              <p className="px-5 py-10 text-center text-sm text-red-500">{(catalog.error as any)?.response?.data?.message || 'Gagal memuat rekomendasi musik.'}</p>
            ) : !configured ? (
              <div className="px-6 py-10 text-center">
                <p className="text-sm font-medium text-gray-700">Katalog rekomendasi belum diaktifkan</p>
                <p className="mt-1 text-xs leading-relaxed text-gray-400">Admin server perlu mengisi <code>JAMENDO_CLIENT_ID</code> (gratis di devportal.jamendo.com). Sementara itu, pakai tab Perpustakaanku untuk mengunggah lagu sendiri.</p>
              </div>
            ) : catalogTracks.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-gray-400">Lagu tidak ditemukan. Coba kata kunci atau kategori lain.</p>
            ) : (
              <>
                {!debounced && <p className="px-5 pt-3 text-[11px] font-semibold uppercase tracking-wide text-gray-400">{tag ? GENRES.find(g => g.tag === tag)?.label : 'Sedang tren minggu ini'}</p>}
                {catalogTracks.map(t => renderRow(fromCatalog(t)))}
                {catalog.hasNextPage && (
                  <button type="button" onClick={() => void catalog.fetchNextPage()} disabled={catalog.isFetchingNextPage} className="w-full py-3 text-xs font-medium text-primary hover:bg-gray-50 disabled:opacity-60">
                    {catalog.isFetchingNextPage ? 'Memuat...' : 'Muat lebih banyak'}
                  </button>
                )}
              </>
            )
          ) : library.isLoading ? (
            <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
          ) : libraryTracks.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-gray-400">
              {search ? 'Lagu tidak ditemukan.' : 'Belum ada musik. Klik "Unggah lagu" (MP3, M4A, WAV, maks. 30 MB) atau pilih dari Rekomendasi.'}
            </p>
          ) : (
            libraryTracks.map(t => renderRow(fromLibrary(t)))
          )}
        </div>

        {selected && (
          <div className="space-y-3 border-t border-gray-100 bg-gray-50 px-5 py-4">
            <audio ref={audioRef} src={selected.url} onEnded={() => setPlaying(false)} preload="metadata" />
            <div className="flex items-center gap-3">
              <button onClick={toggle} className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-white transition-colors hover:bg-primary-dark" aria-label={playing ? 'Jeda' : 'Putar'}>
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-gray-800">{selected.title}</p>
                <p className="truncate text-xs text-gray-400">{selected.artist || 'Tanpa artis'}{selected.source === 'catalog' && ' · dari katalog'}</p>
              </div>
            </div>
            <label className="block text-xs text-gray-500">
              Mulai dari detik {fmt(startSec)}
              <input type="range" min={0} max={maxStart} step={1} value={startSec}
                onChange={e => { const v = Number(e.target.value); setStartSec(v); if (audioRef.current) audioRef.current.currentTime = v; }}
                className="mt-1 w-full accent-primary" disabled={maxStart === 0} />
            </label>
            <label className="block text-xs text-gray-500">
              Volume musik {musicVolume}%
              <input type="range" min={0} max={150} step={5} value={musicVolume} onChange={e => setMusicVolume(Number(e.target.value))} className="mt-1 w-full accent-primary" />
            </label>
            {canKeepOriginal && (
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-xs text-gray-700">
                  <input type="checkbox" className="accent-primary" checked={keepOriginal} onChange={e => setKeepOriginal(e.target.checked)} /> Pertahankan suara asli video
                </label>
                {keepOriginal && (
                  <label className="block text-xs text-gray-500">
                    Volume suara asli {originalVolume}%
                    <input type="range" min={0} max={150} step={5} value={originalVolume} onChange={e => setOriginalVolume(Number(e.target.value))} className="mt-1 w-full accent-primary" />
                  </label>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-gray-100 px-5 py-4">
          <p className="text-[11px] leading-snug text-gray-400">
            {tab === 'catalog'
              ? 'Rekomendasi dari katalog berlisensi Creative Commons (Jamendo). Kredit lagu ditambahkan ke keterangan. Katalog musik Instagram tidak bisa diakses lewat API.'
              : 'Pakai lagu yang kamu punya hak gunakan. Katalog musik Instagram tidak bisa diakses lewat API.'}
          </p>
          <button disabled={!selected || busy} onClick={() => void apply()} className="gradient-btn whitespace-nowrap px-4 py-2 text-sm disabled:opacity-50">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} {importing ? 'Mengambil lagu...' : applyLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
