import { MessageSquare, Brain, GitBranch } from 'lucide-react';
import { KbSource, FormState } from './types';

/** Batas mengikuti validasi backend. */
/**
 * Model pilihan cepat per provider (harga USD per 1 juta token input / output,
 * harga publik standar — sama dengan tabel estimasi biaya di backend).
 */
export interface ModelPreset { id: string; label: string; tag: 'Hemat' | 'Seimbang' | 'Pintar'; price: string }
export const MODEL_PRESETS: Record<string, ModelPreset[]> = {
  OPENAI: [
    { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', tag: 'Seimbang', price: '$0,40 / $1,60' },
    { id: 'gpt-4.1-nano', label: 'GPT-4.1 nano', tag: 'Hemat', price: '$0,10 / $0,40' },
    { id: 'gpt-4.1', label: 'GPT-4.1', tag: 'Pintar', price: '$2 / $8' },
    { id: 'gpt-5-mini', label: 'GPT-5 mini', tag: 'Seimbang', price: '$0,25 / $2' },
    { id: 'gpt-5-nano', label: 'GPT-5 nano', tag: 'Hemat', price: '$0,05 / $0,40' },
    { id: 'gpt-5', label: 'GPT-5', tag: 'Pintar', price: '$1,25 / $10' },
    { id: 'gpt-4o-mini', label: 'GPT-4o mini', tag: 'Hemat', price: '$0,15 / $0,60' },
    { id: 'gpt-4o', label: 'GPT-4o', tag: 'Pintar', price: '$2,50 / $10' },
  ],
  ANTHROPIC: [
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', tag: 'Hemat', price: '$0,10 / $0,50' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', tag: 'Seimbang', price: '$2 / $10' },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', tag: 'Pintar', price: '$4 / $20' },
  ],
  GOOGLE: [
    { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', tag: 'Hemat', price: '$0,10 / $0,40' },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', tag: 'Seimbang', price: '$0,30 / $2,50' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', tag: 'Pintar', price: '$1,25 / $10' },
  ],
  GROQ: [
    { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B', tag: 'Hemat', price: '$0,075 / $0,30' },
    { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B', tag: 'Seimbang', price: '$0,15 / $0,75' },
    { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B', tag: 'Hemat', price: '$0,05 / $0,08' },
    { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B', tag: 'Pintar', price: '$0,59 / $0,79' },
  ],
};

export const MAX_KB_IMAGES = 5;

export const MAX_KB_IMAGE_BYTES = 5 * 1024 * 1024;

export const KB_IMAGE_MIME = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

/** Batas karakter instruksi tambahan (validasi backend juga memotong di 100). */
export const MAX_INSTRUCTION_CHARS = 100;

/** Judul knowledge yang menampung isi editor "Teks" (satu dokumen per agent). */
export const KB_TEXT_TITLE = 'Pengetahuan Teks';

export const KB_SOURCES: { id: KbSource; label: string }[] = [
  { id: 'text', label: 'Teks' },
  { id: 'web', label: 'Situs web' },
  { id: 'file', label: 'File' },
  { id: 'qa', label: 'Q&A' },
  { id: 'product', label: 'Produk' },
];

export const EMPTY_KB_FIELDS = { url: '', answer: '', price: '' };

export const PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/';

export const BEHAVIOR_SECTIONS = [
  { key: 'welcome', icon: MessageSquare, title: 'Pesan sambutan', hint: 'Sapaan satu kali pada interaksi pertama' },
  { key: 'core', icon: Brain, title: 'Komunikasi inti AI', hint: 'Menentukan perilaku AI melalui gaya, alur, dan aturan' },
  { key: 'extra', icon: GitBranch, title: 'Instruksi tambahan', hint: 'Panduan AI tambahan untuk semua situasi pelanggan' },
];

export const TEXTAREA_CLS =
  'w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:border-primary/40 focus:outline-none focus:ring-1 focus:ring-primary/20 resize-y';

export const EMPTY_FORM: FormState = {
  name: '',
  description: '',
  provider: 'OPENAI',
  apiKey: '',
  model: '',
  temperature: 0.7,
  maxTokens: 1024,
  systemPrompt: '',
  welcomeMessage: '',
  communicationStyle: '',
  conversationFlow: '',
  communicationRules: '',
  additionalInstructions: [],
  followUp: { enabled: false, sendStartHour: 8, sendEndHour: 20, steps: [] },
  routing: {
    rules: [],
    escalation: {
      enabled: false,
      keywordsText: 'admin, cs, customer service, operator, manusia, orang asli, bicara dengan orang, komplain',
      onAiUnsure: false,
      handoffMessage: 'Baik kak 🙏 Saya sambungkan ke admin kami ya, mohon ditunggu sebentar. Terima kasih 🙏',
      assignUserId: '',
      labelId: '',
    },
    limits: { blockedText: '', maxAiReplies: 0 },
  },
  version: 1,
  isActive: true,
};

export const MAX_FOLLOWUP_STEPS = 5;
export const MAX_ROUTING_RULES = 20;
export const MIN_FOLLOWUP_MINUTES = 5;
export const DELAY_UNIT_MINUTES = { minutes: 1, hours: 60, days: 1440 } as const;


