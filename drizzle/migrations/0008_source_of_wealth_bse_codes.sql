-- Source of wealth now follows the eight values BSE accepts. Rows holding a value BSE does not have
-- (SAVINGS, INHERITANCE, INVESTMENT_INCOME) become OTHER, so the column can be narrowed without an error.
ALTER TABLE `investor_exchange_profiles` MODIFY COLUMN `source_of_wealth` enum('SALARY','BUSINESS_INCOME','SAVINGS','INHERITANCE','GIFT','INVESTMENT_INCOME','OTHER','ANCESTRAL_PROPERTY','RENTAL_INCOME','PRIZE_MONEY','ROYALTY') NOT NULL;--> statement-breakpoint
UPDATE `investor_exchange_profiles` SET `source_of_wealth` = 'OTHER' WHERE `source_of_wealth` IN ('SAVINGS','INHERITANCE','INVESTMENT_INCOME');--> statement-breakpoint
ALTER TABLE `investor_exchange_profiles` MODIFY COLUMN `source_of_wealth` enum('SALARY','BUSINESS_INCOME','GIFT','ANCESTRAL_PROPERTY','RENTAL_INCOME','PRIZE_MONEY','ROYALTY','OTHER') NOT NULL;
