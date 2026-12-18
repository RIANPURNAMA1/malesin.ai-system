import { Router, Response, NextFunction } from 'express';
import prisma from '../../config/database';
import { authenticate } from '../../middlewares/auth.middleware';
import { success } from '../../utils/response';
import { AuthRequest } from '../../types/express.d';
import { normalizeFollowUpConfig } from '../ai-agent/ai-followup.config';
import { normalizeRoutingConfig } from '../ai-agent/ai-routing.config';
import { normalizeScheduleConfig, isWithinSchedule } from '../ai-agent/ai-schedule.service';
import { normalizeTokenSaverConfig } from '../ai-agent/ai-token-saver.config';
import { normalizePaymentProofConfig } from '../crm/payment-proof.config';
import { channelFlags } from '../ai-agent/ai-auto-reply.service';

/** Pusat kontrol otomasi: ringkasan status semua otomasi yang sudah berjalan (hanya baca). */
const router = Router();
router.use(authenticate);

router.get('/overview', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const since = new Date(Date.now() - 24 * 3_600_000);

    const [agents, channels, pipelines, broadcasts, leadSources, usage, stageMoves] = await Promise.all([
      prisma.aiAgent.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } }),
      prisma.channel.findMany({ where: { companyId }, select: { id: true, name: true, type: true, isActive: true, metadata: true } }),
      prisma.pipeline.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } }),
      prisma.broadcast.groupBy({ by: ['status'], where: { companyId }, _count: { _all: true } }),
      prisma.leadSource.findMany({ where: { companyId }, select: { isActive: true } }),
      prisma.aiUsageLog.groupBy({ by: ['source'], where: { companyId, createdAt: { gte: since } }, _count: { _all: true } }),
      prisma.dealActivity.count({ where: { deal: { companyId }, type: 'STAGE', actor: { in: ['SYSTEM', 'AI'] }, createdAt: { gte: since } } }),
    ]);

    const calls = (source: string) => usage.find(u => u.source === source)?._count._all ?? 0;
    const bc = (status: string) => broadcasts.find(b => b.status === status)?._count._all ?? 0;

    return success(res, {
      last24h: {
        aiReplies: calls('AUTO_REPLY'),
        followUps: calls('FOLLOW_UP'),
        pipelineReads: calls('CRM_PIPELINE'),
        stageMoves,
        paymentProofs: calls('PAYMENT_PROOF'),
      },
      agents: agents.map(a => {
        const followUp = normalizeFollowUpConfig(a.followUpConfig);
        const routing = normalizeRoutingConfig(a.routingConfig);
        const schedule = normalizeScheduleConfig(a.scheduleConfig);
        const saver = normalizeTokenSaverConfig(a.tokenSaverConfig);
        const usedBy = channels.filter(c => {
          const f = channelFlags(c.metadata);
          return f.aiEnabled && (f.aiAgentId ? f.aiAgentId === a.id : agents.find(x => x.isActive)?.id === a.id);
        });
        return {
          id: a.id, name: a.name, isActive: a.isActive, provider: a.provider, model: a.model,
          channels: usedBy.map(c => c.name),
          schedule: { enabled: schedule.enabled, activeNow: isWithinSchedule(a.scheduleConfig) },
          followUp: { enabled: followUp.enabled, steps: followUp.steps.length },
          routing: { escalation: routing.escalation.enabled, rules: routing.rules.length },
          tokenSaver: saver.mode,
        };
      }),
      pipelines: pipelines.map(p => ({
        id: p.id, name: p.name, isDefault: p.isDefault, autoMode: p.autoMode,
        autoCreateDeals: p.autoCreateDeals, lostAfterDays: p.lostAfterDays,
        paymentProof: normalizePaymentProofConfig(p.paymentProofConfig).enabled,
      })),
      broadcasts: { running: bc('RUNNING'), scheduled: bc('SCHEDULED'), paused: bc('PAUSED'), draft: bc('DRAFT') },
      leadSources: { active: leadSources.filter(l => l.isActive).length, total: leadSources.length },
      channels: channels.map(c => ({ id: c.id, name: c.name, type: c.type, isActive: c.isActive, aiEnabled: channelFlags(c.metadata).aiEnabled })),
    });
  } catch (err) { next(err); }
});

export default router;
