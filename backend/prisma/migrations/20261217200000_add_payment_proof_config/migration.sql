-- Verifikasi bukti pembayaran (AI baca gambar -> saran closing) per pipeline.
ALTER TABLE `pipelines` ADD COLUMN `paymentProofConfig` JSON NULL;
