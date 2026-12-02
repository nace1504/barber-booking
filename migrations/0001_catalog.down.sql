-- 0001_catalog (T005): drops exactly what 0001_catalog.up.sql created (triggers go with tables).
DROP TABLE barber_service;
DROP TABLE barber;
DROP TABLE service;
DROP TABLE location;
DROP FUNCTION barber_block_location_change();
DROP FUNCTION set_updated_at();
DROP EXTENSION IF EXISTS btree_gist;
