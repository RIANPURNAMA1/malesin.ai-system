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
  /** APPROVED, PENDING, atau REJECTED. */
  status: string;
  header: string;
  /** TEXT, IMAGE, atau kosong. IMAGE wajib disertai gambar saat dikirim. */
  headerFormat: string;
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
  const headerFormat = header?.format?.toUpperCase() ?? '';
  if (['LOCATION', 'VIDEO', 'DOCUMENT', 'GIF'].includes(headerFormat)) return null;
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
    status: (raw.status ?? '').toUpperCase(),
    header: headerText,
    headerFormat,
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

export interface NewTemplate {
  name: string;
  category: 'MARKETING' | 'UTILITY';
  language: string;
  body: string;
  footer?: string;
  /** URL publik gambar header (JPG/PNG), dipakai sebagai contoh peninjauan Meta. */
  headerImageUrl?: string;
  /** Contoh isi tiap {{n}} (wajib untuk peninjauan Meta). */
  examples?: string[];
}

/** Validasi aturan Meta lalu susun komponen. `error` terisi = jangan dikirim. */
export function buildTemplate(dto: NewTemplate): { error: string } | { error?: undefined; payload: Record<string, unknown> } {
  const name = String(dto.name ?? '').trim();
  const body = String(dto.body ?? '').trim();
  const footer = String(dto.footer ?? '').trim();
  if (!/^[a-z][a-z0-9_]{0,511}$/.test(name)) return { error: 'Nama template: huruf kecil, angka, dan garis bawah; diawali huruf' };
  if (!['MARKETING', 'UTILITY'].includes(dto.category)) return { error: 'Kategori tidak valid' };
  if (!body || body.length > 1024) return { error: 'Isi template wajib diisi, maksimal 1024 karakter' };
  if (footer.length > 60 || /\{\{/.test(footer)) return { error: 'Footer maksimal 60 karakter dan tanpa variabel' };

  const vars = variables(body);
  if (vars.some((v, i) => v !== String(i + 1))) return { error: 'Variabel harus berurutan: {{1}}, {{2}}, dan seterusnya' };
  if (/^\{\{[^}]*\}\}|\{\{[^}]*\}\}$/.test(body)) return { error: 'Variabel tidak boleh di awal atau akhir teks' };
  const examples = vars.map((_, i) => String(dto.examples?.[i] ?? '').trim());
  if (examples.some(e => !e)) return { error: 'Isi contoh untuk setiap variabel' };

  const image = String(dto.headerImageUrl ?? '').trim();
  if (image && !/^https:\/\//i.test(image)) return { error: 'Gambar header harus beralamat https publik' };

  return {
    payload: {
      name,
      category: dto.category,
      language: dto.language || 'id',
      components: [
        ...(image ? [{ type: 'header', format: 'image', example: { header_handle: [image] } }] : []),
        { type: 'body', text: body, ...(examples.length ? { example: { body_text: [examples] } } : {}) },
        ...(footer ? [{ type: 'footer', text: footer }] : []),
      ],
    },
  };
}
