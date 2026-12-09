-- 0003_audit_roles (T007): reverts 0003_audit_roles.up.sql. The roles themselves are not
-- created by migrations and are left in place.
REVOKE ALL ON
  location, service, barber, barber_service,
  opening_hours, shift_template, shift_exception, location_closure, barber_time_off
  FROM app_runtime;
DROP TABLE service_audit;
DROP FUNCTION service_audit_block_change();
