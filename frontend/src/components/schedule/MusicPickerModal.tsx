import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Music2, Pause, Play, Search, Trash2, Upload, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { musicService } from '../../services/index';
import { MusicTrack } from '../../types';

export interface MusicSelection {
  track: MusicTrack;
  startSec: number;
  musicVolume: number;
  keepOriginal: boolean;
  originalVolume: number;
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

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** Pilih musik dari perpustakaan company (unggah file sendiri), atur mulai & volume, dengar pratinjau. */
export default function MusicPickerModal({ canKeepOriginal, applyLabel, applying, onApply, onClose }: Props) {
  const qc = useQueryClient();
  const audioRef = useRef<HTMLAudioElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<MusicTrack | null>(null);
  const [playing, setPlaying] = useState(false);
  const [startSec, setStartSec] = useState(0);
  const [musicVolume, setMusicVolume] = useState(100);
  const [keepOriginal, setKeepOriginal] = useState(false);
  const [originalVolume, setOriginalVolume] = useState(50);

  const { data, isLoading } = useQuery({ queryKey: ['music'], queryFn: musicService.list });
  const tracks = useMemo(() => {
    const list = Array.isArray(data) ? data : [];
    const q = search.trim().toLowerCase();
    return q ? list.filter(t => `${t.title} ${t.artist ?? ''}`.toLowerCase().includes(q)) : list;
  }, [data, search]);

  const upload = useMutation({
    mutationFn: (file: File) => musicService.upload(file),
    onSuccess: t => {
      qc.invalidateQueries({ queryKey: ['music'] });
      setSelected(t);
      toast.success('Musik ditambahkan');
    },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal mengunggah musik'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => musicService.delete(id),
    onSuccess: (_r, id) => {
      qc.invalidateQueries({ queryKey: ['music'] });
      if (selected?.id === id) { setSelected(null); setPlaying(false); }
    },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal menghapus musik'),
  });

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    a.volume = Math.min(1, musicVolume / 100);
  }, [musicVolume]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    a.pause();
    setPlaying(false);
    setStartSec(0);
  }, [selected?.id]);

  const toggle = () => {
    const a = audioRef.current;
    if (!a || !selected) return;
    if (playing) { a.pause(); setPlaying(false); return; }
    a.currentTime = startSec;
    void a.play().then(() => setPlaying(true)).catch(() => toast.error('Tidak bisa memutar musik ini'));
  };

  const maxStart = Math.max(0, (selected?.durationSec ?? 0) - 5);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4">
          <h3 className="flex items-center gap-2 text-base font-semibold text-gray-900"><Music2 className="h-4 w-4" /> Pilih musik</h3>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex items-center gap-2 border-b border-gray-100 px-5 py-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari lagu"
              className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-3 text-sm focus:border-blue-300 focus:outline-none" />
          </div>
          <button onClick={() => fileRef.current?.click()} disabled={upload.isPending}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">
            {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Unggah lagu
          </button>
          <input ref={fileRef} type="file" accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,audio/wav,audio/x-wav,audio/ogg" hidden
            onChange={e => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ''; }} />
        </div>

        <div className="min-h-[140px] flex-1 overflow-y-auto">
          {isLoading ? (
            <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
          ) : tracks.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-gray-400">
              {search ? 'Lagu tidak ditemukan.' : 'Belum ada musik. Klik "Unggah lagu" (MP3, M4A, WAV, maks. 30 MB).'}
            </p>
          ) : (
            tracks.map(t => (
              <div key={t.id} onClick={() => setSelected(t)}
                className={`flex cursor-pointer items-center gap-3 border-b border-gray-50 px-5 py-3 ${selected?.id === t.id ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
                <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-purple-500 to-pink-500 text-white"><Music2 className="h-4 w-4" /></div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-gray-800">{t.title}</p>
                  <p className="truncate text-xs text-gray-400">{t.artist || 'Tanpa artis'} · {fmt(t.durationSec)}</p>
                </div>
                <button onClick={e => { e.stopPropagation(); if (confirm(`Hapus "${t.title}" dari perpustakaan?`)) remove.mutate(t.id); }}
                  className="p-1.5 text-gray-300 hover:text-red-500" title="Hapus"><Trash2 className="h-4 w-4" /></button>
              </div>
            ))
          )}
        </div>

        {selected && (
          <div className="space-y-3 border-t border-gray-100 bg-gray-50 px-5 py-4">
            <audio ref={audioRef} src={selected.url} onEnded={() => setPlaying(false)} preload="metadata" />
            <div className="flex items-center gap-3">
              <button onClick={toggle} className="flex h-9 w-9 items-center justify-center rounded-full bg-gray-900 text-white">
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>
              <p className="min-w-0 flex-1 truncate text-sm font-medium text-gray-800">{selected.title}</p>
            </div>
            <label className="block text-xs text-gray-500">
              Mulai dari detik {fmt(startSec)}
              <input type="range" min={0} max={maxStart} step={1} value={startSec}
                onChange={e => { const v = Number(e.target.value); setStartSec(v); if (audioRef.current) audioRef.current.currentTime = v; }}
                className="mt-1 w-full" disabled={maxStart === 0} />
            </label>
            <label className="block text-xs text-gray-500">
              Volume musik {musicVolume}%
              <input type="range" min={0} max={150} step={5} value={musicVolume} onChange={e => setMusicVolume(Number(e.target.value))} className="mt-1 w-full" />
            </label>
            {canKeepOriginal && (
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-xs text-gray-700">
                  <input type="checkbox" checked={keepOriginal} onChange={e => setKeepOriginal(e.target.checked)} /> Pertahankan suara asli video
                </label>
                {keepOriginal && (
                  <label className="block text-xs text-gray-500">
                    Volume suara asli {originalVolume}%
                    <input type="range" min={0} max={150} step={5} value={originalVolume} onChange={e => setOriginalVolume(Number(e.target.value))} className="mt-1 w-full" />
                  </label>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-gray-100 px-5 py-4">
          <p className="text-[11px] leading-snug text-gray-400">Pakai lagu yang kamu punya hak gunakan. Katalog musik Instagram tidak bisa diakses lewat API.</p>
          <button
            disabled={!selected || applying}
            onClick={() => selected && onApply({ track: selected, startSec, musicVolume: musicVolume / 100, keepOriginal: canKeepOriginal && keepOriginal, originalVolume: originalVolume / 100 })}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-xl bg-blue-500 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-600 disabled:opacity-50"
          >
            {applying && <Loader2 className="h-4 w-4 animate-spin" />} {applyLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
