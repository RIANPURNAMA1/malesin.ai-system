import { useEffect, useRef, useState } from 'react';
import { Bot, ChevronDown, Loader2 } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { conversationService } from '../../services/conversation.service';

/** Pilihan lama jeda AI per percakapan. null = sampai diaktifkan lagi manual. */
const OPTIONS: { minutes: number | null; label: string }[] = [
  { minutes: 5, label: '5 menit' },
  { minutes: 15, label: '15 menit' },
  { minutes: 30, label: '30 menit' },
  { minutes: 60, label: '1 jam' },
  { minutes: 180, label: '3 jam' },
  { minutes: 24 * 60, label: '24 jam' },
  { minutes: null, label: 'Sampai saya aktifkan' },
];

function remaining(ms: number) {
  const totalMin = Math.max(1, Math.ceil(ms / 60_000));
  if (totalMin < 60) return `${totalMin} mnt`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m ? `${h} j ${m} mnt` : `${h} jam`;
}

/**
 * Status AI di percakapan: jeda dengan durasi pilihan (AI aktif lagi otomatis
 * setelah waktunya habis) atau jeda sampai diaktifkan manual.
 */
export default function AiPauseControl({ conversationId, pausedUntil }: { conversationId: string; pausedUntil?: string | null }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const ref = useRef<HTMLDivElement>(null);

  const until = pausedUntil ?? null;
  const untilMs = until && until !== 'manual' ? new Date(until).getTime() : null;
  const paused = until === 'manual' || (untilMs !== null && untilMs > now);

  // Hitung mundur; saat waktunya habis tampilan otomatis kembali "AI aktif".
  useEffect(() => {
    if (untilMs === null) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [untilMs]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const mutation = useMutation({
    mutationFn: (v: { paused: boolean; minutes?: number | null }) => conversationService.setAiPaused(conversationId, v.paused, v.minutes),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ['conversation', conversationId] });
      setOpen(false);
      setCustom('');
      toast.success(!v.paused ? 'AI aktif kembali'
        : v.minutes ? `AI dijeda ${remaining(v.minutes * 60_000)}, lalu aktif lagi otomatis` : 'AI dijeda sampai diaktifkan lagi');
    },
    onError: () => toast.error('Gagal mengubah status AI'),
  });

  const label = !paused ? 'AI aktif'
    : until === 'manual' ? 'AI dijeda' : `AI aktif lagi ${remaining((untilMs ?? now) - now)}`;
  const title = !paused ? 'AI membalas otomatis. Klik untuk menjeda.'
    : until === 'manual' ? 'AI dijeda sampai diaktifkan lagi.'
    : `AI dijeda, aktif lagi otomatis sekitar ${new Date(untilMs!).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}.`;

  const customMinutes = Number(custom);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        disabled={mutation.isPending}
        title={title}
        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
          paused ? 'bg-amber-50 text-amber-700 hover:bg-amber-100' : 'bg-primary/10 text-primary hover:bg-primary/15'
        }`}
      >
        {mutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bot className="w-3.5 h-3.5" />}
        {label}
        <ChevronDown className="w-3 h-3" />
      </button>

      {open && (
        <div className="absolute right-0 z-30 mt-1 w-56 rounded-xl border border-gray-200 bg-white p-1 text-sm shadow-lg">
          {paused && (
            <button type="button" onClick={() => mutation.mutate({ paused: false })}
              className="w-full rounded-lg px-3 py-2 text-left font-medium text-primary hover:bg-primary/5">
              Aktifkan AI sekarang
            </button>
          )}
          <p className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-gray-400">
            {paused ? 'Ubah lama jeda' : 'Jeda AI selama'}
          </p>
          {OPTIONS.map(o => (
            <button key={o.label} type="button" onClick={() => mutation.mutate({ paused: true, minutes: o.minutes })}
              className="w-full rounded-lg px-3 py-1.5 text-left text-gray-700 hover:bg-gray-50">
              {o.label}
            </button>
          ))}
          <form
            className="flex items-center gap-1 border-t border-gray-100 px-2 pb-1 pt-2"
            onSubmit={e => { e.preventDefault(); if (customMinutes > 0) mutation.mutate({ paused: true, minutes: customMinutes }); }}
          >
            <input type="number" min={1} value={custom} onChange={e => setCustom(e.target.value)} placeholder="Menit lain"
              className="w-full rounded-md border border-gray-200 px-2 py-1 text-xs focus:border-primary focus:outline-none" />
            <button type="submit" disabled={!(customMinutes > 0)}
              className="rounded-md bg-primary px-2 py-1 text-xs font-medium text-white disabled:opacity-40">
              Jeda
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
