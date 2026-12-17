-- Pengaturan Hemat Token per AI agent.
ALTER TABLE `ai_agents` ADD COLUMN `tokenSaverConfig` JSON NULL;
-- Token input yang kena cache provider (lebih murah), untuk estimasi biaya yang akurat.
ALTER TABLE `ai_usage_logs` ADD COLUMN `cachedTokens` INTEGER NOT NULL DEFAULT 0;
