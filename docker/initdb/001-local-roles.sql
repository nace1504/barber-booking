-- Runs once, when the local container's data volume is first created (T004).
-- Creates the development database and the two application roles with the throwaway local
-- password `local-dev-only` (not a secret; matches LOCAL_DEFAULT_URLS in src/server/db/config.ts).
-- Table privileges for app_runtime are granted by migrations (T007). Real environments create
-- these roles themselves (see migrations/README.md).
CREATE ROLE app_migrator LOGIN PASSWORD 'local-dev-only';
CREATE ROLE app_runtime LOGIN PASSWORD 'local-dev-only';
CREATE DATABASE barber_dev OWNER app_migrator;
