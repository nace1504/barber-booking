// T012: authorize() against matrix D1 (spec F1 "Ma trận quyền", FR-016 (1)-(4), FR-003 (3),
// G-11, TM-04). Expectations are written by hand from the spec, not derived from ACTION_RULES.
import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import { ACTION_RULES, authorize, requireActor } from '../../../src/server/auth/authorize';
import { AppError, type ErrorCode } from '../../../src/server/errors';

const B1 = '11111111-1111-4111-8111-111111111111';
const B2 = '22222222-2222-4222-8222-222222222222';

const owner: Actor = { userId: 'u-owner', displayName: 'Chủ', role: 'owner', locationId: null };
const managerB1: Actor = { userId: 'u-m1', displayName: 'QL 1', role: 'manager', locationId: B1 };
const managerB2: Actor = { userId: 'u-m2', displayName: 'QL 2', role: 'manager', locationId: B2 };

/** D1 rows "Có / Không / Không": brand owner only. */
const OWNER_ONLY = [
  'createLocation',
  'updateLocation',
  'setLocationActive',
  'deleteLocation',
  'createService',
  'updateService',
  'setServiceActive',
  'deleteService',
  'listServiceAudit',
];
/** D1 row "Xem danh sách dịch vụ toàn chuỗi": owner and any manager (G-11). */
const STAFF_CHAIN_WIDE = ['listServices'];
/** D1 rows "Có, mọi cơ sở / Có, cơ sở mình". */
const OWN_LOCATION = [
  'createBarber',
  'renameBarber',
  'setBarberActive',
  'deleteBarber',
  'setBarberServices',
  'setOpeningHours',
  'saveTemplateDay',
  'saveException',
  'deleteException',
  'addLocationClosure',
  'updateLocationClosure',
  'deleteLocationClosure',
  'addBarberTimeOff',
  'updateBarberTimeOff',
  'deleteBarberTimeOff',
  'listLocations',
  'getLocation',
  'listBarbers',
  'getBarber',
  'getWeekSchedule',
];

function outcome(actor: Actor | null, action: string, target: string | null): ErrorCode | 'ok' {
  try {
    authorize(actor, action, target);
    return 'ok';
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    return (error as AppError).code;
  }
}

describe('authorize (D1)', () => {
  it('D1 the action table covers exactly the hand-written matrix', () => {
    expect(Object.keys(ACTION_RULES).sort()).toEqual(
      [...OWNER_ONLY, ...STAFF_CHAIN_WIDE, ...OWN_LOCATION].sort(),
    );
  });

  it('D1 every cell × {owner, manager of B1, manager of B2, not signed in} on a target in B1', () => {
    const expected = (action: string): Record<string, ErrorCode | 'ok'> => {
      if (OWNER_ONLY.includes(action))
        return { owner: 'ok', m1: 'FORBIDDEN', m2: 'FORBIDDEN', none: 'UNAUTHENTICATED' };
      if (STAFF_CHAIN_WIDE.includes(action))
        return { owner: 'ok', m1: 'ok', m2: 'ok', none: 'UNAUTHENTICATED' };
      return { owner: 'ok', m1: 'ok', m2: 'FORBIDDEN', none: 'UNAUTHENTICATED' };
    };
    for (const action of [...OWNER_ONLY, ...STAFF_CHAIN_WIDE, ...OWN_LOCATION]) {
      // Services are chain-wide (target null); everything else targets B1.
      const target = OWNER_ONLY.includes(action) && action.includes('Service') ? null : B1;
      expect(
        {
          owner: outcome(owner, action, target),
          m1: outcome(managerB1, action, target),
          m2: outcome(managerB2, action, target),
          none: outcome(null, action, target),
        },
        action,
      ).toEqual(expected(action));
    }
  });

  it('FR-016 (2) manager cannot create/update/deactivate/delete location or service', () => {
    for (const action of OWNER_ONLY.filter((a) => a !== 'listServiceAudit')) {
      for (const target of [B1, B2, null]) {
        expect(outcome(managerB1, action, target), `${action} ${target}`).toBe('FORBIDDEN');
      }
    }
  });

  it('FR-016 (1) manager of B1 forbidden on B2 for barber/assignment/hours/shift/closure', () => {
    for (const action of OWN_LOCATION) {
      expect(outcome(managerB1, action, B2), action).toBe('FORBIDDEN');
      expect(outcome(managerB1, action, B1), action).toBe('ok');
      // Comparison ignores UUID letter case (ids from the database are lowercase).
      expect(outcome(managerB1, action, B1.toUpperCase()), action).toBe('ok');
      // A manager never gets "all locations".
      expect(outcome(managerB1, action, null), action).toBe('FORBIDDEN');
    }
  });

  it('FR-016 (3) null actor → UNAUTHENTICATED', () => {
    for (const action of [...OWNER_ONLY, ...STAFF_CHAIN_WIDE, ...OWN_LOCATION, 'unknownAction']) {
      expect(outcome(null, action, B1), action).toBe('UNAUTHENTICATED');
    }
    expect(() => requireActor(null)).toThrow(AppError);
    expect(() => requireActor(undefined)).toThrow('Vui lòng đăng nhập');
    expect(requireActor(owner)).toBe(owner);
  });

  it('FR-016 (4) owner allowed on B1 and B2', () => {
    for (const action of [...OWNER_ONLY, ...STAFF_CHAIN_WIDE, ...OWN_LOCATION]) {
      for (const target of [B1, B2, null]) {
        expect(outcome(owner, action, target), `${action} ${target}`).toBe('ok');
      }
    }
  });

  it('FR-003 (3) only owner reads service audit', () => {
    expect(outcome(owner, 'listServiceAudit', null)).toBe('ok');
    expect(outcome(managerB1, 'listServiceAudit', null)).toBe('FORBIDDEN');
    expect(outcome(managerB1, 'listServiceAudit', B1)).toBe('FORBIDDEN');
  });

  it('G-11 manager may list all services', () => {
    expect(outcome(managerB1, 'listServices', null)).toBe('ok');
    expect(outcome(managerB2, 'listServices', null)).toBe('ok');
  });

  it('TM-04 unknown action denied', () => {
    for (const action of [
      'unknownAction',
      '',
      'toString',
      'constructor',
      '__proto__',
      'hasOwnProperty',
    ]) {
      expect(outcome(owner, action, B1), action).toBe('FORBIDDEN');
      expect(outcome(managerB1, action, B1), action).toBe('FORBIDDEN');
    }
  });

  it('manager with null locationId denied', () => {
    const broken: Actor = { ...managerB1, locationId: null };
    for (const action of [...STAFF_CHAIN_WIDE, ...OWN_LOCATION]) {
      expect(outcome(broken, action, B1), action).toBe('FORBIDDEN');
      expect(outcome(broken, action, null), action).toBe('FORBIDDEN');
    }
    // A role outside the type (corrupted session) is denied too.
    const strange = { ...owner, role: 'admin' } as unknown as Actor;
    expect(outcome(strange, 'listServices', null)).toBe('FORBIDDEN');
  });

  it('FORBIDDEN carries the plan message and status 403', () => {
    let error: unknown;
    try {
      authorize(managerB1, 'createLocation', null);
    } catch (e) {
      error = e;
    }
    expect((error as AppError).toResult()).toEqual({
      ok: false,
      code: 'FORBIDDEN',
      status: 403,
      message: 'Bạn không có quyền thực hiện thao tác này',
    });
  });
});
