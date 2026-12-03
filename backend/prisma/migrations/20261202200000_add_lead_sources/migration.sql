-- CreateTable: sumber lead berbasis kata kunci
CREATE TABLE `lead_sources` (
    `id` VARCHAR(191) NOT NULL,
    `companyId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `keyword` VARCHAR(191) NOT NULL,
    `message` TEXT NOT NULL,
    `phone` VARCHAR(191) NULL,
    `color` VARCHAR(191) NOT NULL DEFAULT '#0e3f96',
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `lead_sources_companyId_keyword_key`(`companyId`, `keyword`),
    INDEX `lead_sources_companyId_idx`(`companyId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AlterTable: sumber lead per kontak
ALTER TABLE `contacts`
    ADD COLUMN `leadSourceId` VARCHAR(191) NULL,
    ADD COLUMN `leadSourceAt` DATETIME(3) NULL;

CREATE INDEX `contacts_leadSourceId_idx` ON `contacts`(`leadSourceId`);

-- AddForeignKey
ALTER TABLE `lead_sources` ADD CONSTRAINT `lead_sources_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `contacts` ADD CONSTRAINT `contacts_leadSourceId_fkey` FOREIGN KEY (`leadSourceId`) REFERENCES `lead_sources`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
