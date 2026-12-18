import assert from 'node:assert/strict';
import test from 'node:test';
import { perms } from './roles.ts';
import type { Role } from './types.ts';

const roles: Role[] = [
  'owner',
  'admin',
  'finance',
  'supervisor',
  'operator',
  'media_officer',
  'qa',
  'ustaz',
  'student',
];

test('only owner and admin may issue, reissue, or revoke staff QR credentials', () => {
  const allowed = new Set<Role>(['owner', 'admin']);

  for (const role of roles) {
    assert.equal(perms.manageStaffAttendance(role), allowed.has(role), role);
  }
});

test('active staff roles may record their own attendance but students may not', () => {
  const allowed = new Set<Role>([
    'owner',
    'admin',
    'finance',
    'supervisor',
    'operator',
    'media_officer',
    'qa',
    'ustaz',
  ]);

  for (const role of roles) {
    assert.equal(perms.recordOwnAttendance(role), allowed.has(role), role);
  }
});
