-- Siapa yang membalas TERAKHIR (AI | HUMAN), untuk filter & badge Inbox.
ALTER TABLE `conversations` ADD COLUMN `lastReplyBy` VARCHAR(191) NULL;
CREATE INDEX `conversations_lastReplyBy_idx` ON `conversations`(`lastReplyBy`);

-- Backfill dari pesan keluar terakhir (selain broadcast/sistem).
UPDATE `conversations` c
SET c.`lastReplyBy` = (
    SELECT CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(m.`metadata`, '$.source')) = 'AI' THEN 'AI' ELSE 'HUMAN' END
    FROM `messages` m
    WHERE m.`conversationId` = c.`id`
      AND m.`direction` = 'OUTBOUND'
      AND (JSON_UNQUOTE(JSON_EXTRACT(m.`metadata`, '$.source')) IS NULL
           OR JSON_UNQUOTE(JSON_EXTRACT(m.`metadata`, '$.source')) NOT IN ('BROADCAST', 'SYSTEM'))
    ORDER BY m.`sentAt` DESC
    LIMIT 1
);
