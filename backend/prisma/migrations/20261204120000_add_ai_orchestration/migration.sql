-- AlterTable: konfigurasi orkestrasi multi-agent per AI Agent
ALTER TABLE `ai_agents` ADD COLUMN `orchestrationConfig` JSON NULL;
