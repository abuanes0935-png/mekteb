import assert from 'node:assert/strict';
import test from 'node:test';
import {
  consumeSupportWatchTicket,
  issueSupportWatchTicket,
  type SupportWatchTicketStore,
} from './supportWatchTicket.ts';

test('support watch tickets are short-lived and can be consumed only once', () => {
  const store: SupportWatchTicketStore = new Map();
  assert.equal(issueSupportWatchTicket(store, 'opaque-ticket', 'student-1', 1000, 60_000), true);
  assert.equal(consumeSupportWatchTicket(store, 'opaque-ticket', 2000), 'student-1');
  assert.equal(consumeSupportWatchTicket(store, 'opaque-ticket', 2001), null);
});

test('expired tickets are rejected and removed', () => {
  const store: SupportWatchTicketStore = new Map();
  issueSupportWatchTicket(store, 'expired-ticket', 'student-1', 1000, 100);
  assert.equal(consumeSupportWatchTicket(store, 'expired-ticket', 1100), null);
  assert.equal(store.has('expired-ticket'), false);
});

test('issuance prunes expired entries and refuses a full store', () => {
  const store: SupportWatchTicketStore = new Map();
  issueSupportWatchTicket(store, 'old', 'student-1', 0, 1);
  assert.equal(issueSupportWatchTicket(store, 'new', 'student-2', 100, 1000, 1), true);
  assert.equal(issueSupportWatchTicket(store, 'overflow', 'student-3', 101, 1000, 1), false);
});
