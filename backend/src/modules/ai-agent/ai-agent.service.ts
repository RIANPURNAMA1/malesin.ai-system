import prisma from '../../config/database';
import logger from '../../utils/logger';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { encrypt, decrypt } from '../../utils/encryption';
import { createError } from '../../middlewares/error.middleware';
import { AiProviderId, AiChatMessage } from '../ai-provider/adapters/types';
import { getProvider } from '../ai-provider/ai-provider.registry';
import { aiProviderService } from '../ai-provider/ai-provider.service';
import { knowledgeService, KnowledgeWithMedia } from '../knowledge/knowledge.service';
import { aiMediaService, MediaAttachment } from '../ai-media/ai-media.service';
import { parseAiReply, AiReplyMessage, AllowedMedia, extractImageUrls, splitImageUrls } from './ai-reply';
import { extractCustomerData, buildConversationStateContext, normalizeText } from './ai-conversation-context';
import { normalizeFollowUpConfig } from './ai-followup.config';
import { normalizeRoutingConfig, decideRouting, ESCALATION_INSTRUCTION, ESCALATION_TOKEN_RE } from './ai-routing.config';
import { AiUsageSource } from '../ai-usage/ai-usage.service';
import { aiStyleService } from './ai-style.service';
import { normalizeTokenSaverConfig, TokenSaverConfig } from './ai-token-saver.config';

/** Batas riwayat chat uji yang dikirim ke AI (cukup untuk konteks, hemat token). */
const TEST_HISTORY_LIMIT = 20;

/**
 * Dokumen editor "Teks" di Basis pengetahuan adalah instruksi utama AI CS:
 * perilaku (peran, gaya, alur, aturan) dan pengetahuannya ditulis di sana.
 * Dokumen ini dikirim UTUH ke AI, bukan dipotong-potong lewat retrieval,
 * supaya instruksi perilaku selalu terbaca. Dokumen yang sangat panjang
 * kembali memakai retrieval per bagian.
 */
export const MAIN_DOC_TITLE = 'Pengetahuan Teks';
const MAX_MAIN_DOC_CHARS = 60_000;

function mainDocContext(doc: string): string {
  return `Instruksi & knowledge base utama AI CS (WAJIB diikuti). Dokumen ini berisi cara kamu bersikap sebagai CS sekaligus informasi untuk menjawab pelanggan. Ikuti setiap instruksi di dalamnya, dan gunakan informasinya sebagai sumber jawaban:

${doc}`;
}

export interface AdditionalInstruction {
  id: string;
  content: string;
  /** Kosong = berlaku untuk semua pipeline/pelanggan. */
  pipeline?: string | null;
}

export interface AdditionalInstructionInput {
  id?: string;
  content: string;
  pipeline?: string | null;
}

export interface CreateAiAgentDto {
  name: string;
  description?: string | null;
  provider: AiProviderId;
  model: string;
  apiKey: string;
  systemPrompt?: string | null;
  welcomeMessage?: string | null;
  communicationStyle?: string | null;
  conversationFlow?: string | null;
  communicationRules?: string | null;
  additionalInstructions?: AdditionalInstructionInput[];
  followUpConfig?: unknown;
  routingConfig?: unknown;
  temperature?: number;
  maxTokens?: number;
  isActive?: boolean;
}

export type UpdateAiAgentDto = Partial<CreateAiAgentDto>;

export interface TestResponseDto {
  agentId?: string;
  /** Konfigurasi routing dari form (belum disimpan); default memakai milik agent. */
  routingConfig?: unknown;
  provider?: AiProviderId;
  model?: string;
  apiKey?: string;
  systemPrompt?: string;
  welcomeMessage?: string;
  communicationStyle?: string;
  conversationFlow?: string;
  communicationRules?: string;
  additionalInstructions?: AdditionalInstructionInput[];
  temperature?: number;
  maxTokens?: number;
  message: string;
  useKnowledge?: boolean;
  useMedia?: boolean;
  /** Knowledge yang belum disimpan (dipakai saat menguji sebelum agent dibuat). */
  knowledge?: { title: string; content: string }[];
  /** Riwayat chat uji sebelumnya (tanpa pesan terbaru) agar AI ingat konteks. */
  history?: { role: string; content: string }[];
  /** Koreksi yang sedang diuji (belum disimpan), ditaruh di atas knowledge tersimpan. */
  extraKnowledge?: { title: string; content: string }[];
  /** Entri knowledge yang diabaikan saat uji (mis. versi lama koreksi yang sedang diubah). */
  excludeKnowledgeId?: string;
  /** Minta AI menyusun ulang jawaban yang dinilai keliru (Saran perbaikan di Evaluasi). */
  correction?: { wrongAnswer: string; reason?: string; note?: string; mode?: 'answer' | 'rule' };
}

const WRONG_REASON_LABEL: Record<string, string> = {
  'wrong-info': 'informasi salah',
  outdated: 'informasi kedaluwarsa',
  incomplete: 'jawaban kurang lengkap',
  'off-topic': 'tidak nyambung dengan pertanyaan',
  tone: 'gaya bahasa kurang tepat',
  other: 'lainnya',
};

function correctionContext(c: NonNullable<TestResponseDto['correction']>): string {
  const lines = [
    'MODE PERBAIKAN (dari admin): jawaban AI sebelumnya untuk pesan pelanggan terakhir dinilai KELIRU.',
    `Jawaban keliru:
"""
${c.wrongAnswer.slice(0, 3000)}
"""`,
    c.reason ? `Alasan: ${WRONG_REASON_LABEL[c.reason] ?? c.reason}.` : '',
    c.note?.trim() ? `Catatan admin: ${c.note.trim().slice(0, 1000)}` : '',
    c.mode === 'rule'
      ? 'Jangan membalas pelanggan. Tulis SATU aturan singkat (1-2 kalimat, kalimat perintah) untuk dokumen instruksi CS supaya kesalahan ini tidak terulang. Tulis aturannya saja tanpa pembuka.'
      : 'Susun ulang jawaban yang benar untuk pesan pelanggan terakhir berdasarkan knowledge base dan instruksi. Tulis jawabannya saja, siap dikirim ke pelanggan.',
  ];
  return lines.filter(Boolean).join('\n');
}

export interface AiReplyOptions {
  message: string;
  useKnowledge?: boolean;
  useMedia?: boolean;
  /** Knowledge yang belum tersimpan, hanya untuk mode test sebelum agent dibuat. */
  pendingKnowledge?: { title: string; content: string }[];
  /** Nama/tipe channel, dipakai untuk mencocokkan pipeline instruksi tambahan. */
  pipeline?: string;
  /** Riwayat percakapan (tanpa pesan terbaru) supaya AI tidak kehilangan konteks. */
  history?: AiChatMessage[];
  /** Ringkasan state percakapan: data pelanggan & topik yang sudah dibahas. */
  conversationContext?: string;
  /** Jawaban sebelumnya yang tidak boleh diulang (dipakai saat anti-loop). */
  avoidRepeat?: string;
  /** Sumber pemakaian token untuk log biaya AI (default AUTO_REPLY). */
  usageSource?: AiUsageSource;
  /** Izinkan AI menyerahkan percakapan ke admin dengan penanda [[ESKALASI]]. */
  allowEscalation?: boolean;
}

export interface AiReplyResult {
  reply: string;
  messages: AiReplyMessage[];
  usedKnowledge: string[];
  /** Knowledge yang benar-benar cocok (skor > 0), dipakai untuk topic tracking. */
  matchedKnowledge: string[];
  usedMedia: string[];
  attachments: MediaAttachment[];
  usage?: { inputTokens?: number; outputTokens?: number };
  /** Balasan adalah salinan template dari Knowledge Base (boleh dikirim ulang). */
  fromKnowledgeTemplate?: boolean;
  /** AI meminta percakapan diserahkan ke admin (penanda [[ESKALASI]]). */
  escalate?: boolean;
}

export interface AiReplyAgent {
  id: string;
  provider: AiProviderId;
  model: string;
  /** API key terenkripsi seperti yang tersimpan di database. */
  apiKey: string;
  systemPrompt: string | null;
  welcomeMessage?: string | null;
  communicationStyle?: string | null;
  conversationFlow?: string | null;
  communicationRules?: string | null;
  additionalInstructions?: Prisma.JsonValue | null;
  version?: number;
  temperature: number;
  maxTokens: number;
  /** Pengaturan Hemat Token (JSON mentah dari database). */
  tokenSaverConfig?: unknown;
}

type ContextEntry = {
  title: string;
  content: string;
  media?: { id: string; altText: string | null; description: string | null; publicUrl: string; filename: string }[];
};

const MAX_INSTRUCTION_CHARS = 100;

/** Validasi & normalisasi instruksi tambahan dari form/DB. */
export function normalizeAdditionalInstructions(raw: unknown): AdditionalInstruction[] {
  if (!Array.isArray(raw)) return [];
  const result: AdditionalInstruction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const value = item as Record<string, unknown>;
    const content = String(value.content ?? '').trim().slice(0, MAX_INSTRUCTION_CHARS);
    if (!content) continue;
    result.push({
      id: typeof value.id === 'string' && value.id ? value.id : randomUUID(),
      content,
      pipeline: String(value.pipeline ?? '').trim().slice(0, 120) || null,
    });
  }
  return result;
}

function pipelineMatches(instruction: AdditionalInstruction, pipeline?: string): boolean {
  if (!instruction.pipeline) return true;
  // Test/preview tanpa pipeline: tampilkan semua instruksi.
  if (!pipeline) return true;
  const target = instruction.pipeline.toLowerCase();
  const current = pipeline.toLowerCase();
  return current.includes(target) || target.includes(current);
}

function behaviorContext(params: {
  communicationStyle?: string | null;
  conversationFlow?: string | null;
  communicationRules?: string | null;
  additionalInstructions?: unknown;
  pipeline?: string;
}): string {
  const blocks: string[] = [];
  const style = params.communicationStyle?.trim();
  const flow = params.conversationFlow?.trim();
  const rules = params.communicationRules?.trim();
  if (style) blocks.push(`Gaya komunikasi:\n${style}`);
  if (flow) blocks.push(`Alur percakapan:\n${flow}`);
  if (rules) blocks.push(`Aturan & batasan:\n${rules}`);

  const instructions = normalizeAdditionalInstructions(params.additionalInstructions)
    .filter(item => pipelineMatches(item, params.pipeline))
    .map(item => `- ${item.content}`);
  if (instructions.length) {
    blocks.push(`Instruksi tambahan (wajib diikuti):\n${instructions.join('\n')}`);
  }
  return blocks.join('\n\n');
}

/**
 * Aturan anti-loop yang selalu disisipkan ke system prompt. Ini melengkapi
 * riwayat percakapan: riwayat memberi tahu APA yang sudah terjadi, aturan ini
 * memberi tahu APA yang tidak boleh dilakukan lagi.
 */
const CONVERSATION_ANTI_LOOP_RULES = `Aturan percakapan (WAJIB dipatuhi):
1. Baca seluruh riwayat percakapan sebelum menjawab. Riwayat adalah sumber kebenaran tentang apa yang sudah dibicarakan.
2. Jangan menanyakan ulang informasi yang sudah diberikan pelanggan (nama, usia, kota, pendidikan, minat program, dsb). Gunakan data yang sudah ada.
3. Jangan mengulang pesan sambutan, formulir, atau pertanyaan yang sudah pernah kamu kirim.
4. Jawab pertanyaan TERAKHIR pelanggan terlebih dahulu. Jangan mengulang penjelasan dari awal bila topik itu sudah dibahas.
5. Jangan kembali ke tahap atau alur sebelumnya tanpa alasan. Jika pelanggan sudah memilih program, lanjutkan dari situ.
6. Jika jawabanmu berpotensi sama dengan jawaban sebelumnya, ubah: lanjutkan ke langkah berikutnya, beri informasi baru, atau tanyakan satu hal yang belum jelas.
7. Maksimal dua kali klarifikasi. Jika pelanggan tetap tidak jelas atau tidak menjawab pertanyaanmu, tawarkan bantuan admin manusia.
8. Jangan mengarang informasi (harga, biaya, jadwal, syarat). Periksa Knowledge Base dengan teliti dulu: jika informasinya ada (biaya, jadwal, lokasi, cara daftar), WAJIB langsung sebutkan secara lengkap, jangan menyuruh pelanggan bertanya ke admin. Hanya jika benar-benar tidak ada, sampaikan bahwa informasi tersebut perlu dikonfirmasi admin.
9. Jangan menyalin template jawaban berulang kali hanya karena pelanggan membalas singkat seperti "oke", "boleh", atau "siap". Lanjutkan ke langkah berikutnya.
10. Jika Knowledge Base berisi template dengan instruksi "kirim template ini" / "kirim persis", kirim isi template itu APA ADANYA: pertahankan setiap baris, emoji, dan *tebal*. Jangan meringkas template menjadi paragraf dan jangan menghilangkan butir apa pun. Jika pelanggan menanyakan rincian, biaya, fasilitas, atau include, kirim template yang sesuai, meskipun template itu sudah pernah dikirim sebelumnya.`;

function antiRepeatContext(avoidRepeat?: string): string {
  const previous = avoidRepeat?.trim();
  if (!previous) return '';
  return `PENTING — jawaban berikut sudah pernah kamu kirim dan TIDAK BOLEH diulang atau diparafrase mirip:\n"""${previous.slice(0, 700)}"""\nSusun jawaban yang benar-benar berbeda: jawab pertanyaan terbaru pelanggan, lanjutkan ke langkah berikutnya, atau tawarkan bantuan admin manusia. Jangan menyalin kalimat di atas.`;
}

/**
 * True bila sebagian besar baris balasan disalin dari Knowledge Base (mis. template
 * rincian biaya). Template seperti ini boleh dikirim ulang saat pelanggan memintanya
 * lagi, jadi tidak boleh dianggap loop.
 */
function isKnowledgeTemplateReply(reply: string, knowledge: { content: string }[]): boolean {
  const lines = reply.split('\n').map(l => normalizeText(l)).filter(l => l.length >= 6);
  if (lines.length < 4 || knowledge.length === 0) return false;
  const source = knowledge.map(k => normalizeText(k.content)).join(' ');
  const copied = lines.filter(l => source.includes(l)).length;
  return copied / lines.length >= 0.7;
}

/** Field yang dicatat di riwayat versi (Evaluasi). API key sengaja tidak ikut. */
export const VERSIONED_FIELDS = [
  'name', 'description', 'provider', 'model', 'temperature', 'maxTokens', 'systemPrompt',
  'welcomeMessage', 'communicationStyle', 'conversationFlow', 'communicationRules',
  'additionalInstructions', 'followUpConfig', 'routingConfig', 'isActive',
] as const;

type VersionedAgent = { id: string; version: number } & Record<(typeof VERSIONED_FIELDS)[number], unknown>;

function snapshotOf(agent: VersionedAgent): Record<string, unknown> {
  return Object.fromEntries(VERSIONED_FIELDS.map(f => [f, agent[f] ?? null]));
}

/**
 * Simpan snapshot versi agent. Bila agent belum punya riwayat (dibuat sebelum
 * fitur ini), kondisi sebelum perubahan ikut disimpan supaya bisa dipulihkan.
 */
async function recordVersion(agent: VersionedAgent, previous: VersionedAgent | null, userId?: string) {
  try {
    const snapshot = snapshotOf(agent);
    if (previous) {
      const hasHistory = await prisma.aiAgentVersion.count({ where: { agentId: agent.id } });
      if (!hasHistory) {
        await prisma.aiAgentVersion.upsert({
          where: { agentId_version: { agentId: agent.id, version: previous.version } },
          create: { agentId: agent.id, version: previous.version, snapshot: snapshotOf(previous) as Prisma.InputJsonValue },
          update: {},
        });
      }
    }
    const before = previous ? snapshotOf(previous) : null;
    const changed = before
      ? VERSIONED_FIELDS.filter(f => JSON.stringify(before[f]) !== JSON.stringify(snapshot[f]))
      : null;
    if (changed && !changed.length) return;
    await prisma.aiAgentVersion.upsert({
      where: { agentId_version: { agentId: agent.id, version: agent.version } },
      create: {
        agentId: agent.id,
        version: agent.version,
        snapshot: snapshot as Prisma.InputJsonValue,
        changedFields: (changed ?? undefined) as Prisma.InputJsonValue | undefined,
        createdById: userId ?? null,
      },
      update: {},
    });
  } catch (err) {
    // Riwayat versi tidak boleh menggagalkan penyimpanan agent.
    logger.error('Gagal menyimpan versi AI agent', { agentId: agent.id, error: err instanceof Error ? err.message : String(err) });
  }
}

export class AiAgentService {
  listProviders() {
    return aiProviderService.listProviders();
  }

  /**
   * Ambil API key: dari input form, atau dari agent tersimpan (terdekripsi).
   * Key tersimpan hanya dipakai kalau provider-nya sama; kalau user baru mengganti
   * provider di form, key lama tidak boleh dipakai ke provider baru.
   */
  private async resolveApiKey(companyId: string, provider: string, apiKey?: string, agentId?: string) {
    if (apiKey?.trim()) return apiKey.trim();
    if (agentId) {
      const agent = await this.findById(companyId, agentId);
      if (agent.provider !== provider) return '';
      return decrypt(agent.apiKey);
    }
    return '';
  }

  async listModels(companyId: string, dto: { provider: string; apiKey?: string; agentId?: string }) {
    const apiKey = await this.resolveApiKey(companyId, dto.provider, dto.apiKey, dto.agentId);
    return aiProviderService.listModels(dto.provider, apiKey || undefined);
  }

  async testConnection(companyId: string, dto: { provider: string; apiKey?: string; agentId?: string }) {
    const apiKey = await this.resolveApiKey(companyId, dto.provider, dto.apiKey, dto.agentId);
    if (!apiKey) {
      throw createError(
        'API key wajib diisi untuk provider ini. Key tersimpan hanya berlaku untuk provider yang sama dengan agent.',
        400
      );
    }
    return aiProviderService.testConnection(dto.provider, apiKey);
  }

  private sanitize<T extends { apiKey: string }>(agent: T) {
    const { apiKey, ...rest } = agent;
    // Hanya 4 karakter terakhir yang dikirim ke frontend, untuk memastikan key tersimpan.
    let apiKeyLast4: string | null = null;
    try {
      const plain = apiKey ? decrypt(apiKey) : '';
      apiKeyLast4 = plain.length >= 8 ? plain.slice(-4) : null;
    } catch {
      apiKeyLast4 = null;
    }
    return { ...rest, hasApiKey: Boolean(apiKey), apiKeyLast4 };
  }

  private validate(dto: CreateAiAgentDto) {
    if (!dto.name?.trim()) throw createError('Nama agent wajib diisi', 400);
    if (!getProvider(dto.provider)) throw createError('Provider tidak dikenal', 400);
    if (!dto.model?.trim()) throw createError('Model wajib dipilih', 400);
    if (!dto.apiKey?.trim()) throw createError('API key wajib diisi', 400);
  }

  async create(companyId: string, dto: CreateAiAgentDto, userId?: string) {
    this.validate(dto);
    const agent = await prisma.aiAgent.create({
      data: {
        companyId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        provider: dto.provider,
        model: dto.model.trim(),
        apiKey: encrypt(dto.apiKey.trim()),
        systemPrompt: dto.systemPrompt?.trim() || null,
        welcomeMessage: dto.welcomeMessage?.trim() || null,
        communicationStyle: dto.communicationStyle?.trim() || null,
        conversationFlow: dto.conversationFlow?.trim() || null,
        communicationRules: dto.communicationRules?.trim() || null,
        additionalInstructions: normalizeAdditionalInstructions(dto.additionalInstructions) as unknown as Prisma.InputJsonValue,
        ...(dto.followUpConfig !== undefined
          ? { followUpConfig: normalizeFollowUpConfig(dto.followUpConfig) as unknown as Prisma.InputJsonValue }
          : {}),
        ...(dto.routingConfig !== undefined
          ? { routingConfig: normalizeRoutingConfig(dto.routingConfig) as unknown as Prisma.InputJsonValue }
          : {}),
        temperature: dto.temperature ?? 0.7,
        maxTokens: dto.maxTokens ?? 1024,
        isActive: dto.isActive ?? true,
      },
    });
    await recordVersion(agent as unknown as VersionedAgent, null, userId);
    return this.sanitize(agent);
  }

  async findAll(companyId: string) {
    const agents = await prisma.aiAgent.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { knowledge: true } } },
    });
    return agents.map(a => this.sanitize(a));
  }

  async findById(companyId: string, id: string) {
    const agent = await prisma.aiAgent.findFirst({ where: { id, companyId } });
    if (!agent) throw createError('AI Agent tidak ditemukan', 404);
    return agent;
  }

  async getById(companyId: string, id: string) {
    return this.sanitize(await this.findById(companyId, id));
  }

  async update(companyId: string, id: string, dto: UpdateAiAgentDto, userId?: string) {
    const before = await this.findById(companyId, id);
    if (dto.provider && !getProvider(dto.provider)) throw createError('Provider tidak dikenal', 400);

    const instructions = dto.additionalInstructions !== undefined
      ? normalizeAdditionalInstructions(dto.additionalInstructions)
      : undefined;

    const agent = await prisma.aiAgent.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.provider !== undefined ? { provider: dto.provider } : {}),
        ...(dto.model !== undefined ? { model: dto.model.trim() } : {}),
        ...(dto.systemPrompt !== undefined ? { systemPrompt: dto.systemPrompt?.trim() || null } : {}),
        ...(dto.welcomeMessage !== undefined ? { welcomeMessage: dto.welcomeMessage?.trim() || null } : {}),
        ...(dto.communicationStyle !== undefined ? { communicationStyle: dto.communicationStyle?.trim() || null } : {}),
        ...(dto.conversationFlow !== undefined ? { conversationFlow: dto.conversationFlow?.trim() || null } : {}),
        ...(dto.communicationRules !== undefined ? { communicationRules: dto.communicationRules?.trim() || null } : {}),
        ...(dto.additionalInstructions !== undefined
          ? {
              additionalInstructions: (instructions?.length ? instructions : Prisma.DbNull) as unknown as Prisma.InputJsonValue,
            }
          : {}),
        ...(dto.followUpConfig !== undefined
          ? { followUpConfig: normalizeFollowUpConfig(dto.followUpConfig) as unknown as Prisma.InputJsonValue }
          : {}),
        ...(dto.routingConfig !== undefined
          ? { routingConfig: normalizeRoutingConfig(dto.routingConfig) as unknown as Prisma.InputJsonValue }
          : {}),
        version: { increment: 1 },
        ...(dto.temperature !== undefined ? { temperature: dto.temperature } : {}),
        ...(dto.maxTokens !== undefined ? { maxTokens: dto.maxTokens } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        // API key hanya di-update kalau user mengisi nilai baru.
        ...(dto.apiKey?.trim() ? { apiKey: encrypt(dto.apiKey.trim()) } : {}),
      },
    });
    await recordVersion(agent as unknown as VersionedAgent, before as unknown as VersionedAgent, userId);
    return this.sanitize(agent);
  }

  async delete(companyId: string, id: string) {
    await this.findById(companyId, id);
    await prisma.aiAgent.delete({ where: { id } });
  }

  /**
   * Uji jawaban agent (dipakai tombol "Test AI Response").
   * Bisa memakai agent yang sudah tersimpan (agentId) atau konfigurasi mentah
   * dari form sebelum disimpan. RAG diaktifkan lewat useKnowledge.
   */
  async testResponse(companyId: string, dto: TestResponseDto) {
    if (!dto.message?.trim()) throw createError('Pesan uji wajib diisi', 400);

    let agent: Awaited<ReturnType<typeof this.findById>> | null = null;
    if (dto.agentId) agent = await this.findById(companyId, dto.agentId);

    const provider = dto.provider ?? agent?.provider;
    const model = dto.model?.trim() || agent?.model;
    if (!provider) throw createError('Provider belum dipilih', 400);
    if (!model) throw createError('Model belum dipilih', 400);

    const apiKey = dto.apiKey?.trim() || (agent && agent.provider === provider ? decrypt(agent.apiKey) : '');
    if (!apiKey) throw createError('API key wajib diisi untuk provider ini', 400);

    const systemPrompt = (dto.systemPrompt !== undefined ? dto.systemPrompt : agent?.systemPrompt) || '';
    const temperature = dto.temperature ?? agent?.temperature ?? 0.7;
    const maxTokens = dto.maxTokens ?? agent?.maxTokens ?? 1024;

    // Samakan dengan auto-reply WhatsApp: kirim riwayat + data pelanggan yang
    // sudah diisi, supaya AI tidak menanyakan ulang data diri di tiap pesan.
    // Uji agent memakai pengaturan Hemat Token agent supaya hasilnya sama dengan chat asli.
    const testSaver = normalizeTokenSaverConfig((agent as { tokenSaverConfig?: unknown } | null)?.tokenSaverConfig);
    const history: AiChatMessage[] = (Array.isArray(dto.history) ? dto.history : [])
      .filter(m => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .slice(-Math.min(TEST_HISTORY_LIMIT, testSaver.historyMessages))
      .map(m => ({ role: m.role as 'user' | 'assistant', content: m.content.slice(0, 4000) }));
    const conversationContext = [
      buildConversationStateContext({ customerData: extractCustomerData(history, dto.message) }),
      dto.correction?.wrongAnswer?.trim() ? correctionContext(dto.correction) : '',
    ].filter(Boolean).join('\n\n');

    // Simulasi Aksi AI & routing supaya hasilnya terlihat di "Uji Agent".
    const routing = normalizeRoutingConfig(dto.routingConfig !== undefined ? dto.routingConfig : agent?.routingConfig);
    const preview = (note: string, text: string) => {
      const reply = `${note}

${text}`.trim();
      return { reply, messages: [{ type: 'text' as const, content: reply }], usedKnowledge: [], matchedKnowledge: [], usedMedia: [], attachments: [] };
    };
    // Saran perbaikan selalu meminta jawaban AI, bukan simulasi routing.
    const decision = dto.correction ? ({ kind: 'none' } as const) : decideRouting(routing, dto.message);
    if (decision.kind === 'escalate') {
      const why = decision.reason === 'blocked-topic' ? 'topik dibatasi' : 'pelanggan minta admin';
      return preview(`⚙️ [Eskalasi ke admin — ${why}: "${decision.keyword}". AI dijeda di chat asli.]`, routing.escalation.handoffMessage);
    }
    const ruleNote = decision.kind === 'rules' ? `⚙️ [Aturan routing: ${decision.rules.map(r => r.name).join(', ')}]` : '';
    const ruleReply = decision.kind === 'rules' ? decision.rules.find(r => r.replyMessage)?.replyMessage : null;
    if (ruleReply) return preview(ruleNote, ruleReply);

    const generated = await this.generateReply({
      companyId,
      agentId: agent?.id,
      provider,
      model,
      apiKey,
      systemPrompt,
      temperature,
      maxTokens,
      message: dto.message,
      useKnowledge: dto.useKnowledge,
      useMedia: dto.useMedia,
      pendingKnowledge: dto.knowledge,
      extraKnowledge: Array.isArray(dto.extraKnowledge)
        ? dto.extraKnowledge
            .filter(k => typeof k?.title === 'string' && typeof k?.content === 'string' && k.content.trim())
            .slice(0, 3)
            .map(k => ({ title: k.title.slice(0, 190), content: k.content.slice(0, 5000) }))
        : undefined,
      excludeKnowledgeId: dto.excludeKnowledgeId,
      avoidRepeat: dto.correction?.wrongAnswer,
      history,
      conversationContext: conversationContext || undefined,
      communicationStyle: dto.communicationStyle !== undefined ? dto.communicationStyle : agent?.communicationStyle,
      conversationFlow: dto.conversationFlow !== undefined ? dto.conversationFlow : agent?.conversationFlow,
      communicationRules: dto.communicationRules !== undefined ? dto.communicationRules : agent?.communicationRules,
      additionalInstructions: dto.additionalInstructions !== undefined ? dto.additionalInstructions : agent?.additionalInstructions,
      allowEscalation: !dto.correction && routing.escalation.enabled && routing.escalation.onAiUnsure,
      usageSource: 'PLAYGROUND',
      tokenSaver: testSaver,
    });
    if (generated.escalate) {
      return preview('⚙️ [AI tidak yakin → eskalasi ke admin. AI dijeda di chat asli.]', routing.escalation.handoffMessage);
    }
    return ruleNote ? { ...generated, reply: `${ruleNote}

${generated.reply}` } : generated;
  }

  /**
   * Dipakai auto-reply channel (WhatsApp, dsb). Agent harus sudah tersimpan
   * karena API key diambil dari database.
   */
  async replyForAgent(companyId: string, agent: AiReplyAgent, options: AiReplyOptions): Promise<AiReplyResult> {
    return this.generateReply({
      companyId,
      agentId: agent.id,
      provider: agent.provider,
      model: agent.model,
      apiKey: decrypt(agent.apiKey),
      systemPrompt: agent.systemPrompt || '',
      temperature: agent.temperature,
      maxTokens: agent.maxTokens,
      message: options.message,
      useKnowledge: options.useKnowledge ?? true,
      useMedia: options.useMedia ?? true,
      pendingKnowledge: options.pendingKnowledge,
      pipeline: options.pipeline,
      history: options.history,
      conversationContext: options.conversationContext,
      avoidRepeat: options.avoidRepeat,
      allowEscalation: options.allowEscalation,
      usageSource: options.usageSource ?? 'AUTO_REPLY',
      communicationStyle: agent.communicationStyle,
      conversationFlow: agent.conversationFlow,
      communicationRules: agent.communicationRules,
      additionalInstructions: agent.additionalInstructions,
      tokenSaver: normalizeTokenSaverConfig(agent.tokenSaverConfig),
    });
  }

  private async generateReply(params: {
    companyId: string;
    usageSource: AiUsageSource;
    agentId?: string;
    provider: string;
    model: string;
    apiKey: string;
    systemPrompt: string;
    temperature: number;
    maxTokens: number;
    message: string;
    useKnowledge?: boolean;
    useMedia?: boolean;
    pendingKnowledge?: { title: string; content: string }[];
    extraKnowledge?: { title: string; content: string }[];
    excludeKnowledgeId?: string;
    pipeline?: string;
    history?: AiChatMessage[];
    conversationContext?: string;
    avoidRepeat?: string;
    allowEscalation?: boolean;
    communicationStyle?: string | null;
    conversationFlow?: string | null;
    communicationRules?: string | null;
    additionalInstructions?: unknown;
    /** Hemat Token; kosong = perilaku lama (tanpa penghematan). */
    tokenSaver?: TokenSaverConfig;
  }): Promise<AiReplyResult> {
    const { companyId, agentId, message } = params;
    const saver = params.tokenSaver ?? normalizeTokenSaverConfig(null);

    // --- Retrieval knowledge (RAG) + media yang menempel pada knowledge ---
    let knowledgeEntries: ContextEntry[] = [];
    let relevantKnowledge: KnowledgeWithMedia[] = [];
    let usedKnowledge: string[] = [];
    let matchedKnowledge: string[] = [];

    // Pesan singkat ("Pagelaran", "boleh", "daftar") hampir tidak punya kata kunci, jadi
    // retrieval ikut memakai beberapa pesan pelanggan sebelumnya agar konteks topiknya terbawa.
    const retrievalQuery = [
      ...(params.history ?? []).filter(m => m.role === 'user').slice(-3).map(m => m.content),
      message,
    ].join(' ');

    if (params.useKnowledge) {
      if (agentId) {
        const detailed = (await knowledgeService.retrieveDetailed(companyId, agentId, retrievalQuery, 12))
          .filter(d => !params.excludeKnowledgeId || d.entry.id !== params.excludeKnowledgeId);
        // Media hanya ditawarkan untuk knowledge yang benar-benar cocok (skor > 0).
        knowledgeEntries = detailed.map(d => ({
          ...d.entry,
          media: d.score > 0 ? d.entry.media : [],
        }));
        relevantKnowledge = detailed.filter(d => d.score > 0).map(d => d.entry);
        usedKnowledge = detailed.map(d => d.entry.title);
        matchedKnowledge = detailed.filter(d => d.score > 0).map(d => d.entry.title);
      } else {
        const ranked = knowledgeService.rankDetailed(params.pendingKnowledge ?? [], retrievalQuery, 12);
        knowledgeEntries = ranked.map(r => ({ title: r.entry.title, content: r.entry.content, media: [] }));
        usedKnowledge = ranked.map(r => r.entry.title);
        matchedKnowledge = ranked.filter(r => r.score > 0).map(r => r.entry.title);
      }
    }

    // Dokumen utama (editor "Teks") dikirim utuh; potongannya dikeluarkan dari hasil retrieval agar tidak dobel.
    let mainDoc = '';
    if (params.useKnowledge) {
      const doc = agentId
        ? (await prisma.aiKnowledge.findFirst({ where: { companyId, aiAgentId: agentId, title: MAIN_DOC_TITLE }, select: { content: true } }))?.content
        : params.pendingKnowledge?.find(k => k.title === MAIN_DOC_TITLE)?.content;
      if (doc?.trim() && doc.length <= MAX_MAIN_DOC_CHARS) {
        mainDoc = doc.trim();
        knowledgeEntries = knowledgeEntries.filter(e => e.title !== MAIN_DOC_TITLE);
      }
    }
    knowledgeEntries = knowledgeEntries.slice(0, saver.maxKnowledge);
    if (params.extraKnowledge?.length) {
      knowledgeEntries = [...params.extraKnowledge.map(k => ({ ...k, media: [] })), ...knowledgeEntries];
      usedKnowledge = [...params.extraKnowledge.map(k => k.title), ...usedKnowledge];
      matchedKnowledge = [...params.extraKnowledge.map(k => k.title), ...matchedKnowledge];
    }

    const knowledgeContext = knowledgeService.buildContext(knowledgeEntries);

    // --- Katalog media untuk balasan AI ---
    const allowedMedia: AllowedMedia[] = [];
    let mediaCatalog = '';

    // Media dari knowledge yang relevan.
    for (const entry of relevantKnowledge) {
      for (const m of entry.media ?? []) {
        allowedMedia.push({
          id: m.id,
          title: `${entry.title} — ${m.altText || m.filename}`,
          url: m.publicUrl,
          caption: m.altText || m.description || entry.title,
        });
      }
    }

    // Media manual (tab Media) yang aktif untuk agent.
    let keywordMedia: Awaited<ReturnType<typeof aiMediaService.activeForAgent>> = [];
    if (params.useMedia && agentId) {
      const activeMedia = await aiMediaService.activeForAgent(companyId, agentId);
      keywordMedia = aiMediaService.matchByKeywords(activeMedia, message);
      // Hemat token: katalog hanya berisi media yang kata kuncinya cocok dengan pesan.
      const offered = saver.mediaOnlyRelevant ? activeMedia.filter(m => keywordMedia.some(k => k.id === m.id)) : activeMedia;
      for (const m of offered) {
        allowedMedia.push({
          id: m.id,
          title: m.title,
          url: m.mediaUrl,
          caption: m.caption || m.title,
        });
      }
      mediaCatalog = offered.length ? aiMediaService.buildCatalog(offered) : '';
    }

    const mediaInstruction = allowedMedia.length ? knowledgeService.buildMediaInstruction() : '';
    const behavior = behaviorContext({
      communicationStyle: params.communicationStyle,
      conversationFlow: params.conversationFlow,
      communicationRules: params.communicationRules,
      additionalInstructions: params.additionalInstructions,
      pipeline: params.pipeline,
    });
    // URL gambar yang ditempel di knowledge maupun di Perilaku AI (gaya, alur,
    // aturan, instruksi tambahan) boleh dikirim AI sebagai pesan gambar.
    const knowledgeImageUrls = new Set([...extractImageUrls(mainDoc), ...extractImageUrls(knowledgeContext), ...extractImageUrls(behavior)]);
    const imageUrlInstruction = knowledgeImageUrls.size
      ? 'Jika instruksi atau informasi di atas berisi URL gambar (png/jpg/gif/webp) yang relevan dengan pertanyaan pelanggan ' +
        'atau dengan langkah alur percakapan saat ini, sertakan URL tersebut apa adanya pada baris tersendiri di jawabanmu. ' +
        'Sistem akan mengirimnya sebagai gambar. Jangan pernah membuat URL gambar sendiri.'
      : '';
    // Gaya admin manusia (profil + contoh balasan paling mirip). Gagal = lanjut tanpa contoh.
    const adminStyle = agentId
      ? await aiStyleService.promptContext(companyId, agentId, retrievalQuery, saver.maxStyleExamples).catch(err => {
          logger.warn('Gagal memuat contoh gaya admin', err);
          return '';
        })
      : '';
    const join = (parts: (string | null | undefined)[]) => parts.filter(Boolean).join('\n\n');
    let systemMessages: AiChatMessage[];
    if (saver.cacheOptimize) {
      // Hemat token: bagian yang SAMA di setiap panggilan diletakkan paling depan
      // supaya provider memakai cache (input jauh lebih murah); yang berubah di belakang.
      const fixed = join([
        params.systemPrompt,
        mainDoc ? mainDocContext(mainDoc) : '',
        CONVERSATION_ANTI_LOOP_RULES,
        behavior,
        params.allowEscalation ? ESCALATION_INSTRUCTION : '',
      ]);
      const dynamic = join([
        params.conversationContext,
        adminStyle,
        knowledgeContext,
        imageUrlInstruction,
        mediaInstruction,
        mediaCatalog,
        antiRepeatContext(params.avoidRepeat),
      ]);
      systemMessages = [
        ...(fixed ? [{ role: 'system' as const, content: fixed, cache: true }] : []),
        ...(dynamic ? [{ role: 'system' as const, content: dynamic }] : []),
      ];
    } else {
      const system = join([
        params.systemPrompt,
        mainDoc ? mainDocContext(mainDoc) : '',
        CONVERSATION_ANTI_LOOP_RULES,
        params.conversationContext,
        behavior,
        adminStyle,
        antiRepeatContext(params.avoidRepeat),
        knowledgeContext,
        imageUrlInstruction,
        mediaInstruction,
        mediaCatalog,
        params.allowEscalation ? ESCALATION_INSTRUCTION : '',
      ]);
      systemMessages = system ? [{ role: 'system', content: system }] : [];
    }

    const conversation = [...(params.history ?? [])];
    const current: AiChatMessage = { role: 'user', content: message.trim() };
    const last = conversation[conversation.length - 1];
    if (last?.role === 'user') {
      // Penggabungan menjaga pergantian role yang valid untuk semua provider.
      conversation[conversation.length - 1] = {
        role: 'user',
        content: `${last.content}\n\n${current.content}`,
      };
    } else {
      conversation.push(current);
    }

    const messages: AiChatMessage[] = [...systemMessages, ...conversation];

    const result = await aiProviderService.chat(params.provider, params.apiKey, {
      model: params.model,
      messages,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
    }, { companyId: params.companyId, agentId: params.agentId, source: params.usageSource });

    if (params.allowEscalation && ESCALATION_TOKEN_RE.test(result.text)) {
      return {
        reply: '',
        messages: [],
        usedKnowledge,
        matchedKnowledge,
        usedMedia: [],
        attachments: [],
        usage: result.usage,
        escalate: true,
      };
    }

    const parsed = parseAiReply(result.text, allowedMedia);

    // Media keyword yang cocok otomatis dikirim (maksimal total 2 gambar).
    const finalMessages: AiReplyMessage[] = splitImageUrls(parsed.messages, knowledgeImageUrls);
    const imageIds = new Set(
      finalMessages.filter((m): m is Extract<AiReplyMessage, { type: 'image' }> => m.type === 'image')
        .map(m => m.mediaId)
    );
    for (const m of keywordMedia) {
      if (imageIds.has(m.id)) continue;
      if (imageIds.size >= 2) break;
      imageIds.add(m.id);
      finalMessages.push({
        type: 'image',
        url: m.mediaUrl,
        caption: m.caption || m.title,
        mediaId: m.id,
        title: m.title,
      });
    }

    const images = finalMessages.filter(
      (m): m is Extract<AiReplyMessage, { type: 'image' }> => m.type === 'image'
    );
    const reply = finalMessages
      .filter((m): m is Extract<AiReplyMessage, { type: 'text' }> => m.type === 'text')
      .map(m => m.content)
      .join('\n\n');

    const attachments: MediaAttachment[] = images.map(img => ({
      id: img.mediaId,
      title: img.title,
      mediaUrl: img.url,
      caption: img.caption ?? null,
      type: 'IMAGE',
    }));

    return {
      reply,
      messages: finalMessages,
      usedKnowledge,
      matchedKnowledge,
      usedMedia: images.map(img => img.title),
      attachments,
      usage: result.usage,
      fromKnowledgeTemplate: isKnowledgeTemplateReply(reply, mainDoc ? [...knowledgeEntries, { content: mainDoc }] : knowledgeEntries),
    };
  }
}

export const aiAgentService = new AiAgentService();
