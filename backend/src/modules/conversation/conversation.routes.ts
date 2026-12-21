import { Router } from 'express';
import { ConversationController } from './conversation.controller';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { requireConversationAccess } from './conversation-access';
import manageRoutes from './conversation-manage';
import { setConversationAgent } from '../ai-agent/ai-orchestration';
import { success } from '../../utils/response';
import { AuthRequest } from '../../types/express.d';

const router = Router();
const ctrl = new ConversationController();

router.use(authenticate);
router.get('/', ctrl.findAll.bind(ctrl));
// Halaman Conversations (supervisor) — harus sebelum '/:id'.
router.use('/manage', manageRoutes);
router.use('/:id', requireConversationAccess);
router.get('/:id', ctrl.findById.bind(ctrl));
router.patch('/:id/status', ctrl.updateStatus.bind(ctrl));
router.post('/:id/assign', authorize('OWNER', 'ADMIN'), ctrl.assignAgent.bind(ctrl));
router.post('/:id/ai', ctrl.setAiPaused.bind(ctrl));
// Ganti AI agent yang menangani percakapan. Body: { agentId: string | null } (null = agent utama kanal).
router.post('/:id/ai-agent', (req: AuthRequest, res, next) => {
  const agentId = typeof req.body?.agentId === 'string' && req.body.agentId ? req.body.agentId : null;
  setConversationAgent(req.user!.companyId, req.params.id, agentId)
    .then(data => success(res, { aiOrchestration: data }, 'AI agent percakapan diubah')).catch(next);
});
router.post('/:id/labels', ctrl.addLabel.bind(ctrl));
router.delete('/:id/labels/:labelId', ctrl.removeLabel.bind(ctrl));
router.post('/:id/read', ctrl.markRead.bind(ctrl));
router.post('/:id/unread', ctrl.markUnread.bind(ctrl));

export default router;
