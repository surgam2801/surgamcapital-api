CREATE TYPE "public"."risk_profiles_composure" AS ENUM('PASSED', 'NOT_PASSED', 'UNTESTED');--> statement-breakpoint
ALTER TYPE "public"."risk_questions_section" ADD VALUE 'COMPOSURE';--> statement-breakpoint
ALTER TABLE "risk_model_portfolios" ADD COLUMN "without_composure" "risk_model_portfolios_portfolio";--> statement-breakpoint
ALTER TABLE "risk_profiles" ADD COLUMN "composure_score" integer;--> statement-breakpoint
ALTER TABLE "risk_profiles" ADD COLUMN "composure" "risk_profiles_composure";--> statement-breakpoint
ALTER TABLE "risk_profiles" ADD COLUMN "say_do_gap" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "risk_questions" ADD COLUMN "pass_min_points" integer;