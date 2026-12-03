import { Plug, Network } from 'lucide-react';
import { Tab } from './types';
import { ScaffoldSection } from './ui';

/** Tab yang belum punya konfigurasi fungsional. */
export default function PlaceholderTabs({ tab }: { tab: Tab }) {
  return (
    <>
    {/* Integrasi */}
    {tab === 'integration' && (
      <ScaffoldSection
        icon={Plug}
        title="Integrasi"
        description="Hubungkan agent dengan channel WhatsApp, CRM, dan tools lain agar konteks pelanggan selalu lengkap."
        items={[
          'Pilih channel aktif dan atur agent mana yang melayani tiap channel.',
          'Sinkronisasi kontak dan riwayat percakapan ke CRM.',
          'Akses tools eksternal seperti cek ongkir, stok, atau pembayaran.',
        ]}
      />
    )}

    {/* Orkestrasi */}
    {tab === 'orchestration' && (
      <ScaffoldSection
        icon={Network}
        title="Orkestrasi"
        description="Atur bagaimana beberapa agent atau tim berkoordinasi menangani satu percakapan."
        items={[
          'Pembagian tugas antar agent berdasarkan topik atau pipeline.',
          'Serah terima percakapan ke agent lain tanpa kehilangan konteks.',
          'Prioritas dan antrean saat volume pesan meningkat.',
        ]}
      />
    )}

    </>
  );
}

