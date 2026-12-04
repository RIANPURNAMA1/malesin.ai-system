-- CreateTable: saran Q&A dari balasan admin manusia (perlu persetujuan)
CREATE TABLE `ai_learning_suggestions` (
    `id` VARCHAR(191) NOT NULL,
    `companyId` VARCHAR(191) NOT NULL,
    `aiAgentId` VARCHAR(191) NOT NULL,
    `conversationId` VARCHAR(191) NOT NULL,
    `messageId` VARCHAR(191) NOT NULL,
    `question` TEXT NOT NULL,
    `answer` TEXT NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `knowledgeId` VARCHAR(191) NULL,
    `reviewedById` VARCHAR(191) NULL,
    `reviewedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ai_learning_suggestions_messageId_key`(`messageId`),
    INDEX `ai_learning_suggestions_aiAgentId_status_idx`(`aiAgentId`, `status`),
    INDEX `ai_learning_suggestions_companyId_idx`(`companyId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ai_learning_suggestions` ADD CONSTRAINT `ai_learning_suggestions_aiAgentId_fkey` FOREIGN KEY (`aiAgentId`) REFERENCES `ai_agents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
