import { Router, Request, Response } from 'express';
import authRoutes from '../modules/auth/auth.routes';
import channelRoutes from '../modules/channel/channel.routes';
import conversationRoutes from '../modules/conversation/conversation.routes';
import messageRoutes from '../modules/message/message.routes';
import contactRoutes from '../modules/contact/contact.routes';
import labelRoutes from '../modules/label/label.routes';
import analyticsRoutes from '../modules/analytics/analytics.routes';
import userRoutes from '../modules/company/user.routes';
import postRoutes from '../modules/publish/post.routes';
import socialAuthRoutes from '../modules/social-auth/social-auth.routes';
import tiktokAuthRoutes from '../modules/social-auth/tiktok-auth.routes';
import tiktokPublishRoutes from '../modules/social-auth/tiktok-publish.routes';
import whatsAppUnofficialRoutes from '../modules/channel/whatsapp-unofficial.routes';
import aiAgentRoutes from '../modules/ai-agent/ai-agent.routes';
import broadcastRoutes from '../modules/broadcast/broadcast.routes';
import crmRoutes from '../modules/crm/pipeline.routes';
import knowledgeFileRoutes from '../modules/knowledge/knowledge-file.routes';
import leadSourceRoutes from '../modules/lead-source/lead-source.routes';
import automationRoutes from '../modules/automation/automation.routes';
import { handleWebhookGet, handleWebhookPost } from '../modules/webhook/webhook.handler';
import zernioRoutes from '../modules/channel/zernio.routes';
import { handleZernioWebhook } from '../modules/webhook/zernio.handler';
import { handleInstagramWebhookGet, handleInstagramWebhookPost } from '../modules/webhook/instagram.handler';

const router = Router();

router.get('/health', (_req: Request, res: Response) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

router.use('/auth', authRoutes);
router.use('/channels/zernio', zernioRoutes);
router.use('/channels', channelRoutes);
router.use('/conversations', conversationRoutes);
router.use('/conversations/:conversationId/messages', messageRoutes);
router.use('/contacts', contactRoutes);
router.use('/labels', labelRoutes);
router.use('/ai-agents', aiAgentRoutes);
router.use('/knowledge-files', knowledgeFileRoutes);
router.use('/broadcasts', broadcastRoutes);
router.use('/crm', crmRoutes);
router.use('/lead-sources', leadSourceRoutes);
router.use('/automation', automationRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/users', userRoutes);
router.use('/posts', postRoutes);
router.use('/social-auth', socialAuthRoutes);
router.use('/social-auth', tiktokAuthRoutes);
router.use('/social-auth', tiktokPublishRoutes);

// WhatsApp Webhook
router.get('/webhook', handleWebhookGet);
router.post('/webhook', handleWebhookPost);

// Zernio Webhook (WhatsApp resmi via Zernio)
router.post('/webhook/zernio', handleZernioWebhook);

// Instagram Webhook
router.get('/webhook/instagram', handleInstagramWebhookGet);
router.post('/webhook/instagram', handleInstagramWebhookPost);

// WhatsApp Unofficial
router.use('/whatsapp-unofficial', whatsAppUnofficialRoutes);

export default router;
