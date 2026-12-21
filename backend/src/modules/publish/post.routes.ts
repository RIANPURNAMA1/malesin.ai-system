import { Router } from 'express';
import { PostController } from './post.controller';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { postMediaUpload, postMediaResult } from './post-media.upload';
import { listMusic, createMusic, deleteMusic, musicUploadMiddleware, mixMusicHandler, reelFromPhotosHandler, catalogSearchHandler, catalogImportHandler } from './post-media.process';

const router = Router();
const ctrl = new PostController();

router.use(authenticate);
router.post('/media', authorize('OWNER', 'ADMIN'), postMediaUpload, postMediaResult);
router.post('/media/mix', authorize('OWNER', 'ADMIN'), mixMusicHandler);
router.post('/media/reel', authorize('OWNER', 'ADMIN'), reelFromPhotosHandler);
router.get('/music', listMusic);
router.get('/music/catalog', catalogSearchHandler);
router.post('/music/catalog/import', authorize('OWNER', 'ADMIN'), catalogImportHandler);
router.post('/music', authorize('OWNER', 'ADMIN'), musicUploadMiddleware, createMusic);
router.delete('/music/:id', authorize('OWNER', 'ADMIN'), deleteMusic);
router.get('/', ctrl.findAll.bind(ctrl));
router.get('/:id', ctrl.findById.bind(ctrl));
router.post('/', authorize('OWNER', 'ADMIN'), ctrl.create.bind(ctrl));
router.put('/:id', authorize('OWNER', 'ADMIN'), ctrl.update.bind(ctrl));
router.delete('/:id', authorize('OWNER', 'ADMIN'), ctrl.delete.bind(ctrl));
router.post('/:id/publish', authorize('OWNER', 'ADMIN'), ctrl.publishNow.bind(ctrl));

export default router;
