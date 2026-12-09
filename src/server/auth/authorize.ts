// Permission check of matrix D1 (spec F1, FR-016, G-11; plan F1 "Giao diện với F2").
// Default deny: an action that is not in ACTION_RULES is forbidden (TM-04). Checked inside the
// service layer, never in middleware (TM-05).
import { AppError } from '../errors';
import type { Actor } from './actor';

/**
 * - `owner`: brand owner only (locations, services, service audit).
 * - `staff`: owner or a manager, chain-wide (G-11: list of all services, to assign to barbers).
 * - `location`: owner on any location; a manager only on their own location.
 */
export type Rule = 'owner' | 'staff' | 'location';

/** Every write and admin read of F1, by service-layer function name (plan "Giao diện"). */
export const ACTION_RULES = {
  // Locations (FR-001, FR-006, FR-007): owner only.
  createLocation: 'owner',
  updateLocation: 'owner',
  setLocationActive: 'owner',
  deleteLocation: 'owner',
  // Services (FR-002, FR-003, FR-006, FR-007) and the service audit (FR-003 (3)): owner only.
  createService: 'owner',
  updateService: 'owner',
  setServiceActive: 'owner',
  deleteService: 'owner',
  listServiceAudit: 'owner',
  // Chain-wide service list (G-11).
  listServices: 'staff',
  // Barbers, assignments, hours, shifts, closures (FR-004, FR-005, FR-008..FR-011).
  createBarber: 'location',
  renameBarber: 'location',
  setBarberActive: 'location',
  deleteBarber: 'location',
  setBarberServices: 'location',
  setOpeningHours: 'location',
  saveTemplateDay: 'location',
  saveException: 'location',
  deleteException: 'location',
  addLocationClosure: 'location',
  updateLocationClosure: 'location',
  deleteLocationClosure: 'location',
  addBarberTimeOff: 'location',
  updateBarberTimeOff: 'location',
  deleteBarberTimeOff: 'location',
  // Admin reads of locations, barbers and schedules: owner all, manager own location (FR-012).
  listLocations: 'location',
  getLocation: 'location',
  listBarbers: 'location',
  getBarber: 'location',
  getWeekSchedule: 'location',
} as const satisfies Record<string, Rule>;

export type Action = keyof typeof ACTION_RULES;

function ruleOf(action: string): Rule | undefined {
  return Object.hasOwn(ACTION_RULES, action)
    ? (ACTION_RULES as Record<string, Rule>)[action]
    : undefined;
}

/** Step 1 of the protocol: no actor → 401 UNAUTHENTICATED. */
export function requireActor(actor: Actor | null | undefined): Actor {
  if (!actor) throw new AppError('UNAUTHENTICATED');
  return actor;
}

/**
 * Throws UNAUTHENTICATED (no actor) or FORBIDDEN; returns when allowed. `targetLocationId` is the
 * location of the target read from the database (never from the client); null for chain-wide
 * targets (services) or "all locations" (owner lists), which a manager is never allowed for a
 * `location` rule.
 *
 * Admin list reads (`listLocations`, `listBarbers`, `getWeekSchedule` of a whole location...):
 * for a manager, pass `actor.locationId` as the target (the list is then limited to that
 * location); pass null ("all locations") only for the owner. Passing null for a manager always
 * gives FORBIDDEN (review G7).
 */
export function authorize(
  actor: Actor | null | undefined,
  action: string,
  targetLocationId: string | null,
): void {
  const who = requireActor(actor);
  const rule = ruleOf(action);
  if (rule === undefined) throw new AppError('FORBIDDEN');
  if (who.role === 'owner') return;
  if (who.role !== 'manager' || !who.locationId) throw new AppError('FORBIDDEN');
  if (rule === 'staff') return;
  if (
    rule === 'location' &&
    targetLocationId !== null &&
    targetLocationId.toLowerCase() === who.locationId.toLowerCase()
  ) {
    return;
  }
  throw new AppError('FORBIDDEN');
}
