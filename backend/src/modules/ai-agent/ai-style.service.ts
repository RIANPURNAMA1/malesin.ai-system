import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { decrypt } from '../../utils/encryption';
import { createError } from '../../middlewares/error.middleware';
import { aiProviderService } from '../ai-provider/ai-provider.service';
import { knowledgeService } from '../knowledge/knowledge.service';

/**
 * Meniru gaya balasan admin manusia.
 * A. Contoh balasan: tiap kali AI membalas, beberapa pasangan tanya-jawab admin
 *    yang paling mirip disisipkan ke prompt sebagai contoh gaya (few-shot).
 * B. Profil gaya: ringkasan gaya admin yang disusun AI dari balasan admin, lalu
 *    disimpan setelah ditinjau admin.
 * Sumbernya saran belajar (ai_learning_suggestions) yang tidak diabaikan, jadi
 * "Abaikan" di Saran belajar juga mengeluarkan balasan itu dari contoh gaya.
 */

export interface StyleConfig {
  useAdminExamples: boolean;
  maxExamples: number;
  /** Profil gaya yang sudah disetujui; kosong = tidak dipakai. */
  profile: string;
  profileUpdatedAt: string | null;
}

export const DEFAULT_STYLE: StyleConfig = { useAdminExamples: true, maxExamples: 4, profile: '', profileUpdatedAt: null };

const EXAMPLE_POOL = 300;
const EXAMPLE_Q_MAX = 300;
const EXAMPLE_A_MAX = 700;
const PROFILE_MAX = 4000;
const ANALYZE_SAMPLE = 80;
const ANALYZE_MIN = 5;

export function normalizeStyleConfig(raw: unknown): StyleConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<StyleConfig>;
  const max = Number(r.maxExamples);
  return {
    useAdminExamples: typeof r.useAdminExamples === 'boolean' ? r.useAdminExamples : DEFAULT_STYLE.useAdminExamples,
    maxExamples: Number.isFinite(max) ? Math.min(8, Math.max(1, Math.round(max))) : DEFAULT_STYLE.maxExamples,
    profile: typeof r.profile === 'string' ? r.profile.trim().slice(0, PROFILE_MAX) : '',
    profileUpdatedAt: typeof r.profileUpdatedAt === 'string' ? r.profileUpdatedAt : null,
  };
}

const oneLine = (s: string, max: number) => (s.length > max ? `${s.slice(0, max).trimEnd()}…` : s).trim();

/** Balasan admin yang boleh dipakai sebagai bahan gaya (terbaru dulu). */
function adminReplies(companyId: string, agentId: string, take: number) {
  return prisma.aiLearningSuggestion.findMany({
    where: { companyId, aiAgentId: agentId, status: { not: 'DISMISSED' } },
    orderBy: { createdAt: 'desc' },
    take,
    select: { question: true, answer: true },
  });
}

class AiStyleService {
  async get(companyId: string, agentId: string) {
    const agent = await prisma.aiAgent.findFirst({ where: { id: agentId, companyId }, select: { styleConfig: true } });
    if (!agent) throw createError('AI Agent tidak ditemukan', 404);
    const sampleCount = await prisma.aiLearningSuggestion.count({
      where: { companyId, aiAgentId: agentId, status: { not: 'DISMISSED' } },
    });
    return { config: normalizeStyleConfig(agent.styleConfig), sampleCount };
  }

  async save(companyId: string, agentId: string, raw: unknown) {
    const agent = await prisma.aiAgent.findFirst({ where: { id: agentId, companyId }, select: { styleConfig: true } });
    if (!agent) throw createError('AI Agent tidak ditemukan', 404);
    const prev = normalizeStyleConfig(agent.styleConfig);
    const next = normalizeStyleConfig({ ...prev, ...(raw && typeof raw === 'object' ? raw : {}) });
    if (next.profile !== prev.profile) next.profileUpdatedAt = next.profile ? new Date().toISOString() : null;
    await prisma.aiAgent.update({
      where: { id: agentId },
      data: { styleConfig: next as unknown as Prisma.InputJsonValue },
    });
    return next;
  }

  /**
   * Blok prompt gaya admin (profil + contoh paling mirip) untuk satu balasan.
   * Mengembalikan string kosong bila tidak ada yang bisa dipakai.
   */
  /** `maxExamplesCap` (Hemat Token) membatasi jumlah contoh; tidak pernah melebihi pengaturan gaya. */
  async promptContext(companyId: string, agentId: string, query: string, maxExamplesCap?: number): Promise<string> {
    const agent = await prisma.aiAgent.findFirst({ where: { id: agentId, companyId }, select: { styleConfig: true } });
    if (!agent) return '';
    const base = normalizeStyleConfig(agent.styleConfig);
    const config = maxExamplesCap === undefined ? base : { ...base, maxExamples: Math.min(base.maxExamples, maxExamplesCap) };
    const parts: string[] = [];

    if (config.profile) {
      parts.push(
        'PROFIL GAYA ADMIN MANUSIA (tiru nada, sapaan, panjang pesan, emoji, dan cara menutup percakapan ini; ' +
        'jika bertentangan dengan aturan di instruksi, aturan instruksi yang berlaku):\n' + config.profile,
      );
    }

    if (config.useAdminExamples && config.maxExamples > 0) {
      const pool = await adminReplies(companyId, agentId, EXAMPLE_POOL);
      if (pool.length) {
        const entries = pool.map(p => ({ title: oneLine(p.question, EXAMPLE_Q_MAX), content: oneLine(p.answer, EXAMPLE_A_MAX) }));
        // Yang paling mirip dulu; sisanya diisi balasan admin terbaru supaya contoh gaya tetap cukup.
        const picked = knowledgeService.rankDetailed(entries, query, config.maxExamples).map(r => r.entry);
        for (const e of entries) {
          if (picked.length >= config.maxExamples) break;
          if (!picked.includes(e)) picked.push(e);
        }
        parts.push(
          'CONTOH BALASAN ADMIN MANUSIA. Tiru GAYA-nya (nada, sapaan, panjang, emoji, susunan kalimat) supaya balasanmu terasa ditulis admin yang sama. ' +
          'JANGAN menyalin fakta dari contoh (harga, jadwal, nama, nomor, link); fakta wajib dari instruksi & pengetahuan karena contoh bisa sudah kedaluwarsa.\n' +
          picked.map((p, i) => `Contoh ${i + 1}\nPelanggan: ${p.title}\nAdmin: ${p.content}`).join('\n\n'),
        );
      }
    }
    return parts.join('\n\n');
  }

  /** B: susun usulan profil gaya dari balasan admin. Tidak disimpan otomatis. */
  async analyze(companyId: string, agentId: string) {
    const agent = await prisma.aiAgent.findFirst({
      where: { id: agentId, companyId },
      select: { id: true, provider: true, model: true, apiKey: true },
    });
    if (!agent) throw createError('AI Agent tidak ditemukan', 404);
    const samples = await adminReplies(companyId, agentId, ANALYZE_SAMPLE);
    if (samples.length < ANALYZE_MIN) {
      throw createError(`Balasan admin belum cukup untuk dianalisis (baru ${samples.length}, minimal ${ANALYZE_MIN}). Biarkan admin membalas chat dulu.`, 400);
    }

    const transcript = samples
      .map((s, i) => `#${i + 1}\nPelanggan: ${oneLine(s.question, EXAMPLE_Q_MAX)}\nAdmin: ${oneLine(s.answer, EXAMPLE_A_MAX)}`)
      .join('\n\n');
    const system = [
      'Kamu analis gaya komunikasi customer service.',
      'Dari contoh balasan admin manusia berikut, susun PROFIL GAYA yang bisa dipakai AI untuk menulis persis seperti admin tersebut.',
      'Tulis dalam bahasa Indonesia, berupa poin-poin singkat (maksimal 12 poin), mencakup:',
      '- cara menyapa & memanggil pelanggan (mis. "Kak", "Bapak/Ibu"),',
      '- panjang balasan dan jumlah kalimat per pesan,',
      '- pemakaian emoji (jenis & frekuensi), huruf kapital, tanda baca, singkatan/bahasa gaul,',
      '- tingkat formalitas dan nada,',
      '- pola pembuka, penutup, dan ajakan (call to action),',
      '- frasa khas yang sering dipakai (kutip persis).',
      'JANGAN memasukkan fakta bisnis (harga, jadwal, produk, nomor, link) atau data pelanggan.',
      'Balas HANYA poin-poin profil, tanpa pengantar atau penutup.',
    ].join('\n');

    const result = await aiProviderService.chat(agent.provider, decrypt(agent.apiKey), {
      model: agent.model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: `Contoh balasan admin:\n\n${transcript}` }],
      temperature: 0.3,
      maxTokens: 1200,
    }, { companyId, agentId, source: 'STYLE_PROFILE' });

    const profile = result.text.trim().slice(0, PROFILE_MAX);
    if (!profile) throw createError('AI tidak menghasilkan profil gaya, coba lagi', 502);
    return { profile, sampleCount: samples.length };
  }
}

export const aiStyleService = new AiStyleService();
