-- CreateTable: riwayat versi konfigurasi AI Agent (Evaluasi)
CREATE TABLE `ai_agent_versions` (
    `id` VARCHAR(191) NOT NULL,
    `agentId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `snapshot` JSON NOT NULL,
    `changedFields` JSON NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ai_agent_versions_agentId_version_key`(`agentId`, `version`),
    INDEX `ai_agent_versions_agentId_idx`(`agentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ai_agent_versions` ADD CONSTRAINT `ai_agent_versions_agentId_fkey` FOREIGN KEY (`agentId`) REFERENCES `ai_agents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
