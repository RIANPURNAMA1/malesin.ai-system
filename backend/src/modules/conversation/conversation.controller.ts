import { Response, NextFunction } from 'express';
import { ConversationService } from './conversation.service';
import { success, paginate } from '../../utils/response';
import { AuthRequest } from '../../types/express.d';
import { setAiPaused } from '../ai-agent/ai-takeover';
import { agentScope, isStaff } from './conversation-access';

const conversationService = new ConversationService();

export class ConversationController {
  async findAll(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { conversations, total, page, limit } = await conversationService.findAll(
        req.user!.companyId,
        { ...req.query, page: Number(req.query.page) || 1, limit: Number(req.query.limit) || 20 },
        isStaff(req.user!.role) ? undefined : agentScope(req.user!.userId),
      );
      paginate(res, conversations, total, page, limit);
    } catch (err) { next(err); }
  }

  async findById(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const data = await conversationService.findById(req.user!.companyId, req.params.id);
      success(res, data);
    } catch (err) { next(err); }
  }

  async updateStatus(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const data = await conversationService.updateStatus(req.user!.companyId, req.params.id, req.body.status, req.user!.userId);
      success(res, data, 'Status updated');
    } catch (err) { next(err); }
  }

  /**
   * Jeda / lanjutkan balasan AI untuk percakapan ini.
   * Body: { paused: boolean, minutes?: number } — minutes > 0 = AI aktif lagi otomatis setelahnya.
   */
  async setAiPaused(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      await conversationService.findById(req.user!.companyId, req.params.id);
      const aiPausedUntil = await setAiPaused(req.params.id, !!req.body.paused, req.body.minutes);
      success(res, { aiPausedUntil }, req.body.paused ? 'AI dijeda' : 'AI diaktifkan');
    } catch (err) { next(err); }
  }

  async assignAgent(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const data = await conversationService.assignAgent(req.user!.companyId, req.params.id, req.body.userId);
      success(res, data, 'Agent assigned');
    } catch (err) { next(err); }
  }

  async markUnread(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      await conversationService.markUnread(req.user!.companyId, req.params.id);
      success(res, null, 'Ditandai belum dibaca');
    } catch (err) { next(err); }
  }

  async addLabel(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const data = await conversationService.addLabel(req.params.id, req.body.labelId);
      success(res, data, 'Label added');
    } catch (err) { next(err); }
  }

  async removeLabel(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      await conversationService.removeLabel(req.params.id, req.params.labelId);
      success(res, null, 'Label removed');
    } catch (err) { next(err); }
  }

  async markRead(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      await conversationService.markRead(req.user!.companyId, req.params.id);
      success(res, null, 'Marked as read');
    } catch (err) { next(err); }
  }
}
