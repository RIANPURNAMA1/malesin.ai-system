-- Jadwal posting lewat Zernio: simpan id post Zernio & alasan gagal.
ALTER TABLE `posts` ADD COLUMN `zernioPostId` VARCHAR(191) NULL,
    ADD COLUMN `errorMessage` TEXT NULL;

CREATE INDEX `posts_zernioPostId_idx` ON `posts`(`zernioPostId`);
