import { onAuthStateChanged } from 'firebase/auth';
import { useCallback, useEffect, useState } from 'react';
import { AdminLoginModal } from './components/AdminLoginModal.tsx';
import { CustomerAccountModal } from './components/CustomerAccountModal.tsx';
import { FacebookInboxView } from './components/FacebookInboxView.tsx';
import { MetaBusinessView } from './components/MetaBusinessView.tsx';
import { OrderModal } from './components/OrderModal.tsx';
import { OrdersView } from './components/OrdersView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { PortfolioManagerView } from './components/PortfolioManagerView.tsx';
import { PricingSettingsView } from './components/PricingSettingsView.tsx';
import { OfflineIndicator } from './components/PWAInstallButton.tsx';
import { SecuritySettingsView } from './components/SecuritySettingsView.tsx';
import { Sidebar, type ActiveTab } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { WebsiteView } from './components/WebsiteView.tsx';
import { WorkspaceView } from './components/WorkspaceView.tsx';
import {
  DEFAULT_ESTIMATOR_PRICING,
  DEFAULT_PORTFOLIO_ITEMS,
  ORDER_STAGES,
} from './data/tools.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  auth,
  deletePortfolioItemFromFirestore,
  deleteWorkshopOrderFromFirestore,
  isFirebaseAdminUser,
  loadPublicPortfolioFromFirestore,
  loadPublicPricingFromFirestore,
  loadWorkshopOrdersFromFirestore,
  savePortfolioItemToFirestore,
  savePricingToFirestore,
  saveUserQuoteRecord,
  saveWorkshopOrderToFirestore,
  signInWithGoogleAccount,
  signOutGoogleAccount,
  subscribeUserQuotes,
  syncUserProfileOnSignIn,
  updateCustomerProfile,
} from './firebase.ts';
import type {
  AuthSessionStatus,
  CustomerProfile,
  EstimatorPricingConfig,
  FacebookInquiry,
  FacebookStatusResponse,
  FacebookSyncErrorInfo,
  OrderSource,
  OrderStage,
  PortfolioCategory,
  PortfolioItem,
  ProfileCategory,
  ToolId,
  UserQuoteRecord,
  WorkshopOrder,
} from './types.ts';

const TOKEN_STORAGE_KEY = 'alm_admin_token_v1';

export default function App() {
  const [appMode, setAppMode] = useState<'website' | 'dashboard'>('website');
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [activeToolId, setActiveToolId] = useState<ToolId>('kitchen-3d-studio');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light'
  );

  const [authToken, setAuthToken] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [authStatus, setAuthStatus] = useState<AuthSessionStatus | null>(null);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [pendingNav, setPendingNav] = useState<{
    tab: ActiveTab;
    toolId?: ToolId;
  } | null>(null);

  const handleToggleTheme = (nextTheme: 'light' | 'dark') => {
    setTheme(nextTheme);
    document.documentElement.classList.toggle('dark', nextTheme === 'dark');
    try {
      localStorage.setItem('alm_theme', nextTheme);
    } catch {
      // Ignore storage quota errors
    }
  };

  const [orders, setOrders] = useState<WorkshopOrder[]>([]);
  const [inquiries, setInquiries] = useState<FacebookInquiry[]>([]);
  const [fbStatus, setFbStatus] = useState<FacebookStatusResponse | null>(null);
  const [pricingConfig, setPricingConfig] = useState<EstimatorPricingConfig>(
    DEFAULT_ESTIMATOR_PRICING
  );
  const [portfolioItems, setPortfolioItems] = useState<PortfolioItem[]>(
    DEFAULT_PORTFOLIO_ITEMS
  );

  // Firebase Google Customer Auth State
  const [googleProfile, setGoogleProfile] = useState<CustomerProfile | null>(null);
  const [userQuotes, setUserQuotes] = useState<UserQuoteRecord[]>([]);
  const [googleAuthLoading, setGoogleAuthLoading] = useState(false);
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [trackPrefillCode, setTrackPrefillCode] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [syncingFb, setSyncingFb] = useState(false);
  const [fbSyncError, setFbSyncError] = useState<string | null>(null);
  const [fbSyncErrorInfo, setFbSyncErrorInfo] =
    useState<FacebookSyncErrorInfo | null>(null);

  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<WorkshopOrder | null>(null);
  const [orderPrefill, setOrderPrefill] = useState<{
    clientName?: string;
    clientPhone?: string;
    source?: OrderSource;
    profileType?: ProfileCategory;
    profileSystem?: string;
    projectType?: string;
    dimensionsNote?: string;
    linkedInquiryId?: string;
  } | null>(null);

  const getAuthHeaders = useCallback(
    (includeJson = false, overrideToken?: string | null): Record<string, string> => {
      const headers: Record<string, string> = {};
      if (includeJson) {
        headers['Content-Type'] = 'application/json';
      }
      const token = overrideToken !== undefined ? overrideToken : authToken;
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      return headers;
    },
    [authToken]
  );

  const saveOrdersBackup = (list: WorkshopOrder[]) => {
    try {
      localStorage.setItem('alm_workshop_orders_v1', JSON.stringify(list));
    } catch {
      // Ignore storage quota errors
    }
  };

  const loadOrdersBackup = (): WorkshopOrder[] => {
    try {
      const raw = localStorage.getItem('alm_workshop_orders_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as WorkshopOrder[]) : [];
    } catch {
      return [];
    }
  };

  const loadDashboardData = useCallback(
    async (overrideToken?: string | null) => {
      setLoading(true);
      try {
        const headers = getAuthHeaders(false, overrideToken);
        const [ordersRes, statusRes, convRes] = await Promise.all([
          fetch('/api/orders', { headers }),
          fetch('/api/facebook/status'),
          fetch('/api/facebook/conversations', { headers }),
        ]);

        if (ordersRes.ok) {
          const ordersData = (await ordersRes.json()) as {
            orders: WorkshopOrder[];
          };
          const serverOrders = ordersData.orders || [];
          if (serverOrders.length > 0) {
            setOrders(serverOrders);
            saveOrdersBackup(serverOrders);
          } else {
            const backup = loadOrdersBackup();
            if (backup.length > 0) {
              const restored: WorkshopOrder[] = [];
              for (const item of [...backup].reverse()) {
                const r = await fetch('/api/orders', {
                  method: 'POST',
                  headers: getAuthHeaders(true, overrideToken),
                  body: JSON.stringify(item),
                });
                if (r.ok) {
                  const d = (await r.json()) as { order: WorkshopOrder };
                  restored.unshift(d.order);
                }
              }
              const finalOrders = restored.length > 0 ? restored : backup;
              setOrders(finalOrders);
              saveOrdersBackup(finalOrders);
            } else {
              setOrders([]);
            }
          }
        }

        if (statusRes.ok) {
          const statusData = (await statusRes.json()) as FacebookStatusResponse;
          setFbStatus(statusData);
        }

        if (convRes.ok) {
          const convData = (await convRes.json()) as {
            inquiries: FacebookInquiry[];
            graphSyncError?: string | null;
            graphSyncErrorInfo?: FacebookSyncErrorInfo | null;
          };
          setInquiries(convData.inquiries || []);
          setFbSyncError(convData.graphSyncError || null);
          setFbSyncErrorInfo(convData.graphSyncErrorInfo || null);
        }
      } catch {
        // Keep UI interactive even on transient network errors
      } finally {
        setLoading(false);
      }
    },
    [getAuthHeaders]
  );

  // Check session on startup and handle /admin route
  useEffect(() => {
    let cancelled = false;
    const isAdminRoute =
      typeof window !== 'undefined' &&
      (window.location.pathname === '/admin' ||
        window.location.search.includes('admin=1'));

    (async () => {
      try {
        const [sessionRes, pricingRes, firestorePricing, portfolioRes, firestorePortfolio] =
          await Promise.all([
            fetch('/api/auth/session', {
              headers: getAuthHeaders(false),
            }),
            fetch('/api/pricing'),
            loadPublicPricingFromFirestore(),
            fetch('/api/portfolio'),
            loadPublicPortfolioFromFirestore(),
          ]);

        let serverPricing: EstimatorPricingConfig | null = null;
        if (pricingRes.ok && !cancelled) {
          const pricingData = (await pricingRes.json()) as {
            pricing?: EstimatorPricingConfig;
          };
          if (pricingData.pricing) {
            serverPricing = pricingData.pricing;
          }
        }

        if (!cancelled) {
          if (firestorePricing && (!serverPricing?.updatedAt || (firestorePricing.updatedAt && new Date(firestorePricing.updatedAt).getTime() >= new Date(serverPricing.updatedAt).getTime()))) {
            setPricingConfig(firestorePricing);
          } else if (serverPricing) {
            setPricingConfig(serverPricing);
          }
        }

        let serverPortfolio: PortfolioItem[] | null = null;
        if (portfolioRes.ok && !cancelled) {
          const portfolioData = (await portfolioRes.json()) as {
            items?: PortfolioItem[];
          };
          if (Array.isArray(portfolioData.items) && portfolioData.items.length > 0) {
            serverPortfolio = portfolioData.items;
          }
        }

        if (!cancelled) {
          if (serverPortfolio && firestorePortfolio) {
            const mergedMap = new Map<string, PortfolioItem>();
            for (const item of serverPortfolio) mergedMap.set(item.id, item);
            for (const item of firestorePortfolio) {
              if (!mergedMap.has(item.id)) mergedMap.set(item.id, item);
            }
            setPortfolioItems(Array.from(mergedMap.values()));
          } else if (serverPortfolio) {
            setPortfolioItems(serverPortfolio);
          } else if (firestorePortfolio) {
            setPortfolioItems(firestorePortfolio);
          }
        }

        if (!sessionRes.ok || cancelled) return;
        const status = (await sessionRes.json()) as AuthSessionStatus;
        if (cancelled) return;
        setAuthStatus(status);

        if (status.authenticated) {
          void loadDashboardData();
          if (isAdminRoute) {
            setAppMode('dashboard');
          }
        } else if (isAdminRoute) {
          setPendingNav({ tab: 'overview' });
          setLoginModalOpen(true);
        }
      } catch {
        // Ignore network failure on initial session check
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [getAuthHeaders, loadDashboardData]);

  // Listen to Firebase Google Auth state and sync Firestore profile & saved quotes
  useEffect(() => {
    let unsubQuotes: (() => void) | null = null;
    let mounted = true;

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      if (unsubQuotes) {
        unsubQuotes();
        unsubQuotes = null;
      }

      if (!user) {
        if (mounted) {
          setGoogleProfile(null);
          setUserQuotes([]);
        }
        return;
      }

      try {
        const profile = await syncUserProfileOnSignIn(user);
        if (!mounted) return;
        setGoogleProfile(profile);
        setGoogleAuthError(null);

        if (user.emailVerified) {
          unsubQuotes = subscribeUserQuotes(
            user.uid,
            (quotes) => {
              if (mounted) setUserQuotes(quotes);
            },
            () => {
              // Structured error logged in firebase.ts
            }
          );
        }
      } catch {
        if (mounted) {
          setGoogleProfile({
            uid: user.uid,
            displayName: user.displayName || user.email?.split('@')[0] || 'عميل ماجدتال',
            email: user.email || '',
            photoURL: user.photoURL || undefined,
          });
        }
      }
    });

    return () => {
      mounted = false;
      unsubAuth();
      if (unsubQuotes) unsubQuotes();
    };
  }, []);

  const isFirestoreAdminConnected = Boolean(
    googleProfile &&
      auth.currentUser?.emailVerified &&
      googleProfile.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL
  );

  // One-time Firestore cloud sync when admin dashboard is authenticated AND manager is signed in with Google
  useEffect(() => {
    if (!authStatus?.authenticated || !isFirestoreAdminConnected) return;
    let cancelled = false;

    (async () => {
      try {
        const cloudOrders = await loadWorkshopOrdersFromFirestore();
        if (cancelled) return;

        setOrders((currentOrders) => {
          const mergedMap = new Map<string, WorkshopOrder>();
          for (const ord of cloudOrders) {
            mergedMap.set(ord.id, ord);
          }
          const toPushToCloud: WorkshopOrder[] = [];
          for (const ord of currentOrders) {
            const cloud = mergedMap.get(ord.id);
            if (!cloud) {
              mergedMap.set(ord.id, ord);
              toPushToCloud.push(ord);
            } else if (
              new Date(ord.updatedAt).getTime() >
              new Date(cloud.updatedAt).getTime()
            ) {
              mergedMap.set(ord.id, ord);
              toPushToCloud.push(ord);
            }
          }

          if (toPushToCloud.length > 0) {
            void Promise.all(
              toPushToCloud.map((ord) =>
                saveWorkshopOrderToFirestore(ord).catch(() => {})
              )
            );
          }

          const merged = Array.from(mergedMap.values()).sort(
            (a, b) =>
              new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
          );
          saveOrdersBackup(merged);
          return merged;
        });
      } catch {
        // Keep dashboard interactive if Firestore sync encounters transient network error
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authStatus?.authenticated, isFirestoreAdminConnected]);

  const formatFirebaseGoogleError = (err: unknown): string | null => {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: string }).code)
        : '';
    if (
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request'
    ) {
      return null;
    }
    if (code === 'auth/unauthorized-domain') {
      const host =
        typeof window !== 'undefined' ? window.location.hostname : 'هذا النطاق';
      return `النطاق الحالي (${host}) غير مضاف بعد إلى قائمة «النطاقات المصرح بها» (Authorized domains) في إعدادات Firebase Authentication. أضف (${host}) ثم أعد المحاولة.`;
    }
    if (code === 'auth/popup-blocked') {
      return 'المتصفح منع نافذة تسجيل دخول جوجل المنبثقة. يرجى السماح بالنوافذ المنبثقة لهذا الموقع والمحاولة مجدداً.';
    }
    if (code === 'auth/operation-not-allowed') {
      return 'تسجيل الدخول بحساب جوجل غير مفعّل حالياً في إعدادات Firebase Authentication.';
    }
    if (code === 'auth/network-request-failed') {
      return 'تعذر الاتصال بخدمة جوجل بسبب انقطاع الشبكة، يرجى المحاولة مرة أخرى.';
    }
    return code
      ? `تعذر تسجيل الدخول بحساب جوجل حالياً (${code})، حاول مرة أخرى.`
      : 'تعذر تسجيل الدخول بحساب جوجل حالياً، حاول مرة أخرى.';
  };

  const handleGoogleSignIn = async () => {
    setGoogleAuthLoading(true);
    setGoogleAuthError(null);
    try {
      await signInWithGoogleAccount();
    } catch (err) {
      setGoogleAuthError(formatFirebaseGoogleError(err));
    } finally {
      setGoogleAuthLoading(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogleAccount();
    setGoogleProfile(null);
    setUserQuotes([]);
  };

  const handleSaveCustomerProfile = async (patch: {
    displayName: string;
    phone: string;
    city: string;
  }) => {
    if (!googleProfile) return;
    await updateCustomerProfile(googleProfile.uid, patch);
    setGoogleProfile((prev) =>
      prev
        ? {
            ...prev,
            displayName: patch.displayName,
            phone: patch.phone,
            city: patch.city,
          }
        : null
    );
  };

  const handleSavePricing = async (nextConfig: EstimatorPricingConfig) => {
    const res = await fetch('/api/pricing', {
      method: 'PUT',
      headers: getAuthHeaders(true),
      body: JSON.stringify(nextConfig),
    });
    const data = (await res.json()) as {
      pricing?: EstimatorPricingConfig;
      error?: string;
    };
    if (!res.ok || !data.pricing) {
      throw new Error(data.error || 'تعذر حفظ أسعار المتر');
    }
    setPricingConfig(data.pricing);
    if (isFirebaseAdminUser()) {
      void savePricingToFirestore(data.pricing).catch(() => {});
    }
  };

  const handleResetPricing = async () => {
    const res = await fetch('/api/pricing/reset', {
      method: 'POST',
      headers: getAuthHeaders(false),
    });
    const data = (await res.json()) as {
      pricing?: EstimatorPricingConfig;
      error?: string;
    };
    if (!res.ok || !data.pricing) {
      throw new Error(data.error || 'تعذر استعادة الأسعار الافتراضية');
    }
    setPricingConfig(data.pricing);
    if (isFirebaseAdminUser()) {
      void savePricingToFirestore(data.pricing).catch(() => {});
    }
  };

  const handleChangeAdminPassword = async (payload: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) => {
    const res = await fetch('/api/auth/password', {
      method: 'PUT',
      headers: getAuthHeaders(true),
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      token?: string;
      usingDefaultPassword?: boolean;
      passwordSource?: 'dashboard' | 'env' | 'default';
      passwordUpdatedAt?: string | null;
      persistentDbConfigured?: boolean;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.token) {
      throw new Error(data.error || 'تعذر تغيير كلمة المرور');
    }
    try {
      sessionStorage.setItem(TOKEN_STORAGE_KEY, data.token);
    } catch {
      // Cookie remains valid
    }
    setAuthToken(data.token);
    setAuthStatus({
      authenticated: true,
      usingDefaultPassword: Boolean(data.usingDefaultPassword),
      passwordSource: data.passwordSource || 'dashboard',
      passwordUpdatedAt: data.passwordUpdatedAt ?? null,
      persistentDbConfigured: Boolean(data.persistentDbConfigured),
    });
  };

  const handleResetAdminPassword = async (currentPassword: string) => {
    const res = await fetch('/api/auth/password/reset', {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify({ currentPassword }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      token?: string;
      usingDefaultPassword?: boolean;
      passwordSource?: 'dashboard' | 'env' | 'default';
      passwordUpdatedAt?: string | null;
      persistentDbConfigured?: boolean;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.token) {
      throw new Error(data.error || 'تعذر استعادة إعدادات كلمة المرور');
    }
    try {
      sessionStorage.setItem(TOKEN_STORAGE_KEY, data.token);
    } catch {
      // Cookie remains valid
    }
    setAuthToken(data.token);
    setAuthStatus({
      authenticated: true,
      usingDefaultPassword: Boolean(data.usingDefaultPassword),
      passwordSource: data.passwordSource,
      passwordUpdatedAt: data.passwordUpdatedAt ?? null,
      persistentDbConfigured: Boolean(data.persistentDbConfigured),
    });
  };

  const handleOpenTool = (toolId: ToolId) => {
    setActiveToolId(toolId);
    setActiveTab('workspace');
  };

  const handleOpenNewOrder = () => {
    setEditingOrder(null);
    setOrderPrefill(null);
    setOrderModalOpen(true);
  };

  const handleEditOrder = (order: WorkshopOrder) => {
    setEditingOrder(order);
    setOrderPrefill(null);
    setOrderModalOpen(true);
  };

  const handleSaveOrder = async (payload: {
    id?: string;
    clientName: string;
    clientPhone: string;
    source: OrderSource;
    profileType: ProfileCategory;
    profileSystem?: string;
    projectType: string;
    dimensionsNote: string;
    stage: OrderStage;
    activeToolId: ToolId;
    totalCost: number;
    paidDeposit: number;
    linkedInquiryId?: string;
  }) => {
    if (payload.id) {
      const res = await fetch(`/api/orders/${payload.id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(true),
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        order?: WorkshopOrder;
        error?: string;
      };
      if (!res.ok || !data.order) {
        throw new Error(data.error || 'تعذر تحديث أمر الشغل');
      }
      setOrders((prev) => {
        const next = prev.map((o) =>
          o.id === data.order!.id ? data.order! : o
        );
        saveOrdersBackup(next);
        return next;
      });
      if (isFirebaseAdminUser()) {
        void saveWorkshopOrderToFirestore(data.order).catch(() => {});
      }
    } else {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        order?: WorkshopOrder;
        error?: string;
      };
      if (!res.ok || !data.order) {
        throw new Error(data.error || 'تعذر إنشاء أمر الشغل');
      }
      setOrders((prev) => {
        const next = [data.order!, ...prev];
        saveOrdersBackup(next);
        return next;
      });
      if (isFirebaseAdminUser()) {
        void saveWorkshopOrderToFirestore(data.order).catch(() => {});
      }
      if (payload.linkedInquiryId) {
        setInquiries((prev) =>
          prev.map((inq) =>
            inq.id === payload.linkedInquiryId
              ? { ...inq, status: 'converted', linkedOrderId: data.order!.id }
              : inq
          )
        );
      }
    }
  };

  const handleUpdateOrderStage = async (orderId: string, stage: OrderStage) => {
    const matchedStage = ORDER_STAGES.find((s) => s.id === stage);
    const res = await fetch(`/api/orders/${orderId}`, {
      method: 'PATCH',
      headers: getAuthHeaders(true),
      body: JSON.stringify({
        stage,
        activeToolId: matchedStage?.toolId,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { order: WorkshopOrder };
      setOrders((prev) => {
        const next = prev.map((o) => (o.id === orderId ? data.order : o));
        saveOrdersBackup(next);
        return next;
      });
      if (isFirebaseAdminUser()) {
        void saveWorkshopOrderToFirestore(data.order).catch(() => {});
      }
    }
  };

  const handleDeleteOrder = async (orderId: string) => {
    const res = await fetch(`/api/orders/${orderId}`, {
      method: 'DELETE',
      headers: getAuthHeaders(false),
    });
    if (res.ok) {
      setOrders((prev) => {
        const next = prev.filter((o) => o.id !== orderId);
        saveOrdersBackup(next);
        return next;
      });
      if (isFirebaseAdminUser()) {
        void deleteWorkshopOrderFromFirestore(orderId).catch(() => {});
      }
    }
  };

  const handleSyncFacebook = async () => {
    setSyncingFb(true);
    setFbSyncError(null);
    setFbSyncErrorInfo(null);
    try {
      const res = await fetch('/api/facebook/conversations', {
        headers: getAuthHeaders(false),
      });
      const data = (await res.json()) as {
        inquiries: FacebookInquiry[];
        graphSyncError?: string | null;
        graphSyncErrorInfo?: FacebookSyncErrorInfo | null;
      };
      if (res.ok) {
        setInquiries(data.inquiries || []);
        setFbSyncError(data.graphSyncError || null);
        setFbSyncErrorInfo(data.graphSyncErrorInfo || null);
      }
    } catch {
      setFbSyncError('تعذر الاتصال بالخادم لمزامنة الرسائل');
      setFbSyncErrorInfo({
        code: 'network_error',
        message: 'تعذر الاتصال بالخادم لمزامنة الرسائل',
      });
    } finally {
      setSyncingFb(false);
    }
  };

  const handleCreateInquiry = async (payload: {
    customerName: string;
    customerPhone: string;
    profileType?: ProfileCategory;
    profileSystem?: string;
    projectInterest: string;
    initialMessage: string;
    attachmentName?: string;
    attachmentDataUrl?: string;
  }) => {
    const res = await fetch('/api/facebook/inquiries', {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      inquiry?: FacebookInquiry;
      error?: string;
    };
    if (!res.ok || !data.inquiry) {
      throw new Error(data.error || 'تعذر حفظ الاستفسار');
    }
    setInquiries((prev) => [data.inquiry!, ...prev]);

    // If customer is signed in with Google, persist a quote reference record in their Firestore account
    if (googleProfile && auth.currentUser?.emailVerified && data.inquiry.referenceCode) {
      try {
        await saveUserQuoteRecord(googleProfile.uid, {
          referenceCode: data.inquiry.referenceCode,
          projectInterest: data.inquiry.projectInterest,
          profileType: data.inquiry.profileType || payload.profileType || 'aluminum',
          profileSystem: data.inquiry.profileSystem || payload.profileSystem,
          summary: payload.initialMessage,
        });
      } catch {
        // Primary workshop quote was already saved successfully
      }
    }

    return data.inquiry;
  };

  const handleSendReply = async (inquiryId: string, text: string) => {
    const res = await fetch('/api/facebook/reply', {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify({ inquiryId, text }),
    });
    const data = (await res.json()) as {
      inquiry?: FacebookInquiry;
      sentViaGraphApi?: boolean;
      graphWarning?: string;
      graphWarningDetail?: string;
      graphWarningCode?: string;
      error?: string;
    };
    if (!res.ok || !data.inquiry) {
      throw new Error(data.error || 'تعذر إرسال الرد');
    }
    setInquiries((prev) =>
      prev.map((i) => (i.id === inquiryId ? data.inquiry! : i))
    );
    return {
      sentViaGraphApi: data.sentViaGraphApi,
      graphWarning: data.graphWarning,
      graphWarningDetail: data.graphWarningDetail,
      graphWarningCode: data.graphWarningCode,
    };
  };

  const handleDeleteInquiry = async (id: string) => {
    const res = await fetch(`/api/facebook/inquiries/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders(false),
    });
    if (res.ok) {
      setInquiries((prev) => prev.filter((i) => i.id !== id));
    }
  };

  const handleConvertInquiryToOrder = (inquiry: FacebookInquiry) => {
    const firstMsg = inquiry.messages[0]?.text || '';
    const inferredProfile: ProfileCategory =
      inquiry.profileType ||
      (/upvc|يو\s*بي\s*في\s*سي/i.test(
        `${inquiry.projectInterest} ${firstMsg}`
      )
        ? 'upvc'
        : 'aluminum');

    setEditingOrder(null);
    setOrderPrefill({
      clientName: inquiry.customerName,
      clientPhone: inquiry.customerPhone || '',
      source: 'facebook',
      profileType: inferredProfile,
      profileSystem: inquiry.profileSystem,
      projectType: inquiry.projectInterest || 'استفسار فيسبوك',
      dimensionsNote: firstMsg,
      linkedInquiryId: inquiry.id,
    });
    setOrderModalOpen(true);
  };

  const enterDashboardDirect = (tab: ActiveTab, toolId?: ToolId) => {
    if (toolId) {
      setActiveToolId(toolId);
    }
    setActiveTab(tab);
    setAppMode('dashboard');
    if (typeof window !== 'undefined' && window.location.pathname !== '/admin') {
      window.history.pushState(null, '', '/admin');
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleEnterDashboard = (tab: ActiveTab = 'overview', toolId?: ToolId) => {
    if (authStatus?.authenticated) {
      enterDashboardDirect(tab, toolId);
      return;
    }
    setPendingNav({ tab, toolId });
    setLoginModalOpen(true);
  };

  const activateAdminSession = async (data: {
    token: string;
    usingDefaultPassword?: boolean;
    passwordSource?: 'dashboard' | 'env' | 'default';
    passwordUpdatedAt?: string | null;
    persistentDbConfigured?: boolean;
  }) => {
    try {
      sessionStorage.setItem(TOKEN_STORAGE_KEY, data.token);
    } catch {
      // Cookie fallback remains active
    }
    setAuthToken(data.token);
    setAuthStatus({
      authenticated: true,
      usingDefaultPassword: Boolean(data.usingDefaultPassword),
      passwordSource: data.passwordSource,
      passwordUpdatedAt: data.passwordUpdatedAt ?? null,
      persistentDbConfigured: Boolean(data.persistentDbConfigured),
    });
    setLoginModalOpen(false);
    await loadDashboardData(data.token);

    const target = pendingNav || { tab: 'overview' as ActiveTab };
    setPendingNav(null);
    enterDashboardDirect(target.tab, target.toolId);
  };

  const handleAdminLogin = async (password: string) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      token?: string;
      usingDefaultPassword?: boolean;
      passwordSource?: 'dashboard' | 'env' | 'default';
      passwordUpdatedAt?: string | null;
      persistentDbConfigured?: boolean;
      error?: string;
    };

    if (!res.ok || !data.ok || !data.token) {
      if (typeof data.usingDefaultPassword === 'boolean' || data.passwordSource) {
        setAuthStatus((prev) => ({
          authenticated: false,
          usingDefaultPassword:
            typeof data.usingDefaultPassword === 'boolean'
              ? data.usingDefaultPassword
              : prev?.usingDefaultPassword ?? false,
          passwordSource: data.passwordSource ?? prev?.passwordSource,
          passwordUpdatedAt: prev?.passwordUpdatedAt ?? null,
          persistentDbConfigured: prev?.persistentDbConfigured ?? false,
        }));
      }
      throw new Error(data.error || 'كلمة المرور غير صحيحة');
    }

    await activateAdminSession({
      token: data.token,
      usingDefaultPassword: data.usingDefaultPassword,
      passwordSource: data.passwordSource,
      passwordUpdatedAt: data.passwordUpdatedAt,
      persistentDbConfigured: data.persistentDbConfigured,
    });
  };

  const handleAdminGoogleLogin = async () => {
    let user = auth.currentUser;
    if (
      !user ||
      !user.emailVerified ||
      user.email?.toLowerCase() !== BOOTSTRAPPED_ADMIN_EMAIL
    ) {
      try {
        user = await signInWithGoogleAccount();
      } catch (err) {
        const msg = formatFirebaseGoogleError(err);
        if (!msg) return;
        throw new Error(msg);
      }
    }

    const idToken = await user.getIdToken(true);
    const res = await fetch('/api/auth/google-admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      token?: string;
      usingDefaultPassword?: boolean;
      passwordSource?: 'dashboard' | 'env' | 'default';
      passwordUpdatedAt?: string | null;
      persistentDbConfigured?: boolean;
      error?: string;
    };

    if (!res.ok || !data.ok || !data.token) {
      throw new Error(data.error || 'تعذر التحقق من حساب المدير عبر جوجل.');
    }

    await activateAdminSession({
      token: data.token,
      usingDefaultPassword: data.usingDefaultPassword,
      passwordSource: data.passwordSource,
      passwordUpdatedAt: data.passwordUpdatedAt,
      persistentDbConfigured: data.persistentDbConfigured,
    });
  };

  const handleReturnToWebsite = () => {
    setAppMode('website');
    if (typeof window !== 'undefined' && window.location.pathname === '/admin') {
      window.history.pushState(null, '', '/');
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage failures
    }
    setAuthToken(null);
    setAuthStatus((prev) =>
      prev ? { ...prev, authenticated: false } : null
    );
    setOrders([]);
    setInquiries([]);
    handleReturnToWebsite();
  };

  const handleSavePortfolioItem = async (payload: {
    id?: string;
    filter: PortfolioCategory;
    title: string;
    category: string;
    formInterest: string;
    specs: string;
    details: string;
    image: string;
  }) => {
    const url = payload.id
      ? `/api/portfolio/${encodeURIComponent(payload.id)}`
      : '/api/portfolio';
    const method = payload.id ? 'PUT' : 'POST';
    const res = await fetch(url, {
      method,
      headers: getAuthHeaders(true),
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      item?: PortfolioItem;
      items?: PortfolioItem[];
      error?: string;
    };
    if (!res.ok || !data.items) {
      throw new Error(data.error || 'تعذر حفظ مشروع المعرض');
    }
    setPortfolioItems(data.items);
    if (data.item && isFirebaseAdminUser()) {
      void savePortfolioItemToFirestore(data.item).catch(() => {});
    }
  };

  const handleDeletePortfolioItem = async (id: string) => {
    const res = await fetch(`/api/portfolio/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAuthHeaders(false),
    });
    const data = (await res.json()) as {
      items?: PortfolioItem[];
      error?: string;
    };
    if (!res.ok || !data.items) {
      throw new Error(data.error || 'تعذر حذف المشروع');
    }
    setPortfolioItems(data.items);
    if (isFirebaseAdminUser()) {
      void deletePortfolioItemFromFirestore(id).catch(() => {});
    }
  };

  const handleResetPortfolioDefaults = async () => {
    const res = await fetch('/api/portfolio/reset', {
      method: 'POST',
      headers: getAuthHeaders(false),
    });
    const data = (await res.json()) as {
      items?: PortfolioItem[];
      error?: string;
    };
    if (!res.ok || !data.items) {
      throw new Error(data.error || 'تعذر استعادة المعرض الافتراضي');
    }
    setPortfolioItems(data.items);
  };

  const handleConvertCommentToOrder = (comment: {
    authorName: string;
    message: string;
    postSummary: string;
  }) => {
    const inferredProfile: ProfileCategory = /upvc|يو\s*بي\s*في\s*سي/i.test(
      `${comment.message} ${comment.postSummary}`
    )
      ? 'upvc'
      : 'aluminum';
    setEditingOrder(null);
    setOrderPrefill({
      clientName: comment.authorName || 'عميل فيسبوك',
      clientPhone: '',
      source: 'facebook',
      profileType: inferredProfile,
      projectType: 'طلب من تعليق فيسبوك',
      dimensionsNote: comment.postSummary
        ? `تعليق على منشور (${comment.postSummary}):\n${comment.message}`
        : comment.message,
    });
    setOrderModalOpen(true);
  };

  const unreadInquiriesCount = inquiries.filter((i) => i.status === 'new').length;
  const activeOrdersCount = orders.filter((o) => o.stage !== 'delivery').length;

  if (appMode === 'website' || !authStatus?.authenticated) {
    return (
      <>
        <WebsiteView
          theme={theme}
          isAuthenticated={Boolean(authStatus?.authenticated)}
          pricingConfig={pricingConfig}
          portfolioItems={portfolioItems}
          googleProfile={googleProfile}
          googleAuthLoading={googleAuthLoading}
          googleAuthError={googleAuthError}
          userQuotesCount={userQuotes.length}
          trackPrefillCode={trackPrefillCode}
          onConsumeTrackPrefill={() => setTrackPrefillCode(null)}
          onGoogleSignIn={handleGoogleSignIn}
          onDismissGoogleAuthError={() => setGoogleAuthError(null)}
          onOpenCustomerAccount={() => setAccountModalOpen(true)}
          onToggleTheme={handleToggleTheme}
          onEnterDashboard={handleEnterDashboard}
          onSubmitQuoteRequest={handleCreateInquiry}
        />
        <CustomerAccountModal
          isOpen={accountModalOpen}
          profile={googleProfile}
          quotes={userQuotes}
          onClose={() => setAccountModalOpen(false)}
          onSaveProfile={handleSaveCustomerProfile}
          onSignOut={handleGoogleSignOut}
          onTrackReferenceCode={(code) => setTrackPrefillCode(code)}
        />
        <AdminLoginModal
          isOpen={loginModalOpen}
          usingDefaultPassword={authStatus?.usingDefaultPassword}
          passwordSource={authStatus?.passwordSource}
          onClose={() => {
            setLoginModalOpen(false);
            setPendingNav(null);
            if (
              typeof window !== 'undefined' &&
              window.location.pathname === '/admin'
            ) {
              window.history.pushState(null, '', '/');
            }
          }}
          onLogin={handleAdminLogin}
          onGoogleAdminLogin={handleAdminGoogleLogin}
        />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <OfflineIndicator />
      <Sidebar
        activeTab={activeTab}
        activeToolId={activeToolId}
        unreadInquiriesCount={unreadInquiriesCount}
        activeOrdersCount={activeOrdersCount}
        mobileOpen={mobileMenuOpen}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onReturnToWebsite={handleReturnToWebsite}
        onLogout={handleLogout}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectTab={setActiveTab}
        onOpenTool={handleOpenTool}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          activeTab={activeTab}
          activeToolId={activeToolId}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onNewOrder={handleOpenNewOrder}
        />

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {loading ? (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-28 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse"
                  />
                ))}
              </div>
              <div className="h-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  orders={orders}
                  inquiries={inquiries}
                  fbStatus={fbStatus}
                  authStatus={authStatus}
                  firestoreCloudActive={isFirestoreAdminConnected}
                  cloudSyncLoading={googleAuthLoading}
                  onEnableCloudSync={handleGoogleSignIn}
                  onOpenTool={handleOpenTool}
                  onSelectTab={setActiveTab}
                  onNewOrder={handleOpenNewOrder}
                />
              )}

              {activeTab === 'workspace' && (
                <WorkspaceView
                  activeToolId={activeToolId}
                  authToken={authToken}
                  onSelectTool={setActiveToolId}
                  onNewOrder={handleOpenNewOrder}
                />
              )}

              {activeTab === 'facebook' && (
                <FacebookInboxView
                  inquiries={inquiries}
                  fbStatus={fbStatus}
                  syncing={syncingFb}
                  syncError={fbSyncError}
                  syncErrorInfo={fbSyncErrorInfo}
                  onSync={handleSyncFacebook}
                  onCreateInquiry={handleCreateInquiry}
                  onSendReply={handleSendReply}
                  onDeleteInquiry={handleDeleteInquiry}
                  onConvertToOrder={handleConvertInquiryToOrder}
                />
              )}

              {activeTab === 'meta' && (
                <MetaBusinessView
                  authToken={authToken}
                  unreadInquiriesCount={unreadInquiriesCount}
                  onOpenLocalInbox={() => setActiveTab('facebook')}
                  onConvertCommentToOrder={handleConvertCommentToOrder}
                />
              )}

              {activeTab === 'orders' && (
                <OrdersView
                  orders={orders}
                  onNewOrder={handleOpenNewOrder}
                  onEditOrder={handleEditOrder}
                  onUpdateStage={handleUpdateOrderStage}
                  onDeleteOrder={handleDeleteOrder}
                  onOpenTool={handleOpenTool}
                />
              )}

              {activeTab === 'portfolio' && (
                <PortfolioManagerView
                  items={portfolioItems}
                  onSaveItem={handleSavePortfolioItem}
                  onDeleteItem={handleDeletePortfolioItem}
                  onResetDefaults={handleResetPortfolioDefaults}
                />
              )}

              {activeTab === 'pricing' && (
                <PricingSettingsView
                  pricingConfig={pricingConfig}
                  onSavePricing={handleSavePricing}
                  onResetPricing={handleResetPricing}
                />
              )}

              {activeTab === 'security' && (
                <SecuritySettingsView
                  authStatus={authStatus}
                  googleProfile={googleProfile}
                  onChangePassword={handleChangeAdminPassword}
                  onResetPasswordToEnv={handleResetAdminPassword}
                />
              )}
            </>
          )}
        </main>
      </div>

      <OrderModal
        isOpen={orderModalOpen}
        initialOrder={editingOrder}
        prefill={orderPrefill}
        onClose={() => {
          setOrderModalOpen(false);
          setEditingOrder(null);
          setOrderPrefill(null);
        }}
        onSave={handleSaveOrder}
      />
    </div>
  );
}
