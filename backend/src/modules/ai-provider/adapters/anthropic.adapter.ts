import axios from 'axios';
import { AiAdapter, AiChatParams, AiChatResult, splitSystemMessage } from './types';

const BASE = 'https://api.anthropic.com/v1';
const VERSION = '2023-06-01';

export const anthropicAdapter: AiAdapter = {
  id: 'ANTHROPIC',

  async listModels(apiKey: string) {
    const res = await axios.get(`${BASE}/models`, {
      headers: { 'x-api-key': apiKey, 'anthropic-version': VERSION },
      timeout: 20000,
    });
    return (res.data?.data ?? []).map((m: any) => m.id as string).sort();
  },

  async chat(apiKey: string, params: AiChatParams): Promise<AiChatResult> {
    const { system, conversation } = splitSystemMessage(params.messages);
    // Bagian system yang tetap ditandai cache_control supaya panggilan berikutnya membaca dari cache.
    const sysMsgs = params.messages.filter(m => m.role === 'system');
    const systemBlocks = sysMsgs.some(m => m.cache)
      ? sysMsgs.map(m => ({ type: 'text', text: m.content, ...(m.cache ? { cache_control: { type: 'ephemeral' } } : {}) }))
      : null;
    const res = await axios.post(
      `${BASE}/messages`,
      {
        model: params.model,
        max_tokens: params.maxTokens ?? 1024,
        temperature: params.temperature ?? 0.7,
        ...(systemBlocks ? { system: systemBlocks } : system ? { system } : {}),
        messages: conversation.map(m => ({
          role: m.role,
          content: m.images?.length
            ? [
                ...m.images.map(i => ({ type: i.mimeType === 'application/pdf' ? 'document' : 'image', source: { type: 'base64', media_type: i.mimeType, data: i.data } })),
                { type: 'text', text: m.content },
              ]
            : m.content,
        })),
      },
      {
        headers: { 'x-api-key': apiKey, 'anthropic-version': VERSION, 'Content-Type': 'application/json' },
        timeout: 60000,
      }
    );
    const text = (res.data?.content ?? [])
      .filter((c: any) => c.type === 'text')
      .map((c: any) => c.text)
      .join('');
    return {
      text,
      usage: (() => {
        const u = res.data?.usage ?? {};
        const read = Number(u.cache_read_input_tokens ?? 0);
        const write = Number(u.cache_creation_input_tokens ?? 0);
        // input_tokens Anthropic TIDAK termasuk token cache, jadi dijumlahkan.
        return { inputTokens: Number(u.input_tokens ?? 0) + read + write, outputTokens: u.output_tokens, cachedTokens: read, cacheWriteTokens: write };
      })(),
    };
  },
};
