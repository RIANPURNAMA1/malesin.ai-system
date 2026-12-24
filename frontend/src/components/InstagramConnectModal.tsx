import { useMutation } from '@tanstack/react-query';
import { XCircle, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { channelService } from '../services/index';

interface Props {
  onClose: () => void;
}

/** Hubungkan Instagram Business/Creator lewat Zernio (DM masuk ke Inbox + Komentar ke DM). */
export default function InstagramConnectModal({ onClose }: Props) {
  const connect = useMutation({
    mutationFn: () => channelService.zernioConnect('api', 'instagram'),
    onSuccess: ({ authUrl }) => { window.location.href = authUrl; },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Gagal membuka halaman koneksi Instagram'),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div className="glass-modal w-full max-w-md relative animate-slide-up bg-white" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100">
          <h3 className="text-lg font-semibold text-gray-900">Hubungkan Instagram</h3>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600 transition-colors">
            <XCircle className="w-5 h-5" />
          </button>
        </div>
        <div className="px-6 py-5 space-y-4">
          <button
            type="button"
            onClick={() => connect.mutate()}
            disabled={connect.isPending}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] text-white font-medium py-3 text-sm disabled:opacity-60"
          >
            {connect.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
            Hubungkan Instagram (1 klik)
          </button>
          <ul className="text-xs text-gray-500 space-y-1.5 list-disc pl-4">
            <li>Akun harus <b>Instagram Business</b> atau <b>Creator</b> (bukan akun pribadi).</li>
            <li>DM Instagram masuk ke Inbox Malesin dan bisa dibalas AI Agent.</li>
            <li>Setelah terhubung, atur <b>Balasan Komentar</b> dari kartu kanal: komentar berisi kata kunci (mis. "mau") otomatis dibalas lewat DM.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
