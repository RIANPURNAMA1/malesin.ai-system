-- AlterTable: konfigurasi follow-up otomatis AI Agent
ALTER TABLE `ai_agents`
    ADD COLUMN `followUpConfig` JSON NULL;
