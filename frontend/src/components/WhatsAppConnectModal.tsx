import { useMutation } from '@tanstack/react-query';
import { Loader2, QrCode, Check, X, Zap } from 'lucide-react';
import toast from 'react-hot-toast';
import { channelService } from '../services/index';

interface Props {
  onClose: () => void;
}

type Mode = 'api' | 'business_app';

interface Option {
  mode: Mode;
  icon: typeof QrCode;
  title: string;
  badge?: string;
  desc: string;
  points: { ok: boolean; text: string }[];
  action: string;
}

const OPTIONS: Option[] = [
  {
    mode: 'business_app',
    icon: QrCode,
    title: 'Nomor yang dipakai di HP',
    badge: 'Disarankan',
    desc: 'Nomor tetap aktif di aplikasi WhatsApp Business. Kamu masih bisa membalas dari HP.',
    points: [
      { ok: true, text: 'Chat di HP dan di Malesin tersinkron' },
      { ok: true, text: 'Scan QR dari HP (Perangkat tertaut)' },
      { ok: false, text: 'Grup dan panggilan tidak tersedia di Malesin' },
    ],
    action: 'Hubungkan dengan scan QR',
  },
  {
    mode: 'api',
    icon: Zap,
    title: 'Nomor baru khusus Malesin',
    desc: 'Untuk nomor yang belum atau tidak lagi dipakai di aplikasi WhatsApp.',
    points: [
      { ok: true, text: 'Login Facebook, pilih akun WhatsApp Business dan nomor' },
      { ok: true, text: 'Tanpa batasan grup atau panggilan' },
      { ok: false, text: 'Nomor tidak bisa dipakai di aplikasi HP' },
    ],
    action: 'Hubungkan dengan Facebook',
  },
];

/** Hubungkan WhatsApp Business resmi (lewat Zernio): pilih cara sesuai kondisi nomor. */
export default function WhatsAppConnectModal({ onClose }: Props) {
  const connect = useMutation({
    mutationFn: (mode: Mode) => channelService.zernioConnect(mode),
    onSuccess: ({ authUrl }) => { window.location.href = authUrl; },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Gagal membuka halaman koneksi WhatsApp'),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative max-h-[92vh] w-full max-w-xl animate-slide-up overflow-y-auto rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between border-b border-gray-100 px-6 py-5">
          <div>
            <h3 className="text-lg font-semibold text-gray-900">Hubungkan WhatsApp Business</h3>
            <p className="mt-0.5 text-sm text-gray-500">Pilih sesuai kondisi nomor yang mau dihubungkan.</p>
          </div>
          <button onClick={onClose} className="p-1 text-gray-400 transition-colors hover:text-gray-600" aria-label="Tutup">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 px-6 py-5">
          {OPTIONS.map(o => {
            const busy = connect.isPending && connect.variables === o.mode;
            const Icon = o.icon;
            return (
              <div key={o.mode} className={`rounded-2xl border p-4 ${o.badge ? 'border-[#25D366]/50 bg-[#25D366]/[0.04]' : 'border-gray-200'}`}>
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-[#25D366]/15 text-[#128C4A]"><Icon className="h-5 w-5" /></div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-semibold text-gray-900">{o.title}</h4>
                      {o.badge && <span className="rounded-full bg-[#25D366] px-2 py-0.5 text-[10px] font-semibold text-white">{o.badge}</span>}
                    </div>
                    <p className="mt-0.5 text-xs text-gray-500">{o.desc}</p>
                  </div>
                </div>
                <ul className="mt-3 space-y-1.5 pl-1">
                  {o.points.map(p => (
                    <li key={p.text} className="flex items-start gap-2 text-xs text-gray-600">
                      {p.ok ? <Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-[#25D366]" /> : <X className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-gray-300" />}
                      <span>{p.text}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => connect.mutate(o.mode)}
                  disabled={connect.isPending}
                  className={`mt-4 flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-medium transition-colors disabled:opacity-60 ${
                    o.badge ? 'bg-[#25D366] text-white hover:bg-[#1ebe5b]' : 'border border-[#25D366] text-[#128C4A] hover:bg-[#25D366]/5'
                  }`}
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  {o.action}
                </button>
              </div>
            );
          })}

          <div className="rounded-xl bg-gray-50 px-4 py-3 text-xs leading-relaxed text-gray-500">
            <p>Kamu perlu akun Facebook yang mengelola bisnis di Meta. Untuk broadcast dan pesan template, tambahkan metode pembayaran di Meta Business Suite.</p>
            <p className="mt-1.5">Nomor ini masih dipakai di <b>WhatsApp Unofficial</b>? Logout dulu kanal lama, hubungkan di sini, lalu klik <b>Pindahkan data</b> di kartu kanal lama supaya chat dan analytics tidak hilang.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
