-- Runs once when the local Postgres volume is first created. DEV ONLY.
-- Runtime role: no superuser, no BYPASSRLS. Grants and RLS come from Prisma migrations.
CREATE ROLE nexora_app LOGIN PASSWORD 'nexora_app_dev' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE DATABASE nexora_test OWNER nexora;
