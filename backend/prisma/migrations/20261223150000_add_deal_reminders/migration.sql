CREATE TABLE `deal_reminders` (
  `id` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `dealId` VARCHAR(191) NOT NULL,
  `createdById` VARCHAR(191) NOT NULL,
  `note` VARCHAR(500) NULL,
  `dueAt` DATETIME(3) NOT NULL,
  `notifiedAt` DATETIME(3) NULL,
  `doneAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `deal_reminders_dealId_doneAt_idx`(`dealId`, `doneAt`),
  INDEX `deal_reminders_doneAt_notifiedAt_dueAt_idx`(`doneAt`, `notifiedAt`, `dueAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `deal_reminders` ADD CONSTRAINT `deal_reminders_dealId_fkey` FOREIGN KEY (`dealId`) REFERENCES `deals`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
