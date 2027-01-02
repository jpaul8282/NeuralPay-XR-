# NeuralPay XR Security Specification (`firestore.rules` TDD)

## 1. Data Invariants
1. Every document lives strictly under `/users/{userId}/...` where `userId == request.auth.uid` and `request.auth.token.email_verified == true`.
2. `ownerId` MUST match `request.auth.uid` on create and remain immutable on update.
3. `createdAt` MUST equal `request.time` on create and remain immutable on update; `updatedAt` MUST equal `request.time` on create and update.
4. No shadow/ghost fields are allowed (`keys().hasAll(...) && keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update).
5. All document IDs (`userId`, `docId`, `payoutId`, `orderId`, `execId`, `eventId`) MUST pass `isValidId()` (`^[a-zA-Z0-9_-]+$`, length 1–128).
6. All strings enforce explicit `.size()` bounds matching `firebase-blueprint.json`.
7. `executions` and `auditEvents` are append-only (no client `update` allowed); `auditEvents` deletion requires owner authentication.
8. Payouts, executions, and audit events store masked destinations only (`destinationMasked` / `targetMasked`). Raw IBANs are only stored in the owner-isolated `standingOrders` subcollection needed for cross-device recurring execution.
9. `allow list` rules explicitly enforce `resource.data.ownerId == request.auth.uid` alongside path ownership (`request.auth.uid == userId`).
10. Default-deny catch-all closes all unlisted paths.

## 2. "Dirty Dozen" Attack Payloads
1. **Cross-user read** (`userB` reading `/users/userA/standingOrders/sched-1`) → `PERMISSION_DENIED`.
2. **Unverified email write** (`email_verified: false` creating a payout) → `PERMISSION_DENIED`.
3. **Owner spoofing on create** (`ownerId: "victimUid"` inside `/users/attackerUid/payouts/p1`) → `PERMISSION_DENIED`.
4. **Shadow/ghost field injection** (`isAdmin: true` on `profile/info` create) → `PERMISSION_DENIED`.
5. **Owner reassignment on update** (`ownerId` modified on `standingOrders/sched-1`) → `PERMISSION_DENIED`.
6. **Client-forged timestamp** (`createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`) → `PERMISSION_DENIED`.
7. **Oversized IBAN / Denial-of-Wallet string** (`iban` length 2000 chars) → `PERMISSION_DENIED`.
8. **Malformed document ID** (`orderId: "bad id with spaces/../../"`) → `PERMISSION_DENIED`.
9. **Immutable audit event tampering** (`update` on `/users/{uid}/auditEvents/ev-1`) → `PERMISSION_DENIED`.
10. **Immutable execution history tampering** (`update` on `/users/{uid}/executions/ex-1`) → `PERMISSION_DENIED`.
11. **Invalid enum / value poisoning** (`status: "HACKED"` on payout or `amountEur: -99999` on standing order) → `PERMISSION_DENIED`.
12. **Blanket cross-user list query** (listing `/users/victimUid/auditEvents` without matching `uid`) → `PERMISSION_DENIED`.
