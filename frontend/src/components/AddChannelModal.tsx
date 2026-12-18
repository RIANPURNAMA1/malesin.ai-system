import { useEffect } from 'react';
import { ChevronRight, X } from 'lucide-react';
import BrandLogo from './BrandLogo';

interface Props {
  onClose: () => void;
  /** Dipanggil dengan id platform; pemanggil membuka alur koneksi platform itu. */
  onSelect: (id: 'WHATSAPP' | 'INSTAGRAM' | 'TIKTOK' | 'WHATSAPP_UNOFFICIAL') => void;
}

const PLATFORMS: {
  id: 'WHATSAPP' | 'INSTAGRAM' | 'TIKTOK' | 'WHATSAPP_UNOFFICIAL';
  name: string;
  desc: string;
  badge?: { text: string; tone: 'green' | 'amber' };
}[] = [
  { id: 'WHATSAPP', name: 'WhatsApp Business', desc: 'Jalur resmi Meta. Nomor tetap di HP atau nomor khusus.', badge: { text: 'Disarankan', tone: 'green' } },
  { id: 'INSTAGRAM', name: 'Instagram', desc: 'DM, komentar ke DM otomatis, dan jadwal posting.' },
  { id: 'TIKTOK', name: 'TikTok', desc: 'Hubungkan akun untuk posting video dan dashboard.' },
  { id: 'WHATSAPP_UNOFFICIAL', name: 'WhatsApp Unofficial', desc: 'Scan QR seperti WhatsApp Web, di luar API resmi.', badge: { text: 'Tidak resmi', tone: 'amber' } },
];

/** Pilih platform yang mau dihubungkan; satu klik langsung membuka alur koneksinya. */
export default function AddChannelModal({ onClose, onSelect }: Props) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[1px]" />
      <div className="relative w-full max-w-xl animate-slide-up overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between px-6 pb-4 pt-6">
          <div>
            <h3 className="text-xl font-bold text-gray-900">Tambah kanal</h3>
            <p className="mt-1 text-sm text-gray-500">Pilih platform yang mau dihubungkan ke inbox.</p>
          </div>
          <button onClick={onClose} className="-mr-1 rounded-full p-1.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700" aria-label="Tutup">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 px-6 pb-6 sm:grid-cols-2">
          {PLATFORMS.map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => { onClose(); onSelect(p.id); }}
              className="group relative flex flex-col items-start gap-3 rounded-2xl border border-gray-200 bg-white p-4 text-left transition hover:-translate-y-0.5 hover:border-gray-300 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <div className="flex w-full items-start justify-between">
                <BrandLogo type={p.id} size={48} />
                {p.badge && (
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${p.badge.tone === 'green' ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-700'}`}>
                    {p.badge.text}
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900">{p.name}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-gray-500">{p.desc}</p>
              </div>
              <ChevronRight className="absolute bottom-4 right-4 h-4 w-4 text-gray-300 transition group-hover:translate-x-0.5 group-hover:text-gray-500" />
            </button>
          ))}
        </div>

        <p className="border-t border-gray-100 bg-gray-50 px-6 py-3 text-[11px] leading-relaxed text-gray-400">
          WhatsApp Unofficial berjalan di luar API resmi Meta sehingga nomor berisiko dibatasi WhatsApp. Untuk penggunaan jangka panjang, pakai WhatsApp Business.
        </p>
      </div>
    </div>
  );
}
