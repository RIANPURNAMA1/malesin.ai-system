import { Router } from 'express';
import { AiAgentController } from './ai-agent.controller';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import knowledgeRoutes from '../knowledge/knowledge.routes';
import mediaRoutes from '../ai-media/ai-media.routes';
import { aiEvaluationService } from './ai-evaluation.service';
import { aiLearningService } from './ai-learning.service';
import { aiStyleService } from './ai-style.service';
import { aiScheduleService } from './ai-schedule.service';
import { aiTokenSaverService } from './ai-token-saver.config';
import { getOrchestration, saveOrchestration } from './ai-orchestration';
import { success } from '../../utils/response';
import { AuthRequest } from '../../types/express.d';

const router = Router();
const ctrl = new AiAgentController();

router.use(authenticate);

// Route spesifik harus di atas '/:id' biar tidak ketangkap sebagai id.
router.get('/providers', ctrl.listProviders.bind(ctrl));
router.post('/models', ctrl.listModels.bind(ctrl));
router.post('/test-connection', ctrl.testConnection.bind(ctrl));
router.post('/test-response', ctrl.testResponse.bind(ctrl));

// Knowledge base (RAG) per agent.
router.use('/:id/knowledge', knowledgeRoutes);

// Media (gambar) per agent — balasan AI.
router.use('/:id/media', mediaRoutes);

// Evaluasi AI: skor kualitas, jawaban yang perlu ditinjau, riwayat versi.
router.get('/:id/evaluation', (req: AuthRequest, res, next) => {
  aiEvaluationService.overview(req.user!.companyId, req.params.id, Number(req.query.days) || 30)
    .then(data => success(res, data)).catch(next);
});
router.get('/:id/versions', (req: AuthRequest, res, next) => {
  aiEvaluationService.versions(req.user!.companyId, req.params.id).then(data => success(res, data)).catch(next);
});
router.get('/:id/evaluation/replies', (req: AuthRequest, res, next) => {
  aiEvaluationService.replies(req.user!.companyId, req.params.id, {
    days: Number(req.query.days) || 30,
    filter: typeof req.query.filter === 'string' ? req.query.filter : undefined,
    search: typeof req.query.search === 'string' ? req.query.search : undefined,
    limit: Number(req.query.limit) || 30,
  }).then(data => success(res, data)).catch(next);
});
// Satu balasan AI (dibuka dari jendela chat untuk dinilai langsung).
router.get('/:id/evaluation/replies/:messageId', (req: AuthRequest, res, next) => {
  aiEvaluationService.reply(req.user!.companyId, req.params.id, req.params.messageId)
    .then(data => success(res, data)).catch(next);
});
// Potongan chat di sekitar satu balasan AI (untuk menilai dengan konteks).
router.get('/:id/evaluation/replies/:messageId/context', (req: AuthRequest, res, next) => {
  aiEvaluationService.context(req.user!.companyId, req.params.id, req.params.messageId)
    .then(data => success(res, data)).catch(next);
});
// Menilai/mengoreksi jawaban AI (koreksi masuk Basis pengetahuan) hanya OWNER/ADMIN.
router.post('/:id/evaluation/review/:messageId', authorize('OWNER', 'ADMIN'), (req: AuthRequest, res, next) => {
  aiEvaluationService.review(req.user!.companyId, req.params.id, req.params.messageId, req.user!.userId, req.body ?? {})
    .then(data => success(res, data, data.knowledgeId ? 'Koreksi disimpan ke Basis pengetahuan' : 'Penilaian disimpan')).catch(next);
});

// Orkestrasi multi-agent (serah terima ke agent lain).
router.get('/:id/orchestration', (req: AuthRequest, res, next) => {
  getOrchestration(req.user!.companyId, req.params.id).then(data => success(res, data)).catch(next);
});
router.put('/:id/orchestration', authorize('OWNER', 'ADMIN'), (req: AuthRequest, res, next) => {
  saveOrchestration(req.user!.companyId, req.params.id, req.body ?? {})
    .then(data => success(res, data, 'Pengaturan orkestrasi disimpan')).catch(next);
});

// Jadwal kerja AI agent: di luar jadwal AI tidak membalas.
router.get('/:id/schedule', (req: AuthRequest, res, next) => {
  aiScheduleService.get(req.user!.companyId, req.params.id).then(data => success(res, data)).catch(next);
});
router.put('/:id/schedule', authorize('OWNER', 'ADMIN'), (req: AuthRequest, res, next) => {
  aiScheduleService.save(req.user!.companyId, req.params.id, req.body ?? {})
    .then(data => success(res, data, 'Jadwal kerja disimpan')).catch(next);
});

// Hemat token: pengaturan penghematan prompt per agent.
router.get('/:id/token-saver', (req: AuthRequest, res, next) => {
  aiTokenSaverService.get(req.user!.companyId, req.params.id).then(data => success(res, data)).catch(next);
});
router.put('/:id/token-saver', authorize('OWNER', 'ADMIN'), (req: AuthRequest, res, next) => {
  aiTokenSaverService.save(req.user!.companyId, req.params.id, req.body ?? {})
    .then(data => success(res, data, 'Pengaturan hemat token disimpan')).catch(next);
});

// Meniru gaya admin: contoh balasan di prompt + profil gaya.
router.get('/:id/style', (req: AuthRequest, res, next) => {
  aiStyleService.get(req.user!.companyId, req.params.id).then(data => success(res, data)).catch(next);
});
router.put('/:id/style', authorize('OWNER', 'ADMIN'), (req: AuthRequest, res, next) => {
  aiStyleService.save(req.user!.companyId, req.params.id, req.body ?? {})
    .then(data => success(res, data, 'Pengaturan gaya admin disimpan')).catch(next);
});
router.post('/:id/style/analyze', authorize('OWNER', 'ADMIN'), (req: AuthRequest, res, next) => {
  aiStyleService.analyze(req.user!.companyId, req.params.id).then(data => success(res, data)).catch(next);
});

// Saran Q&A dari balasan admin manusia (perlu persetujuan sebelum dipakai AI).
router.get('/:id/learning', (req: AuthRequest, res, next) => {
  aiLearningService.list(req.user!.companyId, req.params.id, {
    status: typeof req.query.status === 'string' ? req.query.status : undefined,
    limit: Number(req.query.limit) || 30,
    offset: Number(req.query.offset) || 0,
  }).then(data => success(res, data)).catch(next);
});
router.post('/:id/learning/:suggestionId/approve', authorize('OWNER', 'ADMIN'), (req: AuthRequest, res, next) => {
  aiLearningService.approve(req.user!.companyId, req.params.id, req.params.suggestionId, req.user!.userId, req.body ?? {})
    .then(data => success(res, data, 'Disimpan ke Basis pengetahuan')).catch(next);
});
router.post('/:id/learning/:suggestionId/dismiss', authorize('OWNER', 'ADMIN'), (req: AuthRequest, res, next) => {
  aiLearningService.dismiss(req.user!.companyId, req.params.id, req.params.suggestionId, req.user!.userId)
    .then(data => success(res, data, 'Saran diabaikan')).catch(next);
});

router.get('/', ctrl.findAll.bind(ctrl));
router.get('/:id', ctrl.findById.bind(ctrl));
router.post('/', authorize('OWNER', 'ADMIN'), ctrl.create.bind(ctrl));
router.put('/:id', authorize('OWNER', 'ADMIN'), ctrl.update.bind(ctrl));
router.delete('/:id', authorize('OWNER', 'ADMIN'), ctrl.delete.bind(ctrl));

export default router;
