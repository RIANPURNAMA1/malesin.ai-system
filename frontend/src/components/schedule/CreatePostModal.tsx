import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, ChevronLeft, ChevronRight, Image as ImageIcon, Instagram, Loader2, MessageSquare, Music2, Play, Plus, Send, Sparkles, Undo2, UploadCloud, Users, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { channelService, postService } from '../../services/index';
import { Post } from '../../types';
import MusicPickerModal, { MusicSelection } from './MusicPickerModal';

const API_BASE = import.meta.env.VITE_API_URL?.replace(/\/api$/, '') || '';
const resolveUrl = (url: string) => (url.startsWith('/') ? `${API_BASE}${url}` : url);

type PostType = 'feed' | 'reel' | 'story';
type MediaEntry = { url: string; type: 'image' | 'video'; originalUrl?: string; musicTitle?: string };

const guessType = (url: string): 'image' | 'video' => (/\.(mp4|mov|m4v)(\?|#|$)/i.test(url) ? 'video' : 'image');
const ACCEPT = 'image/jpeg,image/png,video/mp4,video/quicktime';
const ALLOWED = ['image/jpeg', 'image/png', 'video/mp4', 'video/quicktime'];
const TYPE_LABEL: Record<PostType, string> = { feed: 'Postingan', reel: 'Reel', story: 'Story' };
const UPLOAD_BATCH = 10; // batas file per request di backend
const LOCAL_HOST = /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i;

const FIELD = 'w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 placeholder:text-gray-400 transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15';

const pad = (n: number) => String(n).padStart(2, '0');
const toDateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toTimeStr = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <p className="text-sm font-medium text-gray-800">{label}</p>
        {hint && <p className="text-xs text-gray-400">{hint}</p>}
      </div>
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors ${checked ? 'bg-primary' : 'bg-gray-200'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </button>
    </div>
  );
}

function Section({ icon: Icon, title, children }: { icon: typeof Music2; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl border border-gray-100 bg-white p-4">
      <h4 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="h-3.5 w-3.5" /></span>
        {title}
      </h4>
      {children}
    </section>
  );
}

/**
 * Buat atau ubah post Instagram: Postingan (foto/carousel), Reel, atau Story,
 * lengkap dengan musik, cover, dan jadwal. Kalau `post` diberikan, modal berfungsi sebagai editor.
 */
export default function CreatePostModal({ onClose, post }: { onClose: () => void; post?: Post }) {
  const qc = useQueryClient();
  const editing = !!post;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const opt = post?.options;
  const sched = post?.scheduledAt ? new Date(post.scheduledAt) : null;

  const [postType, setPostType] = useState<PostType>(opt?.postType ?? 'feed');
  const [caption, setCaption] = useState(post?.caption ?? '');
  const [media, setMedia] = useState<MediaEntry[]>((post?.mediaUrls ?? []).map(url => ({ url, type: guessType(url) })));
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [altTexts, setAltTexts] = useState<string[]>(opt?.altTexts ?? []);
  const [urlInput, setUrlInput] = useState('');
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [date, setDate] = useState(sched ? toDateStr(sched) : '');
  const [time, setTime] = useState(sched ? toTimeStr(sched) : '');
  const [channelId, setChannelId] = useState(post?.channelId ?? '');

  const [collabInput, setCollabInput] = useState('');
  const [collaborators, setCollaborators] = useState<string[]>(opt?.collaborators ?? []);
  const [firstComment, setFirstComment] = useState(opt?.firstComment ?? '');
  const [shareToFeed, setShareToFeed] = useState(opt?.shareToFeed ?? true);
  const [commentsEnabled, setCommentsEnabled] = useState(opt?.commentsEnabled ?? true);
  const [isAiGenerated, setIsAiGenerated] = useState(opt?.isAiGenerated ?? false);

  const [coverSec, setCoverSec] = useState((opt?.coverOffsetMs ?? 0) / 1000);
  const [coverUrl, setCoverUrl] = useState(opt?.coverUrl ?? '');
  const [videoDuration, setVideoDuration] = useState(0);

  const [pickerFor, setPickerFor] = useState<'video' | 'photos' | null>(null);
  const [secondsPerSlide, setSecondsPerSlide] = useState(3);
  const [processing, setProcessing] = useState(false);

  const { data: channelData } = useQuery({ queryKey: ['channels'], queryFn: channelService.list });
  const igAccounts = (Array.isArray(channelData) ? channelData : []).filter(c => c.type === 'INSTAGRAM' && c.metadata?.provider === 'ZERNIO' && c.isActive);
  const activeAccount = igAccounts.find(c => c.id === (channelId || igAccounts[0]?.id));

  const dirty = !editing && (caption.trim().length > 0 || media.length > 0);
  const requestClose = () => {
    if (dirty && !window.confirm('Buang postingan yang belum disimpan?')) return;
    onClose();
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape' && !pickerFor) requestClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickerFor, dirty]);

  const selected = media[Math.min(selectedIdx, Math.max(0, media.length - 1))];
  const videos = media.filter(m => m.type === 'video').length;
  const onlyPhotos = media.length > 0 && videos === 0;
  const singleVideo = media.length === 1 && videos === 1;
  const isReel = postType === 'reel' || (postType === 'feed' && singleVideo);

  // Aturan Instagram per jenis post, ditampilkan sebelum menekan tombol simpan.
  const problem = useMemo(() => {
    if (!media.length) return null;
    if (postType === 'reel' && !singleVideo) return 'Reel harus tepat 1 video. Untuk foto, pakai "Buat Reel dari foto".';
    if (postType === 'story' && media.length !== 1) return 'Story hanya 1 gambar atau video per post.';
    if (media.length > 20) return 'Carousel maksimal 20 media.';
    if (caption.length > 2200) return 'Keterangan maksimal 2.200 karakter.';
    return null;
  }, [media.length, postType, singleVideo, caption.length]);

  const unreachable = media.some(m => LOCAL_HOST.test(resolveUrl(m.url)));

  const addFiles = async (files: File[]) => {
    const ok = files.filter(f => ALLOWED.includes(f.type));
    if (ok.length < files.length) toast.error('Hanya JPG, PNG, MP4, atau MOV yang diterima Instagram');
    if (!ok.length) return;
    const limit = postType === 'feed' ? 20 : 1;
    if (media.length + ok.length > limit) {
      toast.error(limit === 1 ? `${TYPE_LABEL[postType]} hanya boleh 1 media` : 'Maksimal 20 media');
      return;
    }
    setUploading(true);
    try {
      const uploaded: { url: string; type: 'image' | 'video' }[] = [];
      for (let i = 0; i < ok.length; i += UPLOAD_BATCH) {
        uploaded.push(...(await postService.uploadMedia(ok.slice(i, i + UPLOAD_BATCH))));
      }
      setMedia(m => [...m, ...uploaded.map(u => ({ url: u.url, type: u.type }))]);
      if (ok.length === 1 && ok[0].type.startsWith('video/') && media.length === 0 && postType === 'feed') setPostType('reel');
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Gagal mengunggah media');
    } finally {
      setUploading(false);
    }
  };

  const addUrl = () => {
    const u = urlInput.trim();
    if (!u) return;
    if (!/^https?:\/\//i.test(u)) { toast.error('URL harus diawali http:// atau https://'); return; }
    setMedia(m => [...m, { url: u, type: guessType(u) }]);
    setUrlInput('');
  };

  const removeMedia = (i: number) => {
    setMedia(list => list.filter((_, idx) => idx !== i));
    setAltTexts(a => a.filter((_, idx) => idx !== i));
    setSelectedIdx(0);
    setVideoDuration(0);
    setCoverUrl('');
    setCoverSec(0);
  };

  const moveMedia = (dir: -1 | 1) => {
    const j = selectedIdx + dir;
    if (j < 0 || j >= media.length) return;
    const swap = <T,>(arr: T[]) => { const c = [...arr]; [c[selectedIdx], c[j]] = [c[j], c[selectedIdx]]; return c; };
    setMedia(swap);
    setAltTexts(a => { const c = [...a]; while (c.length < media.length) c.push(''); return swap(c); });
    setSelectedIdx(j);
  };

  const addCollaborator = () => {
    const c = collabInput.trim().replace(/^@/, '');
    if (!c) return;
    if (!/^[A-Za-z0-9._]{1,30}$/.test(c)) { toast.error('Username Instagram tidak valid'); return; }
    if (collaborators.length >= 3) { toast.error('Maksimal 3 kolaborator'); return; }
    if (!collaborators.includes(c)) setCollaborators(l => [...l, c]);
    setCollabInput('');
  };

  const uploadCover = async (file: File) => {
    if (!['image/jpeg', 'image/png'].includes(file.type)) { toast.error('Cover harus JPG atau PNG'); return; }
    try {
      const [u] = await postService.uploadMedia([file]);
      setCoverUrl(u.url);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Gagal mengunggah cover');
    }
  };

  // ── Musik ──────────────────────────────────────────────────────────────
  /** Lagu katalog berlisensi CC wajib dikreditkan: tambahkan ke keterangan kalau belum ada. */
  const addCredit = (credit?: string) => {
    if (credit) setCaption(c => (c.includes(credit) ? c : c.trim() ? `${c.trimEnd()}\n\n${credit}` : credit));
  };

  const applyMusicToVideo = async (sel: MusicSelection) => {
    const target = media.findIndex(m => m.type === 'video');
    if (target < 0) return;
    setProcessing(true);
    try {
      const base = media[target].originalUrl ?? media[target].url; // selalu campur dari video asli
      const out = await postService.mixMusic({
        videoUrl: base, trackId: sel.track.id, startSec: sel.startSec, musicVolume: sel.musicVolume,
        keepOriginal: sel.keepOriginal, originalVolume: sel.originalVolume,
      });
      setMedia(list => list.map((m, i) => (i === target ? { type: 'video', url: out.url, originalUrl: base, musicTitle: sel.track.title } : m)));
      setPickerFor(null);
      addCredit(sel.credit);
      toast.success('Musik dipasang ke video');
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Gagal memasang musik');
    } finally {
      setProcessing(false);
    }
  };

  const makeReelFromPhotos = async (sel?: MusicSelection) => {
    const imageUrls = media.filter(m => m.type === 'image').map(m => m.url);
    if (!imageUrls.length) return;
    setProcessing(true);
    try {
      const out = await postService.reelFromPhotos({
        imageUrls, secondsPerSlide,
        ...(sel ? { trackId: sel.track.id, startSec: sel.startSec, musicVolume: sel.musicVolume } : {}),
      });
      setMedia([{ type: 'video', url: out.url, musicTitle: sel?.track.title }]);
      setAltTexts([]);
      setSelectedIdx(0);
      setPostType('reel');
      setPickerFor(null);
      addCredit(sel?.credit);
      toast.success('Reel dibuat dari foto');
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Gagal membuat Reel');
    } finally {
      setProcessing(false);
    }
  };

  const undoMusic = () => setMedia(list => list.map(m => (m.originalUrl ? { type: 'video', url: m.originalUrl } : m)));

  const setQuickSchedule = (d: Date) => { setDate(toDateStr(d)); setTime(toTimeStr(d)); };
  const quick = [
    { label: '1 jam lagi', at: () => new Date(Date.now() + 3_600_000) },
    { label: 'Besok 09:00', at: () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d; } },
    { label: 'Besok 19:00', at: () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(19, 0, 0, 0); return d; } },
  ];

  // ── Simpan ─────────────────────────────────────────────────────────────
  const buildPayload = () => {
    if ((date && !time) || (!date && time)) throw new Error('Isi tanggal dan jam jadwal');
    if (!media.length) throw new Error('Tambahkan minimal 1 gambar atau video');
    if (problem) throw new Error(problem);
    const scheduledAt = date && time ? new Date(`${date}T${time}`) : undefined;
    if (scheduledAt && scheduledAt.getTime() < Date.now() - 60_000) throw new Error('Waktu jadwal sudah lewat');
    return {
      platform: 'INSTAGRAM',
      caption,
      mediaUrls: media.map(m => m.url),
      scheduledAt: scheduledAt?.toISOString() ?? '',
      ...(activeAccount ? { channelId: activeAccount.id } : {}),
      options: {
        postType, shareToFeed, collaborators, firstComment, commentsEnabled, isAiGenerated,
        altTexts: media.map((_, i) => altTexts[i] ?? ''),
        ...(isReel ? (coverUrl ? { coverUrl } : { coverOffsetMs: Math.round(coverSec * 1000) }) : {}),
      },
    };
  };

  const save = useMutation({
    mutationFn: async (publishNow: boolean) => {
      const payload = buildPayload();
      const saved = editing
        ? await postService.update(post!.id, { ...payload, ...(payload.scheduledAt ? {} : { status: 'DRAFT' }) } as any)
        : await postService.create({ ...payload, scheduledAt: payload.scheduledAt || undefined } as any);
      if (publishNow) {
        try {
          await postService.publishNow(saved.id);
        } catch (err: any) {
          const msg = err?.response?.data?.message || err?.message || 'kesalahan tidak diketahui';
          throw new Error(`Tersimpan sebagai draft, tetapi gagal diposting: ${msg}`);
        }
      }
      return saved;
    },
    onSuccess: (_p, publishNow) => {
      qc.invalidateQueries({ queryKey: ['posts'] });
      toast.success(publishNow ? 'Sedang diposting ke Instagram' : editing ? 'Perubahan disimpan' : date ? 'Post dijadwalkan!' : 'Draft disimpan');
      onClose();
    },
    onError: (err: any) => {
      qc.invalidateQueries({ queryKey: ['posts'] });
      toast.error(err?.response?.data?.message || err?.message || 'Gagal menyimpan post');
    },
  });

  const busy = save.isPending || processing || uploading;
  const hasSchedule = !!(date && time);
  const primaryLabel = editing ? 'Simpan perubahan' : hasSchedule ? 'Jadwalkan' : 'Simpan draft';
  const summary = [
    media.length ? `${media.length} media` : 'Belum ada media',
    TYPE_LABEL[isReel && postType === 'feed' ? 'reel' : postType],
    hasSchedule ? new Date(`${date}T${time}`).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Tanpa jadwal',
  ].join(' · ');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={requestClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative flex w-full max-w-5xl animate-slide-up flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" style={{ height: '90vh', maxHeight: '860px' }} onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-gray-100 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-tr from-[#F77737] via-[#E1306C] to-[#833AB4] text-white"><Instagram className="h-4 w-4" /></div>
            <h3 className="text-base font-semibold text-gray-900">{editing ? 'Ubah postingan' : 'Buat postingan'}</h3>
          </div>
          <div className="flex rounded-xl bg-gray-100 p-1">
            {(['feed', 'reel', 'story'] as PostType[]).map(t => (
              <button key={t} type="button" onClick={() => setPostType(t)}
                className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition-all ${postType === t ? 'bg-white text-primary shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                {TYPE_LABEL[t]}
              </button>
            ))}
          </div>
          <button type="button" onClick={requestClose} className="rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600" aria-label="Tutup"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* ── Kiri: media ── */}
          <div className="relative flex min-h-0 w-[52%] flex-col gap-3 bg-gray-50 p-5">
            {media.length > 0 && selected ? (
              <>
                <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl bg-gray-900">
                  {selected.type === 'video' ? (
                    <video ref={videoRef} key={selected.url} src={resolveUrl(selected.url)} controls className="h-full w-full object-contain"
                      onLoadedMetadata={e => setVideoDuration(e.currentTarget.duration || 0)} />
                  ) : (
                    <img src={resolveUrl(selected.url)} alt="Preview" className="h-full w-full object-contain" />
                  )}
                  {media.length > 1 && <span className="absolute left-3 top-3 rounded-full bg-black/60 px-2.5 py-0.5 text-[11px] font-medium text-white">Carousel · {selectedIdx + 1}/{media.length}</span>}
                  {selected.musicTitle && (
                    <span className="absolute bottom-3 left-3 flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-[11px] text-white"><Music2 className="h-3 w-3" /> {selected.musicTitle}</span>
                  )}
                </div>

                {isReel && singleVideo && (
                  <div className="space-y-2 rounded-2xl border border-gray-100 bg-white p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-gray-700">Cover Reel: <span className="font-normal text-gray-500">{coverUrl ? 'gambar sendiri' : `potongan detik ke-${coverSec.toFixed(1)}`}</span></span>
                      <span className="flex items-center gap-3">
                        {coverUrl && <button type="button" onClick={() => setCoverUrl('')} className="font-medium text-primary hover:underline">Pakai potongan video</button>}
                        <button type="button" onClick={() => coverInputRef.current?.click()} className="font-medium text-primary hover:underline">Unggah cover</button>
                      </span>
                    </div>
                    {!coverUrl && videoDuration > 0 && (
                      <input type="range" min={0} max={Math.max(0.1, videoDuration - 0.1)} step={0.1} value={Math.min(coverSec, videoDuration)} className="w-full accent-primary"
                        onChange={e => { const v = Number(e.target.value); setCoverSec(v); if (videoRef.current) videoRef.current.currentTime = v; }} />
                    )}
                    {coverUrl && <img src={resolveUrl(coverUrl)} alt="Cover" className="h-14 rounded-lg object-cover" />}
                    <input ref={coverInputRef} type="file" accept="image/jpeg,image/png" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void uploadCover(f); e.target.value = ''; }} />
                  </div>
                )}

                <div className="flex flex-shrink-0 items-center gap-2 overflow-x-auto py-1">
                  {media.map((m, i) => (
                    <div key={`${m.url}-${i}`} onClick={() => setSelectedIdx(i)}
                      className={`relative h-14 w-14 flex-shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 transition-all ${i === selectedIdx ? 'border-primary' : 'border-transparent opacity-70 hover:opacity-100'}`}>
                      {m.type === 'video' ? <div className="flex h-full w-full items-center justify-center bg-gray-800"><Play className="h-5 w-5 text-white" /></div>
                        : <img src={resolveUrl(m.url)} alt="" className="h-full w-full object-cover" />}
                      <button type="button" onClick={e => { e.stopPropagation(); removeMedia(i); }} className="absolute right-0 top-0 rounded-bl-lg bg-black/70 p-0.5 text-white" aria-label="Hapus media"><X className="h-3 w-3" /></button>
                    </div>
                  ))}
                  {media.length < 20 && postType === 'feed' && (
                    <button type="button" onClick={() => fileInputRef.current?.click()} disabled={uploading}
                      className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-xl border-2 border-dashed border-primary/30 text-primary transition-colors hover:bg-primary/5" title="Tambah media (carousel)">
                      {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Plus className="h-5 w-5" />}
                    </button>
                  )}
                  {media.length > 1 && (
                    <div className="ml-auto flex flex-shrink-0 gap-1">
                      <button type="button" onClick={() => moveMedia(-1)} disabled={selectedIdx === 0} className="rounded-lg bg-white p-1.5 text-gray-600 shadow-sm hover:bg-gray-100 disabled:opacity-40" title="Geser ke kiri"><ChevronLeft className="h-4 w-4" /></button>
                      <button type="button" onClick={() => moveMedia(1)} disabled={selectedIdx === media.length - 1} className="rounded-lg bg-white p-1.5 text-gray-600 shadow-sm hover:bg-gray-100 disabled:opacity-40" title="Geser ke kanan"><ChevronRight className="h-4 w-4" /></button>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div
                onDragOver={e => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={e => { e.preventDefault(); setDragOver(false); void addFiles(Array.from(e.dataTransfer.files)); }}
                onClick={() => fileInputRef.current?.click()}
                className={`flex h-full w-full cursor-pointer flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed px-6 transition-all ${dragOver ? 'border-primary bg-primary/10' : 'border-primary/25 bg-white hover:border-primary/50 hover:bg-primary/5'}`}
              >
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary">
                  {uploading ? <Loader2 className="h-8 w-8 animate-spin" /> : <UploadCloud className="h-8 w-8" />}
                </div>
                <div className="text-center">
                  <p className="text-base font-semibold text-gray-900">{uploading ? 'Mengunggah...' : 'Unggah foto atau video'}</p>
                  <p className="mt-1 text-sm text-gray-500">Klik atau seret file ke sini</p>
                  <p className="mt-0.5 text-xs text-gray-400">JPG, PNG, MP4, MOV · maks. 100 MB · pilih banyak foto untuk carousel</p>
                </div>
                <div className="flex w-full max-w-xs items-center gap-2" onClick={e => e.stopPropagation()}>
                  <input type="url" value={urlInput} onChange={e => setUrlInput(e.target.value)} placeholder="atau tempel URL media"
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addUrl(); } }} className={FIELD} />
                  <button type="button" onClick={addUrl} disabled={!urlInput.trim()} className="flex-shrink-0 rounded-xl bg-primary px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-dark disabled:opacity-40">Tambah</button>
                </div>
              </div>
            )}
            <input ref={fileInputRef} type="file" multiple={postType === 'feed'} accept={ACCEPT} hidden
              onChange={e => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
            {processing && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-white/85 text-gray-700 backdrop-blur-sm">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-sm">Memproses video... bisa memakan waktu hingga satu menit.</p>
              </div>
            )}
          </div>

          {/* ── Kanan: pengaturan ── */}
          <div className="flex min-h-0 w-[48%] flex-col gap-3 overflow-y-auto border-l border-gray-100 bg-gray-50/60 p-5">
            <div className="flex items-center gap-3 rounded-2xl border border-gray-100 bg-white px-4 py-3">
              <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-yellow-400 via-red-500 to-purple-600 text-sm font-bold text-white">
                {(activeAccount?.name ?? 'I').replace(/^Instagram\s*@?/i, '').charAt(0).toUpperCase() || 'I'}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] uppercase tracking-wide text-gray-400">Posting sebagai</p>
                {igAccounts.length > 1 ? (
                  <select value={channelId || igAccounts[0].id} onChange={e => setChannelId(e.target.value)} className="w-full bg-transparent text-sm font-semibold text-gray-900 focus:outline-none">
                    {igAccounts.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                ) : (
                  <p className="truncate text-sm font-semibold text-gray-900">{activeAccount?.name ?? 'Belum ada akun'}</p>
                )}
              </div>
            </div>

            {!activeAccount && (
              <p className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-xs text-amber-700">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                <span>Belum ada Instagram yang tersambung lewat Zernio. Hubungkan di menu <b>Connected Platforms → Instagram</b> supaya jadwal dipublikasikan otomatis.</span>
              </p>
            )}
            {unreachable && (
              <p className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-xs text-amber-700">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                <span>Media masih beralamat <b>localhost</b>, jadi Instagram/Zernio tidak bisa mengambilnya. Set <code>PUBLIC_BASE_URL</code> di backend ke domain publik sebelum memposting.</span>
              </p>
            )}
            {problem && <p className="flex gap-2 rounded-xl bg-red-50 px-3 py-2.5 text-xs text-red-600"><AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />{problem}</p>}

            <section className="rounded-2xl border border-gray-100 bg-white p-4">
              <textarea value={caption} onChange={e => setCaption(e.target.value)} placeholder="Tulis keterangan..." rows={4}
                className="w-full resize-none border-none bg-transparent text-sm text-gray-800 placeholder:text-gray-400 focus:outline-none" />
              <p className={`text-right text-[11px] ${caption.length > 2200 ? 'font-semibold text-red-500' : 'text-gray-400'}`}>{caption.length}/2200</p>
            </section>

            <Section icon={Music2} title="Musik">
              {(singleVideo || (videos > 0 && postType === 'story')) && (
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" disabled={busy} onClick={() => setPickerFor('video')} className="rounded-xl border border-primary/30 bg-primary/5 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 disabled:opacity-50">
                    {selected?.musicTitle ? 'Ganti musik' : 'Tambahkan musik ke video'}
                  </button>
                  {media.some(m => m.originalUrl) && (
                    <button type="button" onClick={undoMusic} className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-800"><Undo2 className="h-3.5 w-3.5" /> Kembalikan suara asli</button>
                  )}
                </div>
              )}
              {onlyPhotos && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1.5 text-xs text-gray-600">
                      Durasi per foto
                      <select value={secondsPerSlide} onChange={e => setSecondsPerSlide(Number(e.target.value))} className="rounded-lg border border-gray-200 bg-white px-1.5 py-1 text-xs">
                        {[2, 3, 4, 5, 7].map(s => <option key={s} value={s}>{s} dtk</option>)}
                      </select>
                    </label>
                    <button type="button" disabled={busy} onClick={() => setPickerFor('photos')} className="rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-primary-dark disabled:opacity-50">Buat Reel dari foto + musik</button>
                    <button type="button" disabled={busy} onClick={() => void makeReelFromPhotos()} className="text-xs text-gray-500 underline disabled:opacity-50">tanpa musik</button>
                  </div>
                  <p className="text-xs leading-snug text-gray-400">Foto atau carousel di feed tidak bisa diberi musik lewat API Instagram. Ubah foto menjadi Reel untuk menambahkan musik.</p>
                </div>
              )}
              {!media.length && <p className="text-xs text-gray-400">Unggah video atau foto dulu, lalu pilih musik dari perpustakaanmu.</p>}
              {media.length > 0 && !singleVideo && !onlyPhotos && <p className="text-xs text-gray-400">Musik bisa dipasang ke 1 video (Reel/Story). Carousel campuran tidak mendukung musik.</p>}
            </Section>

            {selected && (
              <Section icon={ImageIcon} title={`Teks alternatif${media.length > 1 ? ` (media ${selectedIdx + 1})` : ''}`}>
                <input type="text" className={FIELD} placeholder="Deskripsikan media ini untuk pengguna dengan gangguan penglihatan"
                  value={altTexts[selectedIdx] ?? ''} onChange={e => setAltTexts(a => { const c = [...a]; while (c.length < media.length) c.push(''); c[selectedIdx] = e.target.value; return c; })} />
              </Section>
            )}

            {postType !== 'story' && (
              <Section icon={Users} title="Kolaborasi & komentar">
                <div>
                  <p className="mb-1.5 text-xs text-gray-500">Kolaborator (maks. 3)</p>
                  <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-2.5 py-1.5 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15">
                    {collaborators.map(c => (
                      <span key={c} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                        @{c}<button type="button" onClick={() => setCollaborators(l => l.filter(x => x !== c))} aria-label={`Hapus ${c}`}><X className="h-3 w-3" /></button>
                      </span>
                    ))}
                    {collaborators.length < 3 && (
                      <input value={collabInput} onChange={e => setCollabInput(e.target.value)} placeholder="@username lalu Enter"
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCollaborator(); } }} onBlur={addCollaborator}
                        className="min-w-[140px] flex-1 border-none bg-transparent py-0.5 text-sm focus:outline-none" />
                    )}
                  </div>
                </div>
                <div>
                  <p className="mb-1.5 text-xs text-gray-500">Komentar pertama (opsional)</p>
                  <input className={FIELD} value={firstComment} onChange={e => setFirstComment(e.target.value)} placeholder="Mis. hashtag atau link info" />
                </div>
              </Section>
            )}

            <Section icon={Sparkles} title="Pengaturan">
              {isReel && <Toggle checked={shareToFeed} onChange={setShareToFeed} label="Tampilkan juga di feed" hint="Reel muncul di grid profil" />}
              <Toggle checked={commentsEnabled} onChange={setCommentsEnabled} label="Izinkan komentar" />
              <Toggle checked={isAiGenerated} onChange={setIsAiGenerated} label="Beri label konten AI" />
            </Section>

            <Section icon={CalendarClock} title="Jadwalkan">
              <div className="flex flex-wrap gap-1.5">
                {quick.map(q => (
                  <button key={q.label} type="button" onClick={() => setQuickSchedule(q.at())}
                    className="rounded-full border border-gray-200 px-3 py-1 text-xs text-gray-600 transition-colors hover:border-primary hover:text-primary">{q.label}</button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input type="date" value={date} min={toDateStr(new Date())} onChange={e => setDate(e.target.value)} className={FIELD} />
                <input type="time" value={time} onChange={e => setTime(e.target.value)} className={FIELD} />
              </div>
              {hasSchedule && (
                <p className="text-xs text-gray-500">{new Date(`${date}T${time}`).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} • {time}</p>
              )}
              {(date || time) && <button type="button" onClick={() => { setDate(''); setTime(''); }} className="text-xs text-gray-400 underline hover:text-gray-600">Hapus jadwal</button>}
            </Section>
          </div>
        </div>

        {/* Footer aksi */}
        <div className="flex flex-shrink-0 items-center justify-between gap-3 border-t border-gray-100 bg-white px-5 py-3">
          <p className="truncate text-xs text-gray-500">{summary}</p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={requestClose} className="rounded-xl px-4 py-2 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-100">Batal</button>
            {activeAccount && !hasSchedule && (
              <button type="button" disabled={busy} onClick={() => save.mutate(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-primary px-4 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/5 disabled:opacity-50">
                <Send className="h-4 w-4" /> Posting sekarang
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => save.mutate(false)} className="gradient-btn px-5 py-2 text-sm disabled:opacity-50">
              {save.isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Menyimpan...</> : <>{hasSchedule ? <CalendarClock className="h-4 w-4" /> : <MessageSquare className="h-4 w-4" />} {primaryLabel}</>}
            </button>
          </div>
        </div>
      </div>

      {pickerFor && (
        <MusicPickerModal
          canKeepOriginal={pickerFor === 'video'}
          applyLabel={pickerFor === 'video' ? 'Pasang ke video' : 'Buat Reel'}
          applying={processing}
          onApply={sel => (pickerFor === 'video' ? void applyMusicToVideo(sel) : void makeReelFromPhotos(sel))}
          onClose={() => setPickerFor(null)}
        />
      )}
    </div>
  );
}
