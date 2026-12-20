# MagedTal Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Default Deny**: Any unmatched path is denied for read and write.
2. **Verified Identity**: All authenticated reads/writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **Strict PII Isolation (`/users/{userId}`)**: Customer profiles contain PII (`email`, `phone`, `city`) and are readable/writable strictly by the verified owner (`request.auth.uid == userId`) or a verified admin (`isAdmin()`).
4. **Master Gate on Subcollections (`/users/{userId}/quotes/{quoteId}`)**: Quote records require the parent `/users/{userId}` document to exist with matching `uid`.
5. **Admin-Only Workshop Orders (`/workshop_orders/{orderId}`)**: Orders contain client names and phone numbers; read, list, create, update, and delete are strictly restricted to verified admins (`isAdmin()`), with strict schema, enum, size, and server-timestamp enforcement.
6. **Public-Read / Admin-Write Meter Pricing (`/workshop_settings/pricing`)**: Only the exact document `pricing` is publicly readable (`allow get`) so the website estimator always reflects the manager's latest meter prices; `list` and `delete` are denied; `create`/`update` require verified `isAdmin()` with a bounded `items` array (`1..20`) and server timestamp.
7. **Temporal & Key Integrity**: `createdAt` and `updatedAt` must equal `request.time`; `createdAt` and document IDs are immutable on update; shadow/ghost fields are rejected via `hasOnly`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Shadow Field Injection on Profile Create**: `{ uid, displayName, email, createdAt, updatedAt, isAdmin: true }` -> Blocked by `hasOnly`.
2. **Unverified Admin Email Spoofing**: `auth: { email: 'mohamedmaged3g@gmail.com', email_verified: false }` reading `/workshop_orders/ord_1` -> Blocked by `isVerifiedUser()`.
3. **Cross-User PII Read**: User B reading `/users/userA` -> Blocked by `isOwner(userId) || isAdmin()`.
4. **Non-Admin Workshop Order Read**: Verified customer reading `/workshop_orders/ord_1` -> Blocked by `isAdmin()`.
5. **Non-Admin Workshop Order Create**: Verified customer creating `/workshop_orders/ord_99` -> Blocked by `isAdmin()`.
6. **Non-Admin Pricing Tampering**: Verified customer updating `/workshop_settings/pricing` with `minRate: 0` -> Blocked by `isAdmin()`.
7. **Unbounded Pricing Array (Denial of Wallet)**: Admin writing 25 items into `/workshop_settings/pricing` -> Blocked by `data.items.size() <= 20`.
8. **ID Poisoning on Order Path**: Writing to `/workshop_orders/../../../evil` or 200-char ID -> Blocked by `isValidId(orderId)`.
9. **Client Timestamp Forgery**: Creating `/workshop_orders/ord_1` with backdated `createdAt` != `request.time` -> Blocked by `incoming().createdAt == request.time`.
10. **Immutable Field Mutation**: Updating `/workshop_orders/ord_1` changing `id` or `createdAt` -> Blocked by immutability check.
11. **Invalid Enum Injection**: Creating `/workshop_orders/ord_1` with `stage: "hacked"` or `profileType: "wood"` -> Blocked by enum guard in `isValidWorkshopOrder`.
12. **Settings Collection Scraping**: Unauthenticated `list` query on `/workshop_settings` or reading `/workshop_settings/secrets` -> Blocked by `allow list: if false` and `settingId == 'pricing'`.
