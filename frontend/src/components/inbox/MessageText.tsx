import { ExternalLink, Link2, MapPin } from 'lucide-react';
import { WA_RE } from '../../utils/waText';

const URL_RE = /https?:\/\/[^\s<>"]+/gi;

/** Nama tautan yang mudah dibaca, pengganti URL panjang. */
function describeLink(raw: string): { title: string; subtitle: string; isMap: boolean } {
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, '');
    const isMap = /^maps\.google\./.test(host) || host === 'maps.app.goo.gl'
      || (/^google\./.test(host) && url.pathname.startsWith('/maps'))
      || (host === 'goo.gl' && url.pathname.startsWith('/maps'));
    if (isMap) return { title: 'Lokasi di Google Maps', subtitle: host, isMap };
    const path = url.pathname === '/' ? '' : url.pathname;
    return { title: host, subtitle: path || 'Buka tautan', isMap };
  } catch {
    return { title: raw, subtitle: 'Buka tautan', isMap: false };
  }
}

function LinkCard({ url, isOut }: { url: string; isOut: boolean }) {
  const { title, subtitle, isMap } = describeLink(url);
  const Icon = isMap ? MapPin : Link2;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" title={url}
      className={`-mx-1.5 my-0.5 flex w-64 max-w-[calc(100%+0.75rem)] items-center gap-2.5 rounded-xl p-2.5 transition-colors ${
        isOut ? 'bg-white/10 hover:bg-white/20' : 'bg-gray-50 hover:bg-gray-100'
      }`}>
      <span className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg ${isOut ? 'bg-white/15' : 'bg-primary/10 text-primary'}`}>
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{title}</span>
        <span className={`block truncate text-xs ${isOut ? 'text-white/70' : 'text-gray-500'}`}>{subtitle}</span>
      </span>
      <ExternalLink className={`h-3.5 w-3.5 flex-shrink-0 ${isOut ? 'text-white/70' : 'text-gray-400'}`} />
    </a>
  );
}

/** Teks biasa dengan format WhatsApp (*tebal*, _miring_, ~coret~, ```kode```). */
function Formatted({ text, isOut }: { text: string; isOut: boolean }) {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(WA_RE)) {
    const at = m.index!;
    if (at > last) nodes.push(text.slice(last, at));
    if (m[1] !== undefined) nodes.push(<code key={at} className={`rounded px-1 font-mono text-[13px] ${isOut ? 'bg-white/15' : 'bg-gray-100'}`}>{m[1]}</code>);
    else if (m[2] !== undefined) nodes.push(<strong key={at} className="font-bold">{m[2]}</strong>);
    else if (m[3] !== undefined) nodes.push(<em key={at}>{m[3]}</em>);
    else nodes.push(<s key={at}>{m[4]}</s>);
    last = at + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return <>{nodes}</>;
}

/**
 * Isi pesan: format WhatsApp dan tautan yang bisa diklik. Pesan yang hanya
 * berisi satu tautan tampil sebagai kartu; tautan di tengah teks dipersingkat.
 */
export default function MessageText({ text, isOut }: { text: string; isOut: boolean }) {
  const trimmed = text.trim();
  if (/^https?:\/\/[^\s<>"]+$/i.test(trimmed)) return <LinkCard url={trimmed} isOut={isOut} />;

  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const at = m.index!;
    const url = m[0].replace(/[.,;:!?)\]}'*_~]+$/, ''); // tanda baca penutup bukan bagian tautan
    if (at > last) parts.push(<Formatted key={`t${at}`} text={text.slice(last, at)} isOut={isOut} />);
    const { title, subtitle, isMap } = describeLink(url);
    const short = url.replace(/^https?:\/\/(www\.)?/, '');
    parts.push(
      <a key={at} href={url} target="_blank" rel="noopener noreferrer" title={url}
        className={`font-medium underline underline-offset-2 ${isOut ? 'text-white' : 'text-primary'}`}>
        {short.length <= 45 ? short : isMap ? title : `${`${title}${subtitle}`.slice(0, 42)}…`}
      </a>,
    );
    last = at + url.length;
  }
  if (last < text.length) parts.push(<Formatted key="end" text={text.slice(last)} isOut={isOut} />);

  return <p className="whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere] [tab-size:2]">{parts}</p>;
}
