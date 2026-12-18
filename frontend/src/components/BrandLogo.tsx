import { FaWhatsapp, FaInstagram, FaTiktok, FaFacebookMessenger, FaFacebook } from 'react-icons/fa6';
import { QrCode } from 'lucide-react';

/**
 * Logo platform asli (glyph resmi dari react-icons) di atas ubin berwarna brand,
 * seperti ikon aplikasinya. Dipakai di daftar kanal dan di modal "Tambah kanal".
 */

type Glyph = React.ComponentType<{ size?: number | string; color?: string }>;

interface Brand {
  name: string;
  glyph: Glyph;
  /** Latar ubin (warna atau gradient CSS). */
  bg: string;
  /** Lencana kecil di pojok kanan bawah, mis. penanda "QR" untuk WhatsApp Unofficial. */
  badge?: 'qr';
}

const INSTAGRAM_BG = 'radial-gradient(circle at 30% 107%, #fdf497 0%, #fdf497 5%, #fd5949 45%, #d6249f 60%, #285AEB 90%)';

export const BRANDS: Record<string, Brand> = {
  WHATSAPP: { name: 'WhatsApp Business', glyph: FaWhatsapp, bg: '#25D366' },
  WHATSAPP_UNOFFICIAL: { name: 'WhatsApp Unofficial', glyph: FaWhatsapp, bg: '#25D366', badge: 'qr' },
  INSTAGRAM: { name: 'Instagram', glyph: FaInstagram, bg: INSTAGRAM_BG },
  TIKTOK: { name: 'TikTok', glyph: FaTiktok, bg: '#000000' },
  FACEBOOK: { name: 'Facebook', glyph: FaFacebook, bg: '#1877F2' },
  MESSENGER: { name: 'Messenger', glyph: FaFacebookMessenger, bg: '#0A7CFF' },
};

export function brandName(type: string): string {
  return BRANDS[type]?.name ?? type.charAt(0) + type.slice(1).toLowerCase();
}

export default function BrandLogo({ type, size = 40, className = '' }: { type: string; size?: number | string; className?: string }) {
  const brand = BRANDS[type] ?? BRANDS.WHATSAPP;
  const px = Number(size) || 40;
  const Glyph = brand.glyph;
  return (
    <span
      className={`relative inline-flex flex-shrink-0 items-center justify-center ${className}`}
      style={{ width: px, height: px, borderRadius: Math.round(px * 0.28), background: brand.bg }}
      aria-label={brand.name}
      role="img"
    >
      <Glyph size={Math.round(px * 0.58)} color="#fff" />
      {brand.badge === 'qr' && (
        <span
          className="absolute flex items-center justify-center rounded-full bg-white shadow ring-1 ring-black/5"
          style={{ width: px * 0.5, height: px * 0.5, right: -px * 0.14, bottom: -px * 0.14 }}
        >
          <QrCode size={Math.max(8, Math.round(px * 0.32))} color="#128C4A" strokeWidth={2.5} />
        </span>
      )}
    </span>
  );
}
