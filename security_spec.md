# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Default-Deny Catch-All**: Any path not explicitly matched is denied (`allow read, write: if false`).
2. **Identity Integrity**: Every user-owned document (`/users/{userId}`, `/studyProgress/{userId}`, `/studyEvents/{eventId}`, `/studyPayments/{paymentId}`, `/studyAttempts/{attemptId}`, `/academyRecords/{recordId}`) enforces `uid / userId / ownerUid == request.auth.uid` on creation and immutability on update.
3. **No Privilege Escalation**: Regular users cannot create `/admins/{uid}`, cannot set `role != 'student'` on `/users/{userId}` creation, and cannot mutate `role` during profile updates.
4. **PII Isolation**: Emails and phone numbers are stored only under `/users/{userId}/private/{docId}` with access restricted strictly to `isOwner(userId) || isAdmin()`.
5. **Payment Terminal Locking**: `/studyPayments/{paymentId}` always creates with `status == 'pending'`. Only `isAdmin()` can transition `status` to `'approved'` or `'rejected'`, and once non-pending (`approved` / `rejected`), non-admins cannot update it.
6. **Temporal Integrity**: All `createdAt` fields must equal `request.time` on create and stay unchanged on update; `updatedAt` must equal `request.time` on both create and update.
7. **Strict Keys & Bounded Lengths**: Every string field has `.size()` caps, every list has `.size() <= MAX` and first-element type validation, and all IDs match `^[a-zA-Z0-9_\-]+$`.
8. **Zero Client Query Trust**: Every `allow list` checks `resource.data` ownership or bootstrapped verified admin claim without `get()`/`exists()` inside `allow list`.

## 2. Dirty Dozen Attack Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated read/write** to `/studyProgress/u1` (`request.auth == null`).
2. **Unverified email write** (`email_verified: false`) attempting `/studyProgress/u1` create.
3. **Identity spoofing create** on `/studyProgress/u2` where `request.auth.uid == 'u1'` (`userId: 'u2'`).
4. **Role escalation on registration**: creating `/users/u1` with `{ role: 'admin' }`.
5. **Role escalation on update**: updating `/users/u1` changing `role` from `'student'` to `'owner'`.
6. **Self-admin injection**: creating `/admins/u1` as non-admin user `u1`.
7. **Ghost / shadow field injection**: creating `/studyPayments/pay1` with extra key `isVerified: true` or `bypassFee: true`.
8. **Self-approving payment**: creating `/studyPayments/pay1` with `status: 'approved'` instead of `'pending'`.
9. **Terminal state bypass**: non-admin updating `/studyPayments/pay1` after `status == 'approved'` to alter `amount`.
10. **PII leak attempt**: user `u2` reading `/users/u1/private/info`.
11. **Backdated timestamp injection**: creating `/studyEvents/e1` with client timestamp instead of `request.time`.
12. **Resource poisoning / ID injection**: creating `/academyRecords/../../../bad` or injecting >1MB string in `summary`.
