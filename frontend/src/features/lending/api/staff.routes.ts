import { staffRoute } from './lending-route';

/**
 * Which provider, branches and districts a staff account works for → NestJS
 * /lending/staff-scopes (part of managing users).
 */

export const listStaffScopes = staffRoute('GET /lending/staff-scopes', 'users:read', {
  query: ['userIds', 'locale'],
});
/** Any signed-in member: their own scope. */
export const myStaffScope = staffRoute('GET /lending/staff-scopes/me', null, { query: ['locale'] });
/** The branches and districts to choose from. */
export const staffUnits = staffRoute('GET /lending/staff-scopes/units', 'users:read', {
  query: ['locale'],
});
export const getStaffScope = staffRoute('GET /lending/staff-scopes/{userId}', 'users:read');
export const setStaffScope = staffRoute('PUT /lending/staff-scopes/{userId}', 'users:update');
export const setStaffUnits = staffRoute('PUT /lending/staff-scopes/{userId}/units', 'users:update');
