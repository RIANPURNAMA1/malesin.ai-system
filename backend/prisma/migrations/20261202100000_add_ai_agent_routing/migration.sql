-- AlterTable: aksi AI & routing (aturan routing, eskalasi, batas wewenang AI)
ALTER TABLE `ai_agents`
    ADD COLUMN `routingConfig` JSON NULL;
