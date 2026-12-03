import { randomUUID } from 'crypto';

/**
 * Aksi AI & routing per agent: aturan routing berbasis kata kunci, eskalasi ke
 * manusia, dan batas wewenang AI. Disimpan di `ai_agents.routingConfig` (JSON).
 */

export interface RoutingRule {
  id: string;
  name: string;
  enabled: boolean;
  /** Cocok bila pesan pelanggan mengandung salah satu kata/frasa ini. */
  keywords: string[];
  assignUserId: string | null;
  labelId: string | null;
  stageId: string | null;
  /** Bila diisi, pesan ini dikirim MENGGANTIKAN balasan AI untuk pesan tersebut. */
  replyMessage: string | null;
  /** Hentikan AI di percakapan ini (diserahkan ke admin). */
  stopAi: boolean;
}

export interface EscalationConfig {
  enabled: boolean;
  /** Pelanggan meminta bicara dengan admin/manusia. */
  keywords: string[];
  /** AI boleh menyerahkan ke admin bila tidak yakin / info tidak ada di Knowledge Base. */
  onAiUnsure: boolean;
  handoffMessage: string;
  assignUserId: string | null;
  labelId: string | null;
}

export interface AiLimits {
  /** Topik yang tidak boleh dijawab AI → langsung diserahkan ke admin. */
  blockedKeywords: string[];
  /** Maksimal pesan AI per percakapan, 0 = tanpa batas. */
  maxAiReplies: number;
}

export interface RoutingConfig {
  rules: RoutingRule[];
  escalation: EscalationConfig;
  limits: AiLimits;
}

export const MAX_ROUTING_RULES = 20;
const MAX_KEYWORDS = 30;
const MAX_TEXT = 1000;

export const DEFAULT_HANDOFF_MESSAGE =
  'Baik kak 🙏 Saya sambungkan ke admin kami ya, mohon ditunggu sebentar. Terima kasih 🙏';

export const DEFAULT_ESCALATION_KEYWORDS = [
  'admin', 'cs', 'customer service', 'operator', 'manusia', 'orang asli', 'bicara dengan orang', 'komplain',
];

export const DEFAULT_ROUTING_CONFIG: RoutingConfig = {
  rules: [],
  escalation: {
    enabled: false,
    keywords: DEFAULT_ESCALATION_KEYWORDS,
    onAiUnsure: false,
    handoffMessage: DEFAULT_HANDOFF_MESSAGE,
    assignUserId: null,
    labelId: null,
  },
  limits: { blockedKeywords: [], maxAiReplies: 0 },
};

function text(value: unknown, max = MAX_TEXT): string {
  return String(value ?? '').trim().slice(0, max);
}

function id(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function keywords(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const seen = new Set<string>();
  for (const item of list) {
    const k = text(item, 80).toLowerCase();
    if (k) seen.add(k);
  }
  return [...seen].slice(0, MAX_KEYWORDS);
}

/** Validasi & normalisasi konfigurasi dari form/DB. */
export function normalizeRoutingConfig(raw: unknown): RoutingConfig {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const esc = (value.escalation && typeof value.escalation === 'object' ? value.escalation : {}) as Record<string, unknown>;
  const lim = (value.limits && typeof value.limits === 'object' ? value.limits : {}) as Record<string, unknown>;

  const rules: RoutingRule[] = [];
  for (const r of Array.isArray(value.rules) ? value.rules : []) {
    if (!r || typeof r !== 'object') continue;
    const kws = keywords(r.keywords);
    if (!kws.length) continue;
    rules.push({
      id: id(r.id) ?? randomUUID(),
      name: text(r.name, 80) || kws[0],
      enabled: r.enabled !== false,
      keywords: kws,
      assignUserId: id(r.assignUserId),
      labelId: id(r.labelId),
      stageId: id(r.stageId),
      replyMessage: text(r.replyMessage) || null,
      stopAi: r.stopAi === true,
    });
  }

  const maxAiReplies = Math.round(Number(lim.maxAiReplies));
  return {
    rules: rules.slice(0, MAX_ROUTING_RULES),
    escalation: {
      enabled: esc.enabled === true,
      keywords: esc.keywords === undefined ? DEFAULT_ESCALATION_KEYWORDS : keywords(esc.keywords),
      onAiUnsure: esc.onAiUnsure === true,
      handoffMessage: text(esc.handoffMessage) || DEFAULT_HANDOFF_MESSAGE,
      assignUserId: id(esc.assignUserId),
      labelId: id(esc.labelId),
    },
    limits: {
      blockedKeywords: keywords(lim.blockedKeywords),
      maxAiReplies: Number.isFinite(maxAiReplies) ? Math.min(500, Math.max(0, maxAiReplies)) : 0,
    },
  };
}

function normalize(value: string): string {
  return ` ${value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

/**
 * Kata kunci pertama yang muncul di teks sebagai kata/frasa utuh
 * ("cs" cocok dengan "mau ke cs", tapi tidak dengan "discs").
 */
export function matchKeyword(message: string, list: string[]): string | null {
  const haystack = normalize(message);
  for (const keyword of list) {
    const needle = normalize(keyword);
    if (needle.trim() && haystack.includes(needle)) return keyword;
  }
  return null;
}

export type RoutingDecision =
  | { kind: 'escalate'; reason: 'blocked-topic' | 'customer-request'; keyword: string }
  | { kind: 'rules'; rules: RoutingRule[] }
  | { kind: 'none' };

/** Keputusan routing untuk satu pesan pelanggan (tanpa efek samping). */
export function decideRouting(config: RoutingConfig, message: string): RoutingDecision {
  const blocked = matchKeyword(message, config.limits.blockedKeywords);
  if (blocked) return { kind: 'escalate', reason: 'blocked-topic', keyword: blocked };
  if (config.escalation.enabled) {
    const asked = matchKeyword(message, config.escalation.keywords);
    if (asked) return { kind: 'escalate', reason: 'customer-request', keyword: asked };
  }
  const rules = config.rules.filter(r => r.enabled && matchKeyword(message, r.keywords));
  return rules.length ? { kind: 'rules', rules } : { kind: 'none' };
}

/** Penanda yang ditulis AI bila ingin menyerahkan percakapan ke admin. */
export const ESCALATION_TOKEN = '[[ESKALASI]]';
export const ESCALATION_TOKEN_RE = /\[\[\s*ESKALASI\s*\]\]/i;

export const ESCALATION_INSTRUCTION =
  `Eskalasi ke admin: jika pelanggan menanyakan hal yang informasinya TIDAK ada di Knowledge Base maupun instruksi di atas, ` +
  `meminta sesuatu di luar wewenangmu, atau marah/komplain serius, balas HANYA dengan teks ${ESCALATION_TOKEN} tanpa kata lain. ` +
  `Sistem akan menyerahkan percakapan ke admin. Aturan ini menggantikan "sampaikan bahwa informasi perlu dikonfirmasi admin". ` +
  `Jangan gunakan ${ESCALATION_TOKEN} bila jawabannya ada di Knowledge Base.`;
