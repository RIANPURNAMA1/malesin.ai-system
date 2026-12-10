-- AlterTable: konfigurasi peniruan gaya admin per AI Agent
ALTER TABLE `ai_agents` ADD COLUMN `styleConfig` JSON NULL;
