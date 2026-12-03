import { ImageDraft, FollowUpForm, FollowUpStepForm, DelayUnit, RoutingForm } from './types';
import { AiFollowUpConfig, AiRoutingConfig } from '../../types';
import { MAX_KB_IMAGES, MAX_KB_IMAGE_BYTES, KB_IMAGE_MIME, PDFJS_CDN, KB_TEXT_TITLE, EMPTY_FORM, DELAY_UNIT_MINUTES } from './constants';
import toast from 'react-hot-toast';

/**
 * Jenis knowledge dikenali dari judul/isinya (format yang dibuat tiap tab):
 * - doc     : isi editor "Teks" (judul KB_TEXT_TITLE)
 * - file    : "[File] nama.pdf"     - product : "[Produk] nama"
 * - web     : isi diawali "Sumber: http..."  - qa : isi diawali "Pertanyaan:"
 * - legacy  : knowledge lama berjudul bebas (digabung ke editor Teks)
 */
export type KnowledgeKind = 'doc' | 'web' | 'file' | 'qa' | 'product' | 'legacy';
export function knowledgeKind(k: { title: string; content: string }): KnowledgeKind {
  if (k.title === KB_TEXT_TITLE) return 'doc';
  if (k.title.startsWith('[File] ')) return 'file';
  if (k.title.startsWith('[Produk] ')) return 'product';
  if (/^Sumber: https?:\/\//.test(k.content)) return 'web';
  if (k.content.startsWith('Pertanyaan:')) return 'qa';
  return 'legacy';
}

export function newInstructionId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `ins-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Ekstrak teks PDF di browser (pdf.js dimuat on-demand dari CDN). */
export async function pdfToText(file: File): Promise<string> {
  const pdfjs: any = await import(/* @vite-ignore */ `${PDFJS_CDN}pdf.min.mjs`);
  pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN}pdf.worker.min.mjs`;
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const { items } = await (await doc.getPage(i)).getTextContent();
    pages.push(items.map((it: any) => it.str).join(' '));
  }
  return pages.join('\n\n').trim();
}

/** Ambil isi teks halaman web (lewat reader r.jina.ai agar bebas CORS). */
export async function urlToText(url: string): Promise<string> {
  const res = await fetch(`https://r.jina.ai/${url}`);
  if (!res.ok) throw new Error('Gagal mengambil konten situs web');
  return (await res.text()).trim();
}

export function revokeImageDrafts(items: ImageDraft[]) {
  for (const item of items) URL.revokeObjectURL(item.preview);
}

/** Validasi file gambar di sisi client; server tetap memvalidasi ulang. */
export function createImageDrafts(files: FileList | null, current: ImageDraft[]): ImageDraft[] {
  if (!files?.length) return current;
  const next = [...current];

  for (const file of Array.from(files)) {
    if (!KB_IMAGE_MIME.includes(file.type.toLowerCase())) {
      toast.error(`${file.name}: format harus JPG, JPEG, PNG, atau WEBP`);
      continue;
    }
    if (file.size > MAX_KB_IMAGE_BYTES) {
      toast.error(`${file.name}: ukuran maksimal 5MB`);
      continue;
    }
    if (next.length >= MAX_KB_IMAGES) {
      toast.error(`Maksimal ${MAX_KB_IMAGES} gambar per knowledge`);
      break;
    }
    next.push({ file, preview: URL.createObjectURL(file) });
  }
  return next;
}



// --- Follow-up: konversi antara form (angka + satuan) dan payload (menit) ---

export function followUpStepMinutes(step: FollowUpStepForm): number {
  return Number(step.delayValue || 0) * DELAY_UNIT_MINUTES[step.delayUnit];
}

export function followUpFormFrom(config: AiFollowUpConfig | null | undefined): FollowUpForm {
  if (!config) return { ...EMPTY_FORM.followUp, steps: [] };
  return {
    enabled: Boolean(config.enabled),
    sendStartHour: config.sendStartHour ?? 8,
    sendEndHour: config.sendEndHour ?? 20,
    steps: (config.steps ?? []).map(s => {
      const unit: DelayUnit = s.delayMinutes % 1440 === 0 ? 'days' : s.delayMinutes % 60 === 0 ? 'hours' : 'minutes';
      return { id: s.id || newInstructionId(), delayValue: s.delayMinutes / DELAY_UNIT_MINUTES[unit], delayUnit: unit, mode: s.mode, message: s.message };
    }),
  };
}

export function followUpPayload(form: FollowUpForm): AiFollowUpConfig {
  return {
    enabled: form.enabled,
    sendStartHour: form.sendStartHour,
    sendEndHour: form.sendEndHour,
    steps: form.steps
      .map(s => ({ id: s.id, delayMinutes: followUpStepMinutes(s), mode: s.mode, message: s.message.trim() }))
      .filter(s => s.message),
  };
}

// --- Aksi AI & routing: konversi form <-> payload ---

export function splitKeywords(text: string): string[] {
  return [...new Set(text.split(',').map(k => k.trim().toLowerCase()).filter(Boolean))];
}

export function routingFormFrom(config: AiRoutingConfig | null | undefined): RoutingForm {
  const base = EMPTY_FORM.routing;
  if (!config) return { ...base, rules: [], escalation: { ...base.escalation }, limits: { ...base.limits } };
  const esc = config.escalation ?? base.escalation;
  return {
    rules: (config.rules ?? []).map(r => ({
      id: r.id || newInstructionId(),
      name: r.name ?? '',
      enabled: r.enabled !== false,
      keywordsText: (r.keywords ?? []).join(', '),
      assignUserId: r.assignUserId ?? '',
      labelId: r.labelId ?? '',
      stageId: r.stageId ?? '',
      replyMessage: r.replyMessage ?? '',
      stopAi: Boolean(r.stopAi),
    })),
    escalation: {
      enabled: Boolean(esc.enabled),
      keywordsText: Array.isArray(esc.keywords) ? esc.keywords.join(', ') : base.escalation.keywordsText,
      onAiUnsure: Boolean(esc.onAiUnsure),
      handoffMessage: esc.handoffMessage || base.escalation.handoffMessage,
      assignUserId: esc.assignUserId ?? '',
      labelId: esc.labelId ?? '',
    },
    limits: {
      blockedText: (config.limits?.blockedKeywords ?? []).join(', '),
      maxAiReplies: config.limits?.maxAiReplies ?? 0,
    },
  };
}

export function routingPayload(form: RoutingForm): AiRoutingConfig {
  return {
    rules: form.rules
      .map(r => ({
        id: r.id,
        name: r.name.trim(),
        enabled: r.enabled,
        keywords: splitKeywords(r.keywordsText),
        assignUserId: r.assignUserId || null,
        labelId: r.labelId || null,
        stageId: r.stageId || null,
        replyMessage: r.replyMessage.trim() || null,
        stopAi: r.stopAi,
      }))
      .filter(r => r.keywords.length),
    escalation: {
      enabled: form.escalation.enabled,
      keywords: splitKeywords(form.escalation.keywordsText),
      onAiUnsure: form.escalation.onAiUnsure,
      handoffMessage: form.escalation.handoffMessage.trim(),
      assignUserId: form.escalation.assignUserId || null,
      labelId: form.escalation.labelId || null,
    },
    limits: {
      blockedKeywords: splitKeywords(form.limits.blockedText),
      maxAiReplies: Math.max(0, Math.round(form.limits.maxAiReplies || 0)),
    },
  };
}
