import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronLeft, ChevronRight, Image as ImageIcon, Loader2, Music2, Play, Plus, Undo2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { channelService, postService } from '../../services/index';
import MusicPickerModal, { MusicSelection } from './MusicPickerModal';

const API_BASE = import.meta.env.VITE_API_URL?.replace(/\/api$/, '') || '';
const resolveUrl = (url: string) => (url.startsWith('/') ? `${API_BASE}${url}` : url);

type PostType = 'feed' | 'reel' | 'story';
type MediaEntry = { url: string; type: 'image' | 'video'; originalUrl?: string; musicTitle?: string };

const guessType = (url: string): 'image' | 'video' => (/\.(mp4|mov|m4v)(\?|#|$)/i.test(url) ? 'video' : 'image');
const ACCEPT = 'image/jpeg,image/png,video/mp4,video/quicktime';
const TYPE_LABEL: Record<PostType, string> = { feed: 'Postingan', reel: 'Reel', story: 'Story' };

const FIELD = 'w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-800 placeholder:text-gray-400 focus:border-blue-300 focus:outline-none';

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <p className="text-sm text-gray-700">{label}</p>
        {hint && <p className="text-[11px] text-gray-400">{hint}</p>}
      </div>
      <button type="button" onClick={() => onChange(!checked)} className={`relative h-5 w-9 flex-shrink-0 rounded-full transition-all ${checked ? 'bg-blue-500' : 'bg-gray-200'}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
      </button>
    </div>
  );
}

/** Buat post Instagram: Postingan (foto/carousel), Reel, atau Story, lengkap dengan musik, cover, dan jadwal. */
export default function CreatePostModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [postType, setPostType] = useState<PostType>('feed');
  const [caption, setCaption] = useState('');
  const [media, setMedia] = useState<MediaEntry[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [altTexts, setAltTexts] = useState<string[]>([]);
  const [urlInput, setUrlInput] = useState('');
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [channelId, setChannelId] = useState('');

  const [collabInput, setCollabInput] = useState('');
  const [collaborators, setCollaborators] = useState<string[]>([]);
  const [firstComment, setFirstComment] = useState('');
  const [shareToFeed, setShareToFeed] = useState(true);
  const [commentsEnabled, setCommentsEnabled] = useState(true);
  const [isAiGenerated, setIsAiGenerated] = useState(false);

  const [coverSec, setCoverSec] = useState(0);
  const [coverUrl, setCoverUrl] = useState('');
  const [videoDuration, setVideoDuration] = useState(0);

  const [pickerFor, setPickerFor] = useState<'video' | 'photos' | null>(null);
  const [secondsPerSlide, setSecondsPerSlide] = useState(3);
  const [processing, setProcessing] = useState(false);

  const { data: channelData } = useQuery({ queryKey: ['channels'], queryFn: channelService.list });
  const igAccounts = (Array.isArray(channelData) ? channelData : []).filter(c => c.type === 'INSTAGRAM' && c.metadata?.provider === 'ZERNIO' && c.isActive);
  const activeAccount = igAccounts.find(c => c.id === (channelId || igAccounts[0]?.id));

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape' && !pickerFor) onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose, pickerFor]);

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

  const addFiles = async (files: File[]) => {
    const ok = files.filter(f => ['image/jpeg', 'image/png', 'video/mp4', 'video/quicktime'].includes(f.type));
    if (ok.length < files.length) toast.error('Hanya JPG, PNG, MP4, atau MOV yang diterima Instagram');
    if (!ok.length) return;
    if (media.length + ok.length > 20) { toast.error('Maksimal 20 media'); return; }
    setUploading(true);
    try {
      const uploaded = await postService.uploadMedia(ok);
      setMedia(m => [...m, ...uploaded.map(u => ({ url: u.url, type: u.type }))]);
      if (ok.some(f => f.type.startsWith('video/')) && ok.length === 1 && media.length === 0) setPostType('reel');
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
      toast.success('Reel dibuat dari foto');
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Gagal membuat Reel');
    } finally {
      setProcessing(false);
    }
  };

  const undoMusic = () => setMedia(list => list.map(m => (m.originalUrl ? { type: 'video', url: m.originalUrl } : m)));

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
      scheduledAt: scheduledAt?.toISOString(),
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
      const post = await postService.create(buildPayload() as any);
      if (publishNow) await postService.publishNow(post.id);
      return post;
    },
    onSuccess: (_p, publishNow) => {
      qc.invalidateQueries({ queryKey: ['posts'] });
      toast.success(publishNow ? 'Sedang diposting ke Instagram' : date ? 'Post dijadwalkan!' : 'Draft disimpan');
      onClose();
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || err?.message || 'Gagal menyimpan post'),
  });

  const busy = save.isPending || processing || uploading;
  const label = date ? 'Jadwalkan' : 'Simpan draft';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80" onClick={onClose}>
      <div className="relative flex w-full max-w-5xl animate-slide-up flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" style={{ height: '90vh', maxHeight: '860px' }} onClick={e => e.stopPropagation()}>
        <div className="flex flex-shrink-0 items-center justify-between border-b border-gray-200 px-4 py-2">
          <button type="button" onClick={onClose} className="-ml-2 rounded-full p-2 hover:bg-gray-100"><ArrowLeft className="h-5 w-5 text-gray-800" /></button>
          <div className="flex rounded-full bg-gray-100 p-0.5">
            {(['feed', 'reel', 'story'] as PostType[]).map(t => (
              <button key={t} type="button" onClick={() => setPostType(t)}
                className={`rounded-full px-4 py-1 text-xs font-semibold transition-all ${postType === t ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'}`}>
                {TYPE_LABEL[t]}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            {activeAccount && !date && (
              <button type="button" disabled={busy} onClick={() => save.mutate(true)} className="px-2 py-1 text-sm font-semibold text-gray-600 hover:text-gray-900 disabled:opacity-50">
                Posting sekarang
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => save.mutate(false)} className="px-2 py-1 text-sm font-semibold text-blue-500 hover:text-blue-600 disabled:opacity-50">
              {save.isPending ? 'Menyimpan...' : label}
            </button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* ── Kiri: media ── */}
          <div className="relative flex min-h-0 w-[55%] flex-col bg-black">
            {media.length > 0 && selected ? (
              <>
                <div className="relative flex min-h-0 flex-1 items-center justify-center">
                  {selected.type === 'video' ? (
                    <video ref={videoRef} key={selected.url} src={resolveUrl(selected.url)} controls className="h-full w-full object-contain"
                      onLoadedMetadata={e => setVideoDuration(e.currentTarget.duration || 0)} />
                  ) : (
                    <img src={resolveUrl(selected.url)} alt="Preview" className="h-full w-full object-contain" />
                  )}
                  {media.length > 1 && <span className="absolute left-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white">Carousel · {selectedIdx + 1}/{media.length}</span>}
                  {selected.musicTitle && (
                    <span className="absolute bottom-3 left-3 flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-[11px] text-white"><Music2 className="h-3 w-3" /> {selected.musicTitle}</span>
                  )}
                </div>

                {isReel && singleVideo && videoDuration > 0 && (
                  <div className="space-y-1 border-t border-white/10 bg-black px-4 py-2">
                    <div className="flex items-center justify-between text-[11px] text-white/60">
                      <span>Cover: {coverUrl ? 'gambar sendiri' : `detik ke-${coverSec.toFixed(1)}`}</span>
                      <span className="flex items-center gap-3">
                        {coverUrl && <button type="button" onClick={() => setCoverUrl('')} className="text-white/80 underline">Pakai potongan video</button>}
                        <button type="button" onClick={() => coverInputRef.current?.click()} className="text-white/80 underline">Unggah cover</button>
                      </span>
                    </div>
                    {!coverUrl && (
                      <input type="range" min={0} max={Math.max(0.1, videoDuration - 0.1)} step={0.1} value={coverSec} className="w-full"
                        onChange={e => { const v = Number(e.target.value); setCoverSec(v); if (videoRef.current) videoRef.current.currentTime = v; }} />
                    )}
                    {coverUrl && <img src={resolveUrl(coverUrl)} alt="Cover" className="h-14 rounded object-cover" />}
                    <input ref={coverInputRef} type="file" accept="image/jpeg,image/png" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void uploadCover(f); e.target.value = ''; }} />
                  </div>
                )}

                <div className="flex items-center gap-2 overflow-x-auto bg-black/90 px-3 py-2">
                  {media.map((m, i) => (
                    <div key={`${m.url}-${i}`} onClick={() => setSelectedIdx(i)}
                      className={`relative h-14 w-14 flex-shrink-0 cursor-pointer overflow-hidden rounded-md border-2 ${i === selectedIdx ? 'border-white' : 'border-white/20'}`}>
                      {m.type === 'video' ? <div className="flex h-full w-full items-center justify-center bg-white/10"><Play className="h-5 w-5 text-white" /></div>
                        : <img src={resolveUrl(m.url)} alt="" className="h-full w-full object-cover" />}
                      <button type="button" onClick={e => { e.stopPropagation(); removeMedia(i); }} className="absolute right-0 top-0 rounded-bl bg-black/70 p-0.5 text-white"><X className="h-3 w-3" /></button>
                    </div>
                  ))}
                  {media.length < 20 && postType !== 'story' && !(postType === 'reel') && (
                    <button type="button" onClick={() => fileInputRef.current?.click()} disabled={uploading}
                      className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-md border border-dashed border-white/40 text-white/70 hover:bg-white/10" title="Tambah media (carousel)">
                      {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Plus className="h-5 w-5" />}
                    </button>
                  )}
                  {media.length > 1 && (
                    <div className="ml-auto flex flex-shrink-0 gap-1">
                      <button type="button" onClick={() => moveMedia(-1)} className="rounded bg-white/10 p-1.5 text-white hover:bg-white/20" title="Geser ke kiri"><ChevronLeft className="h-4 w-4" /></button>
                      <button type="button" onClick={() => moveMedia(1)} className="rounded bg-white/10 p-1.5 text-white hover:bg-white/20" title="Geser ke kanan"><ChevronRight className="h-4 w-4" /></button>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex h-full w-full items-center justify-center p-8">
                <div
                  onDragOver={e => { e.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={e => { e.preventDefault(); setDragOver(false); void addFiles(Array.from(e.dataTransfer.files)); }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`flex h-full w-full cursor-pointer flex-col items-center justify-center gap-4 rounded-xl border-2 border-dashed transition-all ${dragOver ? 'border-white/60 bg-white/10' : 'border-white/30 hover:border-white/50 hover:bg-white/5'}`}
                >
                  <div className="flex h-20 w-20 items-center justify-center rounded-full bg-white/10">
                    {uploading ? <Loader2 className="h-9 w-9 animate-spin text-white/60" /> : <ImageIcon className="h-9 w-9 text-white/60" />}
                  </div>
                  <div className="text-center">
                    <p className="text-base font-medium text-white">{uploading ? 'Mengunggah...' : 'Unggah foto atau video'}</p>
                    <p className="mt-0.5 px-6 text-sm text-white/50">Klik atau seret · JPG, PNG, MP4, MOV · pilih banyak foto untuk carousel</p>
                  </div>
                  <input type="url" value={urlInput} onChange={e => setUrlInput(e.target.value)} placeholder="atau tempel URL lalu Enter"
                    onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addUrl(); } }} onBlur={addUrl}
                    className="w-64 rounded-lg border border-white/20 bg-white/10 px-4 py-2.5 text-center text-sm text-white placeholder:text-white/30 focus:border-white/50 focus:outline-none" />
                </div>
              </div>
            )}
            <input ref={fileInputRef} type="file" multiple={postType !== 'reel' && postType !== 'story'} accept={ACCEPT} hidden
              onChange={e => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
            {processing && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/70 text-white">
                <Loader2 className="h-8 w-8 animate-spin" />
                <p className="text-sm">Memproses video... bisa memakan waktu hingga satu menit.</p>
              </div>
            )}
          </div>

          {/* ── Kanan: pengaturan ── */}
          <div className="flex min-h-0 w-[45%] flex-col overflow-y-auto">
            <div className="flex items-center gap-3 border-b border-gray-100 px-4 py-3">
              <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-yellow-400 via-red-500 to-purple-600 text-xs font-bold text-white">
                {(activeAccount?.name ?? 'I').replace(/^Instagram\s*@?/i, '').charAt(0).toUpperCase() || 'I'}
              </div>
              {igAccounts.length > 1 ? (
                <select value={channelId || igAccounts[0].id} onChange={e => setChannelId(e.target.value)} className="bg-transparent text-sm font-semibold text-gray-800 focus:outline-none">
                  {igAccounts.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              ) : (
                <span className="text-sm font-semibold text-gray-800">{activeAccount?.name ?? 'Instagram'}</span>
              )}
            </div>
            {!activeAccount && (
              <p className="border-b border-gray-100 bg-amber-50 px-4 py-2 text-xs text-amber-700">
                Belum ada Instagram yang tersambung lewat Zernio. Hubungkan di menu <b>Kanal → Instagram</b> supaya jadwal dipublikasikan otomatis.
              </p>
            )}
            {problem && <p className="border-b border-gray-100 bg-red-50 px-4 py-2 text-xs text-red-600">{problem}</p>}

            <div className="border-b border-gray-100 px-4 py-3">
              <textarea value={caption} onChange={e => setCaption(e.target.value)} placeholder="Tulis keterangan..." rows={4}
                className="w-full resize-none border-none bg-transparent text-sm text-gray-800 placeholder:text-gray-400 focus:outline-none" />
              <p className={`text-right text-[11px] ${caption.length > 2200 ? 'text-red-500' : 'text-gray-400'}`}>{caption.length}/2200</p>
            </div>

            {/* Musik */}
            <div className="space-y-2 border-b border-gray-100 px-4 py-4">
              <div className="flex items-center gap-2 text-sm font-medium text-gray-700"><Music2 className="h-4 w-4" /> Musik</div>
              {(singleVideo || (videos > 0 && postType === 'story')) && (
                <div className="flex items-center gap-2">
                  <button type="button" disabled={busy} onClick={() => setPickerFor('video')} className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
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
                      <select value={secondsPerSlide} onChange={e => setSecondsPerSlide(Number(e.target.value))} className="rounded border border-gray-200 bg-white px-1.5 py-1 text-xs">
                        {[2, 3, 4, 5, 7].map(s => <option key={s} value={s}>{s} dtk</option>)}
                      </select>
                    </label>
                    <button type="button" disabled={busy} onClick={() => setPickerFor('photos')} className="rounded-lg bg-gray-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Buat Reel dari foto + musik</button>
                    <button type="button" disabled={busy} onClick={() => void makeReelFromPhotos()} className="text-xs text-gray-500 underline disabled:opacity-50">tanpa musik</button>
                  </div>
                  <p className="text-[11px] leading-snug text-gray-400">Foto atau carousel di feed tidak bisa diberi musik lewat API Instagram. Ubah foto menjadi Reel untuk menambahkan musik.</p>
                </div>
              )}
              {!media.length && <p className="text-[11px] text-gray-400">Unggah video atau foto dulu, lalu pilih musik dari perpustakaanmu.</p>}
              {media.length > 0 && !singleVideo && !onlyPhotos && <p className="text-[11px] text-gray-400">Musik bisa dipasang ke 1 video (Reel/Story). Carousel campuran tidak mendukung musik.</p>}
            </div>

            {selected && (
              <div className="border-b border-gray-100 px-4 py-3">
                <p className="mb-1 text-xs text-gray-500">Teks alternatif {media.length > 1 ? `(media ${selectedIdx + 1})` : ''}</p>
                <input type="text" className={FIELD} placeholder="Deskripsikan media ini untuk pengguna dengan gangguan penglihatan"
                  value={altTexts[selectedIdx] ?? ''} onChange={e => setAltTexts(a => { const c = [...a]; while (c.length < media.length) c.push(''); c[selectedIdx] = e.target.value; return c; })} />
              </div>
            )}

            {postType !== 'story' && (
              <div className="space-y-3 border-b border-gray-100 px-4 py-4">
                <div>
                  <p className="mb-1 text-xs text-gray-500">Kolaborator (maks. 3)</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {collaborators.map(c => (
                      <span key={c} className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1 text-xs text-gray-700">
                        @{c}<button type="button" onClick={() => setCollaborators(l => l.filter(x => x !== c))}><X className="h-3 w-3" /></button>
                      </span>
                    ))}
                    {collaborators.length < 3 && (
                      <input value={collabInput} onChange={e => setCollabInput(e.target.value)} placeholder="@username lalu Enter"
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCollaborator(); } }} onBlur={addCollaborator}
                        className="min-w-[140px] flex-1 border-none bg-transparent text-sm focus:outline-none" />
                    )}
                  </div>
                </div>
                <div>
                  <p className="mb-1 text-xs text-gray-500">Komentar pertama (opsional)</p>
                  <input className={FIELD} value={firstComment} onChange={e => setFirstComment(e.target.value)} placeholder="Mis. hashtag atau link info" />
                </div>
              </div>
            )}

            <div className="space-y-3 border-b border-gray-100 px-4 py-4">
              {isReel && <Toggle checked={shareToFeed} onChange={setShareToFeed} label="Tampilkan juga di feed" hint="Reel muncul di grid profil" />}
              <Toggle checked={commentsEnabled} onChange={setCommentsEnabled} label="Izinkan komentar" />
              <Toggle checked={isAiGenerated} onChange={setIsAiGenerated} label="Beri label konten AI" />
            </div>

            <div className="space-y-2 px-4 py-4">
              <p className="text-sm text-gray-600">Jadwalkan</p>
              <div className="grid grid-cols-2 gap-2">
                <input type="date" value={date} onChange={e => setDate(e.target.value)} className={FIELD} />
                <input type="time" value={time} onChange={e => setTime(e.target.value)} className={FIELD} />
              </div>
              {date && time && (
                <p className="text-xs text-gray-400">{new Date(`${date}T${time}`).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} • {time}</p>
              )}
              {(date || time) && <button type="button" onClick={() => { setDate(''); setTime(''); }} className="text-xs text-gray-400 underline">Hapus jadwal</button>}
            </div>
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
