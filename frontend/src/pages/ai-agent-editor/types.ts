import { AiProvider, AiMediaAttachment, AiAdditionalInstruction, AiFollowUpMode } from '../../types';

export type DelayUnit = 'minutes' | 'hours' | 'days';

/** Langkah follow-up di form: jeda disimpan sebagai angka + satuan supaya mudah diedit. */
export interface FollowUpStepForm {
  id: string;
  delayValue: number | '';
  delayUnit: DelayUnit;
  mode: AiFollowUpMode;
  message: string;
}

/** Aturan routing di form: kata kunci diedit sebagai teks dipisah koma. */
export interface RoutingRuleForm {
  id: string;
  name: string;
  enabled: boolean;
  keywordsText: string;
  assignUserId: string;
  labelId: string;
  stageId: string;
  replyMessage: string;
  stopAi: boolean;
}

export interface RoutingForm {
  rules: RoutingRuleForm[];
  escalation: {
    enabled: boolean;
    keywordsText: string;
    onAiUnsure: boolean;
    handoffMessage: string;
    assignUserId: string;
    labelId: string;
  };
  limits: { blockedText: string; maxAiReplies: number };
}

export interface FollowUpForm {
  enabled: boolean;
  sendStartHour: number;
  sendEndHour: number;
  steps: FollowUpStepForm[];
}

export type Tab = 'behavior' | 'knowledge' | 'routing' | 'config' | 'followup' | 'schedule' | 'tokens' | 'integration' | 'orchestration' | 'evaluation' | 'test';

export interface ImageDraft {
  file: File;
  preview: string;
}

export interface PendingKnowledge {
  title: string;
  content: string;
  images: ImageDraft[];
}

export type KbSource = 'text' | 'web' | 'file' | 'qa' | 'product';

export interface FormState {
  name: string;
  description: string;
  provider: AiProvider;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  welcomeMessage: string;
  communicationStyle: string;
  conversationFlow: string;
  communicationRules: string;
  additionalInstructions: AiAdditionalInstruction[];
  followUp: FollowUpForm;
  routing: RoutingForm;
  version: number;
  isActive: boolean;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
  usedKnowledge?: string[];
  usedMedia?: string[];
  attachments?: AiMediaAttachment[];
  /** Balasan baru: tampilkan dengan efek ketik. */
  animate?: boolean;
  /** Balasan gagal (pesan error provider). */
  error?: boolean;
}


