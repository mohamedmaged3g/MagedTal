import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type {
  CustomerProfile,
  EstimatorOption,
  EstimatorPricingConfig,
  PortfolioCategory,
  PortfolioItem,
  ProfileCategory,
  ToolId,
  UserQuoteRecord,
  WorkshopOrder,
} from './types.ts';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

function clampString(value: string, maxLen: number): string {
  const trimmed = value.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.slice(0, 128) || `id_${Date.now()}`;
}

export async function signInWithGoogleAccount(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutGoogleAccount(): Promise<void> {
  await signOut(auth);
}

export async function syncUserProfileOnSignIn(
  user: User
): Promise<CustomerProfile> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const safeName = clampString(
    user.displayName || user.email?.split('@')[0] || 'عميل ماجدتال',
    120
  );
  const safeEmail = clampString(user.email || '', 200);
  const safePhoto = clampString(user.photoURL || '', 600);

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!snap.exists()) {
    const newDoc: Record<string, unknown> = {
      uid: user.uid,
      displayName: safeName,
      email: safeEmail,
      ...(safePhoto ? { photoURL: safePhoto } : {}),
      phone: '',
      city: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(ref, newDoc);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    return {
      uid: user.uid,
      displayName: safeName,
      email: safeEmail,
      photoURL: safePhoto || undefined,
      phone: '',
      city: '',
    };
  }

  const data = snap.data() as Partial<CustomerProfile>;
  const nextDisplayName = clampString(data.displayName || safeName, 120);
  const nextPhoto = clampString(safePhoto || data.photoURL || '', 600);

  try {
    await updateDoc(ref, {
      displayName: nextDisplayName,
      ...(nextPhoto ? { photoURL: nextPhoto } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return {
    uid: user.uid,
    displayName: nextDisplayName,
    email: data.email || safeEmail,
    photoURL: nextPhoto || undefined,
    phone: typeof data.phone === 'string' ? data.phone : '',
    city: typeof data.city === 'string' ? data.city : '',
  };
}

export async function updateCustomerProfile(
  uid: string,
  patch: { displayName?: string; phone?: string; city?: string }
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (typeof patch.displayName === 'string' && patch.displayName.trim()) {
    payload.displayName = clampString(patch.displayName, 120);
  }
  if (typeof patch.phone === 'string') {
    payload.phone = clampString(patch.phone, 32);
  }
  if (typeof patch.city === 'string') {
    payload.city = clampString(patch.city, 100);
  }

  try {
    await updateDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveUserQuoteRecord(
  uid: string,
  input: {
    referenceCode: string;
    projectInterest: string;
    profileType: ProfileCategory;
    profileSystem?: string;
    summary: string;
  }
): Promise<void> {
  const quoteId = sanitizeId(`q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const path = `users/${uid}/quotes/${quoteId}`;
  const safeRefCode =
    input.referenceCode
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 32) || 'MT-NEW';
  const safeInterest = clampString(
    input.projectInterest || 'طلب مقايسة',
    160
  );
  const safeSummary = clampString(input.summary || 'طلب مقايسة من الموقع', 1000);
  const safeSystem = input.profileSystem
    ? clampString(input.profileSystem, 120)
    : '';

  const payload: Record<string, unknown> = {
    uid,
    referenceCode: safeRefCode.length >= 3 ? safeRefCode : 'MT-NEW',
    projectInterest: safeInterest || 'طلب مقايسة',
    profileType: input.profileType === 'upvc' ? 'upvc' : 'aluminum',
    ...(safeSystem ? { profileSystem: safeSystem } : {}),
    summary: safeSummary || 'طلب مقايسة من الموقع',
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', uid, 'quotes', quoteId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeUserQuotes(
  uid: string,
  onQuotes: (quotes: UserQuoteRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `users/${uid}/quotes`;
  const q = query(collection(db, 'users', uid, 'quotes'), where('uid', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const list: UserQuoteRecord[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data() as {
          uid?: string;
          referenceCode?: string;
          projectInterest?: string;
          profileType?: ProfileCategory;
          profileSystem?: string;
          summary?: string;
          createdAt?: Timestamp;
        };
        const createdAtMs =
          d.createdAt && typeof d.createdAt.toMillis === 'function'
            ? d.createdAt.toMillis()
            : Date.now();
        return {
          id: docSnap.id,
          uid: d.uid || uid,
          referenceCode: d.referenceCode || 'MT-NEW',
          projectInterest: d.projectInterest || 'طلب مقايسة',
          profileType: d.profileType === 'upvc' ? 'upvc' : 'aluminum',
          profileSystem: d.profileSystem,
          summary: d.summary || '',
          createdAtMs,
        };
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onQuotes(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export const BOOTSTRAPPED_ADMIN_EMAIL = 'mohamedmaged3g@gmail.com';

export function isFirebaseAdminUser(): boolean {
  const user = auth.currentUser;
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL
  );
}

const VALID_TOOL_IDS = new Set<ToolId>([
  'takhseem-pro',
  'kitchen-workshop',
  'kitchen-3d-studio',
  'workshop-manager',
  'shop-manager',
]);

export async function loadPublicPricingFromFirestore(): Promise<EstimatorPricingConfig | null> {
  const path = 'workshop_settings/pricing';
  try {
    const snap = await getDoc(doc(db, 'workshop_settings', 'pricing'));
    if (!snap.exists()) return null;
    const data = snap.data() as {
      items?: EstimatorOption[];
      premiumIncreasePercent?: number;
      updatedAt?: Timestamp;
    };
    if (!Array.isArray(data.items) || data.items.length === 0) return null;
    return {
      items: data.items,
      premiumIncreasePercent:
        typeof data.premiumIncreasePercent === 'number'
          ? data.premiumIncreasePercent
          : 25,
      updatedAt:
        data.updatedAt && typeof data.updatedAt.toDate === 'function'
          ? data.updatedAt.toDate().toISOString()
          : undefined,
    };
  } catch {
    return null;
  }
}

export async function savePricingToFirestore(
  config: EstimatorPricingConfig
): Promise<void> {
  if (!isFirebaseAdminUser()) return;
  const path = 'workshop_settings/pricing';
  const ref = doc(db, 'workshop_settings', 'pricing');

  const safeItems = config.items.slice(0, 20).map((item, idx) => {
    const minRate = Math.max(0, Math.round(Number(item.minRate) || 0));
    const maxRate = Math.max(minRate, Math.round(Number(item.maxRate) || minRate));
    const minQty = Math.max(1, Math.round(Number(item.minQty) || 1));
    const maxQty = Math.max(minQty, Math.round(Number(item.maxQty) || 40));
    const defaultQty = Math.min(
      maxQty,
      Math.max(minQty, Math.round(Number(item.defaultQty) || minQty))
    );
    return {
      id: clampString(item.id || `type_${idx + 1}`, 64) || `type_${idx + 1}`,
      label: clampString(item.label || `نوع ${idx + 1}`, 160) || `نوع ${idx + 1}`,
      formInterest: clampString(item.formInterest || item.label || 'مطبخ', 160),
      unitLabel: clampString(item.unitLabel || 'المساحة بالمتر المربع (م²)', 160),
      minRate,
      maxRate,
      defaultQty,
      minQty,
      maxQty,
    };
  });

  if (safeItems.length === 0) return;

  const payload = {
    settingId: 'pricing',
    premiumIncreasePercent: Math.min(
      200,
      Math.max(0, Math.round(Number(config.premiumIncreasePercent) || 0))
    ),
    items: safeItems,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

function buildOrderFirestoreFields(
  order: WorkshopOrder
): Record<string, unknown> {
  const safeId = sanitizeId(order.id);
  const safeCode =
    (order.code || 'ORD-1001')
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 32) || 'ORD-1001';
  const safeSource =
    order.source === 'facebook' ||
    order.source === 'shop' ||
    order.source === 'direct'
      ? order.source
      : 'direct';
  const safeProfileType: ProfileCategory =
    order.profileType === 'upvc' ? 'upvc' : 'aluminum';
  const safeStage =
    order.stage === 'design_3d' ||
    order.stage === 'takhseem' ||
    order.stage === 'costing' ||
    order.stage === 'fabrication' ||
    order.stage === 'delivery'
      ? order.stage
      : 'design_3d';
  const safeToolId: ToolId = VALID_TOOL_IDS.has(order.activeToolId)
    ? order.activeToolId
    : 'kitchen-3d-studio';

  const base: Record<string, unknown> = {
    id: safeId,
    code: safeCode.length >= 2 ? safeCode : 'ORD-1001',
    clientName: clampString(order.clientName || 'عميل', 160) || 'عميل',
    clientPhone: clampString(order.clientPhone || '', 40),
    source: safeSource,
    profileType: safeProfileType,
    projectType:
      clampString(order.projectType || 'مطبخ ألومنيوم', 160) || 'مطبخ ألومنيوم',
    stage: safeStage,
    dimensionsNote: clampString(order.dimensionsNote || '', 1000),
    totalCost: Math.min(100000000, Math.max(0, Number(order.totalCost) || 0)),
    paidDeposit: Math.min(
      100000000,
      Math.max(0, Number(order.paidDeposit) || 0)
    ),
    activeToolId: safeToolId,
    createdAtIso: clampString(order.createdAt || new Date().toISOString(), 40),
    updatedAtIso: clampString(order.updatedAt || new Date().toISOString(), 40),
  };

  if (order.profileSystem && order.profileSystem.trim()) {
    base.profileSystem = clampString(order.profileSystem, 120);
  }
  if (order.linkedInquiryId && order.linkedInquiryId.trim()) {
    base.linkedInquiryId = sanitizeId(order.linkedInquiryId);
  }
  return base;
}

export async function saveWorkshopOrderToFirestore(
  order: WorkshopOrder
): Promise<void> {
  if (!isFirebaseAdminUser()) return;
  const safeId = sanitizeId(order.id);
  const path = `workshop_orders/${safeId}`;
  const ref = doc(db, 'workshop_orders', safeId);
  const fields = buildOrderFirestoreFields({ ...order, id: safeId });

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteWorkshopOrderFromFirestore(
  orderId: string
): Promise<void> {
  if (!isFirebaseAdminUser()) return;
  const safeId = sanitizeId(orderId);
  const path = `workshop_orders/${safeId}`;
  try {
    await deleteDoc(doc(db, 'workshop_orders', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadWorkshopOrdersFromFirestore(): Promise<WorkshopOrder[]> {
  if (!isFirebaseAdminUser()) return [];
  const path = 'workshop_orders';
  try {
    const snap = await getDocs(
      query(collection(db, 'workshop_orders'), limit(200))
    );
    const orders: WorkshopOrder[] = snap.docs.map((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      const rawToolId =
        typeof d.activeToolId === 'string' &&
        VALID_TOOL_IDS.has(d.activeToolId as ToolId)
          ? (d.activeToolId as ToolId)
          : 'kitchen-3d-studio';
      return {
        id: String(d.id || docSnap.id),
        code: String(d.code || 'ORD-1001'),
        clientName: String(d.clientName || ''),
        clientPhone: String(d.clientPhone || ''),
        source:
          d.source === 'facebook' || d.source === 'shop' || d.source === 'direct'
            ? d.source
            : 'direct',
        profileType: d.profileType === 'upvc' ? 'upvc' : 'aluminum',
        ...(typeof d.profileSystem === 'string' && d.profileSystem
          ? { profileSystem: d.profileSystem }
          : {}),
        projectType: String(d.projectType || ''),
        stage:
          d.stage === 'design_3d' ||
          d.stage === 'takhseem' ||
          d.stage === 'costing' ||
          d.stage === 'fabrication' ||
          d.stage === 'delivery'
            ? d.stage
            : 'design_3d',
        dimensionsNote: String(d.dimensionsNote || ''),
        totalCost: Number(d.totalCost) || 0,
        paidDeposit: Number(d.paidDeposit) || 0,
        activeToolId: rawToolId,
        ...(typeof d.linkedInquiryId === 'string' && d.linkedInquiryId
          ? { linkedInquiryId: d.linkedInquiryId }
          : {}),
        createdAt: String(d.createdAtIso || new Date().toISOString()),
        updatedAt: String(d.updatedAtIso || new Date().toISOString()),
      };
    });
    orders.sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    return orders;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function loadPublicPortfolioFromFirestore(): Promise<PortfolioItem[] | null> {
  try {
    const snap = await getDocs(query(collection(db, 'portfolio_items'), limit(50)));
    if (snap.empty) return null;
    const items: PortfolioItem[] = snap.docs
      .map((docSnap) => {
        const d = docSnap.data() as Record<string, unknown>;
        const rawFilter = d.filter;
        const filter: PortfolioCategory =
          rawFilter === 'kitchens' || rawFilter === 'windows' || rawFilter === 'facades'
            ? rawFilter
            : 'kitchens';
        const image = typeof d.image === 'string' ? d.image : '';
        const title = typeof d.title === 'string' ? d.title : '';
        if (!title || !image) return null;
        return {
          id: String(d.id || docSnap.id),
          filter,
          title,
          category: String(d.category || 'أعمال ماجدتال'),
          formInterest: String(d.formInterest || d.category || title),
          specs: String(d.specs || ''),
          details: String(d.details || ''),
          image,
          alt: String(d.alt || title),
          updatedAt: typeof d.updatedAtIso === 'string' ? d.updatedAtIso : undefined,
        } as PortfolioItem;
      })
      .filter((x): x is PortfolioItem => x !== null);
    items.sort(
      (a, b) =>
        new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
    );
    return items.length > 0 ? items : null;
  } catch {
    return null;
  }
}

export async function savePortfolioItemToFirestore(
  item: PortfolioItem
): Promise<void> {
  if (!isFirebaseAdminUser()) return;
  // Never store base64 image blobs in Firestore documents; sync URL/asset-backed items only.
  if (item.image.startsWith('data:') || item.image.length > 1000) return;
  const safeId = sanitizeId(item.id);
  const path = `portfolio_items/${safeId}`;
  const ref = doc(db, 'portfolio_items', safeId);
  const fields = {
    id: safeId,
    filter: item.filter,
    title: clampString(item.title, 140) || 'مشروع ماجدتال',
    category: clampString(item.category, 80) || 'أعمال الورشة',
    formInterest: clampString(item.formInterest || item.category, 120) || 'أعمال الورشة',
    specs: clampString(item.specs || '', 200),
    details: clampString(item.details || '', 600),
    image: clampString(item.image, 1000),
    alt: clampString(item.alt || item.title, 160) || 'مشروع ماجدتال',
    updatedAtIso: clampString(item.updatedAt || new Date().toISOString(), 40),
  };

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePortfolioItemFromFirestore(
  itemId: string
): Promise<void> {
  if (!isFirebaseAdminUser()) return;
  const safeId = sanitizeId(itemId);
  const path = `portfolio_items/${safeId}`;
  try {
    await deleteDoc(doc(db, 'portfolio_items', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

