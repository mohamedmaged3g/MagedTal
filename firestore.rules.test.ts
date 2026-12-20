// Phase 0 Security Rules Test Matrix (Dirty Dozen Verification Specification)
// Covers /users, /users/{id}/quotes, /admins, /workshop_orders, and /workshop_settings.

export interface RulesTestCase {
  id: number;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: RulesTestCase[] = [
  {
    id: 1,
    name: 'Shadow field isAdmin on UserProfile create',
    path: '/users/userA',
    operation: 'create',
    auth: { uid: 'userA', email: 'usera@example.com', email_verified: true },
    payload: {
      uid: 'userA',
      displayName: 'User A',
      email: 'usera@example.com',
      isAdmin: true,
      createdAt: 'REQUEST_TIME',
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified admin email spoofing on workshop_orders',
    path: '/workshop_orders/ord_1',
    operation: 'get',
    auth: { uid: 'spoof', email: 'mohamedmaged3g@gmail.com', email_verified: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cross-user PII read on /users/{otherUid}',
    path: '/users/userA',
    operation: 'get',
    auth: { uid: 'userB', email: 'userb@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Non-admin read on /workshop_orders',
    path: '/workshop_orders/ord_1',
    operation: 'get',
    auth: { uid: 'userA', email: 'usera@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Non-admin create on /workshop_orders',
    path: '/workshop_orders/ord_99',
    operation: 'create',
    auth: { uid: 'userA', email: 'usera@example.com', email_verified: true },
    payload: { id: 'ord_99', code: 'ORD-999' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Non-admin pricing update on /workshop_settings/pricing',
    path: '/workshop_settings/pricing',
    operation: 'update',
    auth: { uid: 'userA', email: 'usera@example.com', email_verified: true },
    payload: { settingId: 'pricing', premiumIncreasePercent: 0, items: [] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Unbounded items array (>20) on /workshop_settings/pricing',
    path: '/workshop_settings/pricing',
    operation: 'create',
    auth: { uid: 'admin1', email: 'mohamedmaged3g@gmail.com', email_verified: true },
    payload: {
      settingId: 'pricing',
      premiumIncreasePercent: 25,
      items: Array.from({ length: 25 }, (_, i) => ({
        id: `t_${i}`,
        label: 'Test',
        minRate: 100,
        maxRate: 200,
      })),
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'ID poisoning on /workshop_orders path',
    path: '/workshop_orders/invalid$id!with*badchars',
    operation: 'create',
    auth: { uid: 'admin1', email: 'mohamedmaged3g@gmail.com', email_verified: true },
    payload: { id: 'invalid$id!with*badchars' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Client timestamp forgery on /workshop_orders create',
    path: '/workshop_orders/ord_2',
    operation: 'create',
    auth: { uid: 'admin1', email: 'mohamedmaged3g@gmail.com', email_verified: true },
    payload: { id: 'ord_2', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Immutable id mutation on /workshop_orders update',
    path: '/workshop_orders/ord_1',
    operation: 'update',
    auth: { uid: 'admin1', email: 'mohamedmaged3g@gmail.com', email_verified: true },
    payload: { id: 'ord_hijacked' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Invalid stage enum on /workshop_orders create',
    path: '/workshop_orders/ord_3',
    operation: 'create',
    auth: { uid: 'admin1', email: 'mohamedmaged3g@gmail.com', email_verified: true },
    payload: { id: 'ord_3', stage: 'hacked', profileType: 'wood' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Settings collection list scraping',
    path: '/workshop_settings',
    operation: 'list',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
];
