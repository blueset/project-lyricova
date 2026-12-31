-- Like FuriganaMappings, the key is an exact text and reading: か and が, or よ
-- and ょ, are different readings. See 0004 for why the default collation, which
-- treats them as equal, can't be used here.
CREATE TABLE `FuriganaFixes` (
	`text` varchar(128) NOT NULL,
	`engineReading` varchar(128) NOT NULL,
	`reading` varchar(128) NOT NULL,
	`enabled` boolean NOT NULL,
	CONSTRAINT `FuriganaFixes_text_engineReading_reading_pk` PRIMARY KEY(`text`,`engineReading`,`reading`)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
ALTER TABLE `FuriganaMappings` ADD `source` enum('automatic','manual') DEFAULT 'automatic' NOT NULL;
