/**
 * Template WhatsApp resmi (disetujui Meta) untuk broadcast. Dengan template, pesan boleh
 * dikirim di luar jendela 24 jam. Parsing komponen (format Meta) → slot variabel yang
 * urutannya sama dengan `templateParams` Zernio: header, body, lalu tombol URL dinamis.
 */
export interface TemplateComponent {
  type?: string;
  format?: string;
  text?: string;
  buttons?: Array<{ type?: string; text?: string; url?: string }>;
}

export interface RawTemplate {
  name: string;
  language: string;
  status?: string;
  category?: string;
  components?: TemplateComponent[];
}

export interface BroadcastTemplate {
  name: string;
  language: string;
  category: string;
  header: string;
  body: string;
  footer: string;
  /** Label tiap variabel, berurutan sesuai `params`. */
  slots: string[];
}

/** Yang disimpan di Broadcast.template. */
export interface TemplateSelection {
  name: string;
  language: string;
  /** Nilai tiap slot; boleh memuat {{nama}} / {{nama_depan}} / {{telepon}}. */
  params: string[];
}

const VAR_RE = /\{\{\s*(\w+)\s*\}\}/g;
const variables = (text = '') => [...new Set([...text.matchAll(VAR_RE)].map(m => m[1]))];

/** null = template butuh isian yang belum didukung (lokasi, carousel, OTP/kode/Flow). */
export function parseTemplate(raw: RawTemplate): BroadcastTemplate | null {
  if ((raw.category ?? '').toUpperCase() === 'AUTHENTICATION') return null;
  const parts = raw.components ?? [];
  const find = (type: string) => parts.find(c => c.type?.toUpperCase() === type);
  if (find('CAROUSEL')) return null;
  const header = find('HEADER');
  if (header?.format?.toUpperCase() === 'LOCATION') return null;
  const body = find('BODY')?.text;
  if (!body) return null;

  const buttons = find('BUTTONS')?.buttons ?? [];
  if (buttons.some(b => ['COPY_CODE', 'OTP', 'FLOW', 'CATALOG', 'MPM'].includes(b.type?.toUpperCase() ?? ''))) return null;

  const headerText = header?.text ?? '';
  const slots = [
    ...variables(headerText).map(v => `Header {{${v}}}`),
    ...variables(body).map(v => `Isi {{${v}}}`),
    ...buttons.filter(b => b.type?.toUpperCase() === 'URL' && variables(b.url).length).map(b => `Akhiran link tombol "${b.text ?? 'URL'}"`),
  ];
  return {
    name: raw.name,
    language: raw.language,
    category: raw.category ?? '',
    header: headerText,
    body,
    footer: find('FOOTER')?.text ?? '',
    slots,
  };
}

/** Teks pesan untuk riwayat chat: header + isi + footer dengan variabel terisi. */
export function renderTemplate(t: BroadcastTemplate, params: string[]): string {
  let i = 0;
  const fill = (text: string) => {
    const values = new Map(variables(text).map(v => [v, params[i++] ?? '']));
    return text.replace(VAR_RE, (_m, v: string) => values.get(v) ?? '');
  };
  return [fill(t.header), fill(t.body), t.footer].filter(Boolean).join('\n\n');
}
