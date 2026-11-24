import { staffRoute } from './lending-route';

/**
 * Which provider a staff account works for → NestJS /lending/staff-scopes (part of managing users).
 */

export const listStaffScopes = staffRoute('GET /lending/staff-scopes', 'users:read', {
  query: ['userIds'],
});
/** Any signed-in member: their own provider scope. */
export const myStaffScope = staffRoute('GET /lending/staff-scopes/me', null);
export const getStaffScope = staffRoute('GET /lending/staff-scopes/{userId}', 'users:read');
export const setStaffScope = staffRoute('PUT /lending/staff-scopes/{userId}', 'users:update');
