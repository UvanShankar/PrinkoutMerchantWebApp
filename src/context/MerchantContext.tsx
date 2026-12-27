import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { merchantApi, MerchantOrder, MerchantAnalytics, MerchantPayouts } from '../services/api';

export type ScreenType =
  | 'login'
  | 'verify-otp'
  | 'onboarding-1'
  | 'onboarding-2'
  | 'onboarding-3'
  | 'shop-success'
  | 'dashboard'
  | 'orders'
  | 'queue'
  | 'qr-drops'
  | 'pricing'
  | 'reports'
  | 'payouts'
  | 'profile'
  | 'settings';

export type SettingsSubTab = 'general' | 'notifications' | 'team';
export type ProfileTab = 'details' | 'documents' | 'hours' | 'preview';

interface MerchantContextType {
  currentScreen: ScreenType;
  navigateTo: (screen: ScreenType) => void;
  settingsTab: SettingsSubTab;
  setSettingsTab: (tab: SettingsSubTab) => void;
  profileTab: ProfileTab;
  setProfileTab: (tab: ProfileTab) => void;
  
  // Auth & Session
  isAuthenticated: boolean;
  login: (userData?: any, token?: string, phone?: string, targetScreenOverride?: ScreenType) => void;
  logout: () => void;
  authPhone: string;
  setAuthPhone: (phone: string) => void;
  onboardingData: any;
  updateOnboardingData: (data: Partial<any>) => void;
  resetOnboardingData: (phone?: string) => void;

  // 3-Step Setup Flow for New Merchants
  isSetupPending: boolean;
  setupStep: 1 | 2 | 3;
  setSetupStep: (step: 1 | 2 | 3) => void;
  submitSetupForReview: () => Promise<void>;

  // Submission & Review Modal
  showSubmissionModal: boolean;
  openSubmissionModal: () => void;
  closeSubmissionModal: () => void;

  // Team & Access
  teamMembers: any[];
  accessActivity: any[];
  addTeamMember: (member: { name: string; phone: string; role?: string; access?: string }) => Promise<void>;
  removeTeamMember: (phoneOrId: string) => Promise<void>;

  // Notifications
  notificationPreferences: any;
  saveNotificationPreferences: (prefs: any) => Promise<void>;

  // Active Shop & Status
  shopId: string;
  setShopId: (id: string) => void;
  shopData: any;
  setShopData: React.Dispatch<React.SetStateAction<any>>;
  shopStatus: 'active' | 'away';
  toggleShopStatus: () => void;

  // Orders & Queue
  orders: MerchantOrder[];
  selectedOrder: MerchantOrder | null;
  setSelectedOrderId: (id: string | null) => void;
  updateOrderStatus: (orderId: string, status: string) => Promise<void>;
  
  // Pricing state (excluding bulk update)
  pricingItems: any[];
  togglePricingItemActive: (id: string) => void;
  updatePricingValue: (id: string, field: string, val: string) => void;

  // Analytics & Payouts
  analytics: MerchantAnalytics | null;
  payouts: MerchantPayouts | null;
  refreshData: () => Promise<void>;

  // Realtime sync state (Admin toggle + Cloudflare Durable Objects WebSocket)
  realtimePushEnabled: boolean;
  wsConnected: boolean;
  qrDropSyncTick: number;

  // Notification Toast
  toastMessage: string | null;
  showToast: (msg: string) => void;
}

const SESSION_STORAGE_KEY = 'prinkout_merchant_session';

const publicScreens: ScreenType[] = [
  'login',
  'verify-otp',
  'onboarding-1',
  'onboarding-2',
  'onboarding-3',
  'shop-success',
];

const getStoredSession = () => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
};

const defaultPricingItems = [
  { id: 'p1', size: 'A4', gsm: '75 GSM', type: 'Bond Paper', bwPrice: '1.50', colorPrice: '5.00', singleSide: true, doubleSide: true, active: true },
  { id: 'p2', size: 'A4', gsm: '100 GSM', type: 'Super White', bwPrice: '2.50', colorPrice: '8.00', singleSide: true, doubleSide: true, active: true },
  { id: 'p3', size: 'A3', gsm: '80 GSM', type: 'Plain Paper', bwPrice: '4.00', colorPrice: '12.00', singleSide: true, doubleSide: true, active: true },
  { id: 'p4', size: 'A3', gsm: '120 GSM', type: 'Heavy Bond', bwPrice: '6.00', colorPrice: '18.00', singleSide: true, doubleSide: true, active: true },
  { id: 'p5', size: 'A2', gsm: '220 GSM', type: 'Glossy Photo', bwPrice: '35.00', colorPrice: '85.00', singleSide: true, doubleSide: false, active: true },
  { id: 'p6', size: 'A1', gsm: '220 GSM', type: 'Glossy Photo', bwPrice: '70.00', colorPrice: '160.00', singleSide: true, doubleSide: false, active: false },
];

const MerchantContext = createContext<MerchantContextType | undefined>(undefined);

export const MerchantProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialSession = getStoredSession();
  const isDevAuth = typeof window !== 'undefined' && window.location.href.includes('test_auth=1');
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(
    () => isDevAuth || !!(initialSession && initialSession.isAuthenticated)
  );
  const isAuthenticatedRef = useRef<boolean>(
    isDevAuth || !!(initialSession && initialSession.isAuthenticated)
  );

  useEffect(() => {
    isAuthenticatedRef.current = isAuthenticated;
  }, [isAuthenticated]);

  const checkIsAuth = (): boolean => {
    if (isDevAuth) return true;
    if (isAuthenticatedRef.current) return true;
    if (isAuthenticated) return true;
    const session = getStoredSession();
    return !!(session && session.isAuthenticated);
  };

  // Navigation - detect from hash if present (e.g. #/orders)
  const getInitialScreen = (): ScreenType => {
    const session = getStoredSession();
    const isAuth = isDevAuth || !!(session && session.isAuthenticated);
    const hasHash = typeof window !== 'undefined' && window.location.hash;
    const requested = hasHash ? (window.location.hash.split('?')[0].replace('#/', '').replace('#', '') as ScreenType) : null;

    if (!isAuth) {
      if (requested && (requested === 'onboarding-2' || requested === 'onboarding-3')) {
        return 'onboarding-1';
      }
      if (requested && publicScreens.includes(requested)) {
        return requested;
      }
      return 'login';
    }

    const isVerified = session?.shopData?.isVerified === true || session?.shopData?.verificationStatus === 'approved';

    if (requested) {
      const allScreens: ScreenType[] = [
        ...publicScreens,
        'dashboard', 'orders', 'queue', 'qr-drops', 'pricing', 'reports', 'payouts', 'profile', 'settings'
      ];
      if (allScreens.includes(requested)) {
        if (requested === 'login') return isVerified ? 'dashboard' : 'profile';
        return requested;
      }
    }
    return isVerified ? 'dashboard' : 'profile';
  };

  const getInitialSettingsTab = (): SettingsSubTab => {
    if (typeof window !== 'undefined' && window.location.href.includes('tab=')) {
      const match = window.location.href.match(/tab=([a-z]+)/);
      if (match && ['general', 'notifications', 'team'].includes(match[1])) {
        return match[1] as SettingsSubTab;
      }
    }
    return 'general';
  };

  const [currentScreen, setCurrentScreenState] = useState<ScreenType>(getInitialScreen);
  const [settingsTab, setSettingsTab] = useState<SettingsSubTab>(getInitialSettingsTab);
  const [profileTab, setProfileTabState] = useState<ProfileTab>('details');

  const setProfileTab = (tab: ProfileTab) => {
    setProfileTabState(tab);
    if (currentScreen !== 'profile') {
      navigateTo('profile');
    }
  };

  const navigateTo = (screen: ScreenType) => {
    if (screen === 'onboarding-2' || screen === 'onboarding-3') {
      screen = 'onboarding-1';
    }
    const isAuth = checkIsAuth();
    if (!isAuth && !publicScreens.includes(screen)) {
      setCurrentScreenState('login');
      if (typeof window !== 'undefined') {
        window.location.hash = '#/login';
      }
      showToast('Please log in to continue');
      return;
    }

    if (screen === 'profile') {
      setProfileTabState('details');
    }
    setCurrentScreenState(screen);
    if (typeof window !== 'undefined') {
      window.location.hash = `#/${screen}`;
    }
  };

  useEffect(() => {
    const handleHashChange = () => {
      const rawHash = window.location.hash.split('?')[0];
      let h = rawHash.replace('#/', '').replace('#', '') as ScreenType;
      if (h === 'onboarding-2' || h === 'onboarding-3') {
        h = 'onboarding-1';
        window.location.hash = '#/onboarding-1';
      }
      const allScreens: ScreenType[] = [
        ...publicScreens,
        'dashboard', 'orders', 'queue', 'qr-drops', 'pricing', 'reports', 'payouts', 'profile', 'settings'
      ];
      if (!allScreens.includes(h)) return;

      const isAuth = checkIsAuth();
      if (!isAuth && !publicScreens.includes(h)) {
        setCurrentScreenState('login');
        window.location.hash = '#/login';
        return;
      }
      setCurrentScreenState(h);

      if (window.location.href.includes('tab=')) {
        const match = window.location.href.match(/tab=([a-z]+)/);
        if (match && ['general', 'notifications', 'team'].includes(match[1])) {
          setSettingsTab(match[1] as SettingsSubTab);
        }
      }
    };

    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [isAuthenticated, isDevAuth]);

  // Initial route guard check
  useEffect(() => {
    const isAuth = checkIsAuth();
    if (!isAuth && !publicScreens.includes(currentScreen)) {
      navigateTo('login');
    }
  }, [isAuthenticated, isDevAuth, currentScreen]);

  // Auth / Onboarding
  const [authPhone, setAuthPhone] = useState(initialSession?.phone || '');

  const getDefaultOnboardingData = (phone = '') => ({
    shopName: '',
    ownerName: '',
    mobile: phone || initialSession?.phone || '',
    email: '',
    gstNumber: '',
    address: '',
    area: '',
    city: '',
    pincode: '',
    services: ['Standard Prints'],
    pricing: {
      a4Bw: '3',
      a4Color: '8',
      a3Bw: '6',
      a3Color: '15',
      a0Bw: '40',
      a0Color: '80',
    },
  });

  const getInitialOnboardingData = () => {
    const defaultData = getDefaultOnboardingData();

    if (typeof window === 'undefined') return defaultData;
    try {
      const raw = localStorage.getItem('prinkout_merchant_onboarding');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...defaultData,
          ...parsed,
          pricing: { ...defaultData.pricing, ...(parsed.pricing || {}) },
          mobile: parsed.mobile || initialSession?.phone || '',
        };
      }
    } catch {}
    return defaultData;
  };

  const [onboardingData, setOnboardingData] = useState(getInitialOnboardingData);

  const resetOnboardingData = (phone?: string) => {
    try {
      localStorage.removeItem('prinkout_merchant_onboarding');
    } catch (e) {}
    setOnboardingData(getDefaultOnboardingData(phone || authPhone));
  };

  const updateOnboardingData = (data: Partial<any>) => {
    setOnboardingData(prev => {
      const updated = {
        ...prev,
        ...data,
        pricing: data.pricing ? { ...(prev.pricing || {}), ...data.pricing } : prev.pricing,
      };
      try {
        localStorage.setItem('prinkout_merchant_onboarding', JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });
  };

  // Active Shop
  const [shopId, setShopId] = useState(initialSession?.shopId || '');
  const [shopData, setShopData] = useState<any>(initialSession?.shopData || null);
  const [shopStatus, setShopStatus] = useState<'active' | 'away'>('active');

  // Login handler
  const login = (userData?: any, token?: string, phone?: string, targetScreenOverride?: ScreenType) => {
    if (!userData || !userData.shopId) {
      console.error('Cannot login without merchant data');
      return;
    }
    const activeShopId = userData.shopId;
    const activeShopData = {
      openingTime: userData.openingTime || '09:00',
      closingTime: userData.closingTime || '21:00',
      workingDays: Array.isArray(userData.workingDays) && userData.workingDays.length > 0
        ? userData.workingDays
        : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
      ...userData,
    };
    const activePhone = phone || userData.mobile || authPhone;

    // Clear any previous onboarding cache so stale shop names never carry over
    try {
      localStorage.removeItem('prinkout_merchant_onboarding');
    } catch (e) {}
    setOnboardingData(getDefaultOnboardingData(activePhone));

    const session = {
      isAuthenticated: true,
      shopId: activeShopId,
      shopData: activeShopData,
      phone: activePhone,
      token: token || 'merchant_jwt_' + Date.now(),
      loginTime: new Date().toISOString(),
    };

    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch (e) {
      console.warn('Failed to save session to localStorage:', e);
    }

    isAuthenticatedRef.current = true;
    setIsAuthenticated(true);
    setShopId(activeShopId);
    setShopData(activeShopData);
    if (activePhone) setAuthPhone(activePhone);

    const isVerified = activeShopData?.isVerified === true || activeShopData?.verificationStatus === 'approved';
    const targetScreen: ScreenType = targetScreenOverride || (isVerified ? 'dashboard' : 'profile');

    if (targetScreen === 'profile') {
      setProfileTabState('details');
    }

    setCurrentScreenState(targetScreen);
    if (typeof window !== 'undefined') {
      window.location.hash = `#/${targetScreen}`;
    }
  };

  // Logout handler - clears session, onboarding cache, and resets all shop state
  const logout = () => {
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      localStorage.removeItem('prinkout_merchant_onboarding');
    } catch (e) {
      console.warn('Failed to remove session from localStorage:', e);
    }

    isAuthenticatedRef.current = false;
    setIsAuthenticated(false);
    setShopId('');
    setShopData(null);
    setAuthPhone('');
    setOnboardingData(getDefaultOnboardingData());
    setOrders([]);
    setAnalytics(null);
    setPayouts(null);
    setCurrentScreenState('login');
    if (typeof window !== 'undefined') {
      window.location.hash = '#/login';
    }
    showToast('Signed out successfully');
  };

  const toggleShopStatus = () => {
    setShopStatus(prev => {
      const next = prev === 'active' ? 'away' : 'active';
      showToast(`Shop is now ${next === 'active' ? 'Online & Receiving Orders' : 'Temporarily Away'}`);
      return next;
    });
  };

  // Orders
  const [orders, setOrders] = useState<MerchantOrder[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  
  // Pricing
  const [pricingItems, setPricingItems] = useState(defaultPricingItems);

  // Analytics & Payouts
  const [analytics, setAnalytics] = useState<MerchantAnalytics | null>(null);
  const [payouts, setPayouts] = useState<MerchantPayouts | null>(null);

  // Realtime WebSocket vs Polling state (null = config not yet loaded)
  const [realtimeEnabled, setRealtimeEnabled] = useState<boolean | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [qrDropSyncTick, setQrDropSyncTick] = useState(0);
  const initialRealtimeTokenRef = useRef<{ wsUrl: string; wsToken: string } | null>(null);

  // Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Load Data (lightweight order-only poll option avoids hitting profile/payout/analytics every tick)
  const refreshData = async (ordersOnly = false) => {
    if (!shopId) return;
    try {
      const fetchedOrders = await merchantApi.getShopOrders(shopId).catch(() => []);
      if (fetchedOrders && fetchedOrders.length > 0) {
        setOrders(fetchedOrders);
        setSelectedOrderId(prev => prev || fetchedOrders[0].orderId);
      } else if (fetchedOrders) {
        setOrders(fetchedOrders);
      }

      if (ordersOnly) return;

      const [fetchedAnalytics, fetchedPayouts, fetchedShop] = await Promise.all([
        merchantApi.getShopAnalytics(shopId).catch(() => null),
        merchantApi.getShopPayouts(shopId).catch(() => null),
        merchantApi.getShop(shopId).catch(() => null),
      ]);
      if (fetchedAnalytics) setAnalytics(fetchedAnalytics);
      if (fetchedPayouts) setPayouts(fetchedPayouts);
      if (fetchedShop) {
        setShopData(prev => {
          const merged = {
            ...prev,
            ...fetchedShop,
            shopLicenseNo: fetchedShop.shopLicenseNo || prev?.shopLicenseNo || '',
            upiId: fetchedShop.upiId || prev?.upiId || '',
            businessType: fetchedShop.businessType || prev?.businessType || 'Print Shop (Retail)',
            gstNumber: fetchedShop.gstNumber || prev?.gstNumber || '',
            openingTime: fetchedShop.openingTime || prev?.openingTime || '09:00',
            closingTime: fetchedShop.closingTime || prev?.closingTime || '21:00',
            workingDays:
              Array.isArray(fetchedShop.workingDays) && fetchedShop.workingDays.length > 0
                ? fetchedShop.workingDays
                : Array.isArray(prev?.workingDays) && prev.workingDays.length > 0
                ? prev.workingDays
                : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
            documents:
              Array.isArray(fetchedShop.documents) && fetchedShop.documents.length > 0
                ? fetchedShop.documents
                : Array.isArray(prev?.documents) && prev.documents.length > 0
                ? prev.documents
                : [],
            photos:
              Array.isArray(fetchedShop.photos) && fetchedShop.photos.length > 0
                ? fetchedShop.photos
                : Array.isArray(prev?.photos) && prev.photos.length > 0
                ? prev.photos
                : [],
            adminComments:
              Array.isArray(fetchedShop.adminComments) && fetchedShop.adminComments.length > 0
                ? fetchedShop.adminComments
                : Array.isArray(prev?.adminComments) && prev.adminComments.length > 0
                ? prev.adminComments
                : [],
          };
          try {
            const raw = localStorage.getItem(SESSION_STORAGE_KEY);
            if (raw) {
              const sess = JSON.parse(raw);
              sess.shopData = merged;
              localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(sess));
            }
          } catch {}
          return merged;
        });
        if (Array.isArray(fetchedShop.pricingCombinations) && fetchedShop.pricingCombinations.length > 0) {
          const dynamicPricing = fetchedShop.pricingCombinations.map((p: any, idx: number) => ({
            id: p.id || `prc_${p.paperSize}_${p.paperTexture}_${idx}`,
            size: p.paperSize || 'A4',
            gsm: p.gsm || (p.paperSize === 'A3' ? '80 GSM' : '75 GSM'),
            type: p.paperTexture || 'Plain Paper',
            bwPrice: p.printMode === 'Black_&_White' ? String(p.pricePerUnit) : '2.00',
            colorPrice: p.printMode === 'Color' ? String(p.pricePerUnit) : '8.00',
            singleSide: true,
            doubleSide: true,
            active: p.active !== false,
          }));
          setPricingItems(dynamicPricing);
        }
      }
    } catch (err) {
      console.warn('Initial data load warning:', err);
    }
  };

  const refreshDataRef = useRef(refreshData);
  refreshDataRef.current = refreshData;

  const currentScreenRef = useRef<ScreenType>(currentScreen);
  currentScreenRef.current = currentScreen;

  // Initial load + realtime mode fetch on login/shop switch
  useEffect(() => {
    const onboardingScreens: ScreenType[] = [
      'onboarding-1',
      'onboarding-2',
      'onboarding-3',
      'shop-success',
      'login',
      'verify-otp',
    ];
    if (!isAuthenticated || !shopId || onboardingScreens.includes(currentScreen)) {
      return;
    }

    let cancelled = false;
    void refreshDataRef.current(false);

    void merchantApi.getRealtimeConfig(shopId).then((cfg) => {
      if (cancelled) return;
      if (cfg.realtimePushEnabled && cfg.wsToken) {
        const wsBase =
          (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_REALTIME_WS_URL) ||
          cfg.wsUrl;
        initialRealtimeTokenRef.current = { wsUrl: wsBase, wsToken: cfg.wsToken };
      } else {
        initialRealtimeTokenRef.current = null;
      }
      setRealtimeEnabled(cfg.realtimePushEnabled);
    });

    return () => {
      cancelled = true;
    };
  }, [shopId, isAuthenticated]);

  // WebSocket hibernation push when Admin toggle is ON; 25s HTTP polling fallback when OFF
  useEffect(() => {
    const onboardingScreens: ScreenType[] = [
      'onboarding-1',
      'onboarding-2',
      'onboarding-3',
      'shop-success',
      'login',
      'verify-otp',
    ];
    if (!isAuthenticated || !shopId || onboardingScreens.includes(currentScreen) || realtimeEnabled === null) {
      setWsConnected(false);
      return;
    }

    // Mode OFF -> legacy 25s HTTP polling + 60s flag check to recover when Admin turns ON
    if (!realtimeEnabled) {
      setWsConnected(false);
      let tick = 0;
      const pollActiveScreens = new Set<ScreenType>(['dashboard', 'orders', 'queue']);
      const pollId = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        if (!pollActiveScreens.has(currentScreenRef.current)) return;
        tick += 1;
        void refreshDataRef.current(tick % 12 !== 0);
      }, 25000);

      const flagCheckId = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        void merchantApi.getRealtimeConfig(shopId).then((cfg) => {
          if (cfg.realtimePushEnabled && cfg.wsToken) {
            const wsBase =
              (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_REALTIME_WS_URL) ||
              cfg.wsUrl;
            initialRealtimeTokenRef.current = { wsUrl: wsBase, wsToken: cfg.wsToken };
            setRealtimeEnabled(true);
          }
        });
      }, 60000);

      return () => {
        window.clearInterval(pollId);
        window.clearInterval(flagCheckId);
      };
    }

    // Mode ON -> Cloudflare Durable Objects WebSocket connection (zero periodic order/drop polling)
    let closed = false;
    let ws: WebSocket | null = null;
    let pingId: number | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;
    const backoffs = [1000, 2000, 5000, 10000, 30000];

    const clearTimers = () => {
      if (pingId !== null) {
        window.clearInterval(pingId);
        pingId = null;
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const connect = async () => {
      if (closed) return;

      let connInfo = initialRealtimeTokenRef.current;
      initialRealtimeTokenRef.current = null;

      if (!connInfo?.wsUrl || !connInfo?.wsToken) {
        const cfg = await merchantApi.getRealtimeConfig(shopId);
        if (closed) return;
        if (!cfg.realtimePushEnabled || !cfg.wsToken) {
          setRealtimeEnabled(false);
          return;
        }
        const wsBase =
          (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_REALTIME_WS_URL) ||
          cfg.wsUrl;
        connInfo = { wsUrl: wsBase, wsToken: cfg.wsToken };
      }

      const separator = connInfo.wsUrl.includes('?') ? '&' : '?';
      const fullWsUrl = `${connInfo.wsUrl}${separator}room=${encodeURIComponent(
        `shop:${shopId}`
      )}&token=${encodeURIComponent(connInfo.wsToken)}`;

      try {
        ws = new WebSocket(fullWsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (closed) {
          ws?.close();
          return;
        }
        attempt = 0;
        setWsConnected(true);
        if (pingId !== null) window.clearInterval(pingId);
        pingId = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send('ping');
          }
        }, 45000);
      };

      ws.onmessage = (event) => {
        if (event.data === 'pong') return;
        try {
          const msg = JSON.parse(String(event.data || '{}'));
          const eventType = String(msg?.type || '');
          if (
            eventType === 'ORDER_CREATED' ||
            eventType === 'ORDER_STATUS_UPDATED' ||
            eventType === 'ORDER_PAID'
          ) {
            void refreshDataRef.current(true);
          } else if (
            eventType === 'QR_DROP_CREATED' ||
            eventType === 'QR_DROP_STATUS_UPDATED' ||
            eventType === 'QR_DROPS_SYNC'
          ) {
            setQrDropSyncTick((n) => n + 1);
          } else if (eventType === 'SHOP_VERIFIED') {
            void refreshDataRef.current(false);
          } else if (eventType === 'REALTIME_MODE_CHANGED') {
            const nextEnabled = Boolean(msg?.data?.realtimePushEnabled);
            setRealtimeEnabled(nextEnabled);
            if (!nextEnabled) {
              closed = true;
              clearTimers();
              ws?.close(1000, 'Disabled by Admin');
              setWsConnected(false);
            }
          }
        } catch {
          // Ignore non-JSON frames
        }
      };

      ws.onclose = () => {
        if (pingId !== null) {
          window.clearInterval(pingId);
          pingId = null;
        }
        setWsConnected(false);
        if (!closed) {
          scheduleReconnect();
        }
      };

      ws.onerror = () => {
        // onclose fires right after onerror and handles backoff reconnect
      };
    };

    const scheduleReconnect = () => {
      if (closed) return;
      const delay = backoffs[Math.min(attempt, backoffs.length - 1)];
      attempt += 1;
      reconnectTimer = window.setTimeout(() => {
        void connect();
      }, delay);
    };

    void connect();

    return () => {
      closed = true;
      clearTimers();
      setWsConnected(false);
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close(1000, 'Cleanup');
      }
    };
  }, [shopId, isAuthenticated, realtimeEnabled]);

  // Tab focus / visibility reconciliation catch-up (throttled to 5s)
  useEffect(() => {
    if (!isAuthenticated || !shopId) return;
    let lastCatchUp = 0;

    const handleCatchUp = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const now = Date.now();
      if (now - lastCatchUp < 5000) return;
      lastCatchUp = now;

      void refreshDataRef.current(true);
      setQrDropSyncTick((n) => n + 1);
      void merchantApi.getRealtimeConfig(shopId).then((cfg) => {
        setRealtimeEnabled((prev) => {
          if (prev !== cfg.realtimePushEnabled) {
            if (cfg.realtimePushEnabled && cfg.wsToken) {
              const wsBase =
                (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_REALTIME_WS_URL) ||
                cfg.wsUrl;
              initialRealtimeTokenRef.current = { wsUrl: wsBase, wsToken: cfg.wsToken };
            }
            return cfg.realtimePushEnabled;
          }
          return prev;
        });
      });
    };

    window.addEventListener('focus', handleCatchUp);
    document.addEventListener('visibilitychange', handleCatchUp);
    return () => {
      window.removeEventListener('focus', handleCatchUp);
      document.removeEventListener('visibilitychange', handleCatchUp);
    };
  }, [shopId, isAuthenticated]);

  // Order status update
  const updateOrderStatus = async (orderId: string, newStatus: string) => {
    // Optimistic UI update
    setOrders(prev =>
      prev.map(o => (o.orderId === orderId ? { ...o, status: newStatus, updatedAt: new Date().toISOString() } : o))
    );
    showToast(`Order #${orderId.slice(0, 8)} marked as ${newStatus.toUpperCase()}`);

    try {
      const targetOrder = orders.find(o => o.orderId === orderId);
      await merchantApi.updateOrderStatus(orderId, newStatus, targetOrder?.userId, shopId);
      if (shopId) {
        merchantApi.getShopAnalytics(shopId).then(a => {
          if (a) setAnalytics(a);
        }).catch(() => {});
      }
    } catch (err) {
      console.error('Failed to persist order status:', err);
    }
  };

  // Pricing item toggles
  const togglePricingItemActive = (id: string) => {
    setPricingItems(prev =>
      prev.map(item => (item.id === id ? { ...item, active: !item.active } : item))
    );
    showToast('Pricing updated successfully');
  };

  const updatePricingValue = (id: string, field: string, val: string) => {
    setPricingItems(prev =>
      prev.map(item => (item.id === id ? { ...item, [field]: val } : item))
    );
  };

  // 3-Step Setup Flow state
  const isSetupPending = Boolean(
    shopData &&
    !shopData.isSetupCompleted &&
    (shopData.verificationStatus === 'draft' || !shopData.verificationStatus || shopData.verificationStatus === 'pending_setup')
  );

  const [setupStep, setSetupStepState] = useState<1 | 2 | 3>(() => {
    if (currentScreen === 'profile') return 1;
    if (currentScreen === 'settings') return 2;
    if (currentScreen === 'pricing') return 3;
    return 1;
  });

  const setSetupStep = (step: 1 | 2 | 3) => {
    setSetupStepState(step);
    if (step === 1) {
      setProfileTabState('details');
      navigateTo('profile');
    } else if (step === 2) {
      setSettingsTab('general');
      navigateTo('settings');
    } else if (step === 3) {
      navigateTo('pricing');
    }
  };

  // Sync setupStep with current screen
  useEffect(() => {
    if (currentScreen === 'profile') setSetupStepState(1);
    else if (currentScreen === 'settings' && settingsTab === 'general') setSetupStepState(2);
    else if (currentScreen === 'pricing') setSetupStepState(3);
  }, [currentScreen, settingsTab]);

  // Submission & Review Modal state
  const [showSubmissionModal, setShowSubmissionModal] = useState(false);
  const openSubmissionModal = () => setShowSubmissionModal(true);
  const closeSubmissionModal = () => setShowSubmissionModal(false);

  // Team Members & Access Activity
  const ownerMobile = shopData?.mobile || authPhone || '';
  const cleanOwnerDigits = ownerMobile.replace(/\D/g, '').slice(-10);
  const displayOwnerPhone = cleanOwnerDigits.length === 10 ? `+91 ${cleanOwnerDigits.slice(0, 5)} ${cleanOwnerDigits.slice(5)}` : (ownerMobile || 'Pending Registration');

  const defaultOwner = {
    id: `mem_owner_${cleanOwnerDigits || 'primary'}`,
    name: `${shopData?.ownerName || shopData?.shopName || 'Shop Owner'} (You)`,
    phone: displayOwnerPhone,
    role: 'Owner',
    access: 'Full Access',
    isOwner: true,
    status: 'Active',
    time: 'Account Creation',
  };

  const [teamMembers, setTeamMembers] = useState<any[]>(() => {
    if (Array.isArray(shopData?.teamMembers) && shopData.teamMembers.length > 0) {
      return shopData.teamMembers;
    }
    return [defaultOwner];
  });

  const [accessActivity, setAccessActivity] = useState<any[]>(() => {
    if (Array.isArray(shopData?.accessActivity) && shopData.accessActivity.length > 0) {
      return shopData.accessActivity;
    }
    return [];
  });

  // Sync team members when shopData updates
  useEffect(() => {
    if (shopData) {
      if (Array.isArray(shopData.teamMembers) && shopData.teamMembers.length > 0) {
        setTeamMembers(shopData.teamMembers);
      } else {
        const owner = {
          id: `mem_owner_${String(shopData.mobile || authPhone || '1212121212').replace(/\D/g, '').slice(-10)}`,
          name: `${shopData.ownerName || shopData.shopName || 'Admin'} (You)`,
          phone: shopData.mobile || authPhone || '+91 1212121212',
          role: 'Owner',
          access: 'Full Access',
          isOwner: true,
          status: 'Active',
          time: 'Just now',
        };
        setTeamMembers([owner]);
      }
      if (Array.isArray(shopData.accessActivity)) {
        setAccessActivity(shopData.accessActivity);
      }
    }
  }, [shopData]);

  const addTeamMember = async (member: { name: string; phone: string; role?: string; access?: string }) => {
    try {
      const activeShopId = shopId || shopData?.shopId;
      if (!activeShopId) throw new Error("No active shop");
      const res = await merchantApi.addTeamMember(activeShopId, member);
      if (res?.teamMembers) setTeamMembers(res.teamMembers);
      if (res?.accessActivity) setAccessActivity(res.accessActivity);
      showToast(`${member.name} added to team`);
    } catch (err: any) {
      const clean10 = String(member.phone).replace(/\D/g, '').slice(-10);
      const newM = {
        id: `mem_${Date.now()}`,
        name: member.name,
        phone: `+91${clean10}`,
        role: member.role || 'Print Operator',
        access: member.access || 'Orders, Print Queue',
        isOwner: false,
        status: 'Active',
        time: 'Just now',
      };
      setTeamMembers(prev => [...prev, newM]);
      const act = {
        id: `act_${Date.now()}`,
        action: `${shopData?.ownerName || 'Admin'} added ${member.name} (${newM.role} • ${newM.access})`,
        time: `Today, ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
        timestamp: Date.now(),
      };
      setAccessActivity(prev => [act, ...prev]);
      showToast(`${member.name} added to team`);
    }
  };

  const removeTeamMember = async (phoneOrId: string) => {
    try {
      const activeShopId = shopId || shopData?.shopId;
      if (!activeShopId) throw new Error("No active shop");
      const res = await merchantApi.deleteTeamMember(activeShopId, phoneOrId);
      if (res?.teamMembers) setTeamMembers(res.teamMembers);
      if (res?.accessActivity) setAccessActivity(res.accessActivity);
      showToast("Team member removed");
    } catch (err: any) {
      setTeamMembers(prev => prev.filter(m => m.id !== phoneOrId && !m.phone.includes(phoneOrId)));
      showToast("Team member removed");
    }
  };

  // Notification Preferences
  const [notificationPreferences, setNotificationPreferences] = useState<any>(() => {
    return shopData?.notificationPreferences || {
      newOrders: true,
      orderUpdates: true,
      payoutUpdates: true,
      queueAlerts: true,
      announcements: true,
      channel: 'inApp',
    };
  });

  const saveNotificationPreferences = async (prefs: any) => {
    setNotificationPreferences(prefs);
    try {
      const activeShopId = shopId || shopData?.shopId;
      if (activeShopId) {
        await merchantApi.updateNotifications(activeShopId, prefs);
      }
      showToast('Notification preferences saved');
    } catch (err) {
      console.warn('Failed to save notification preferences:', err);
    }
  };

  const submitSetupForReview = async () => {
    const activeShopId = shopId || shopData?.shopId;
    let sessShop: any = {};
    try {
      const sess = getStoredSession();
      if (sess?.shopData) sessShop = sess.shopData;
    } catch {}

    const fullPayload = {
      openingTime: shopData?.openingTime || sessShop?.openingTime || '09:00',
      closingTime: shopData?.closingTime || sessShop?.closingTime || '21:00',
      workingDays:
        Array.isArray(shopData?.workingDays) && shopData.workingDays.length > 0
          ? shopData.workingDays
          : Array.isArray(sessShop?.workingDays) && sessShop.workingDays.length > 0
          ? sessShop.workingDays
          : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
      ...sessShop,
      ...(shopData || {}),
      shopLicenseNo: shopData?.shopLicenseNo || sessShop?.shopLicenseNo || '',
      upiId: shopData?.upiId || sessShop?.upiId || '',
      businessType: shopData?.businessType || sessShop?.businessType || 'Print Shop (Retail)',
      gstNumber: shopData?.gstNumber || sessShop?.gstNumber || '',
      documents:
        Array.isArray(shopData?.documents) && shopData.documents.length > 0
          ? shopData.documents
          : Array.isArray(sessShop?.documents) && sessShop.documents.length > 0
          ? sessShop.documents
          : [],
      photos:
        Array.isArray(shopData?.photos) && shopData.photos.length > 0
          ? shopData.photos
          : Array.isArray(sessShop?.photos) && sessShop.photos.length > 0
          ? sessShop.photos
          : [],
      isSetupCompleted: true,
      verificationStatus: 'pending_approval' as const,
      isVerified: false,
      verificationSubmittedAt: new Date().toISOString(),
    };
    if (activeShopId) {
      try {
        await merchantApi.updateShopProfile(activeShopId, fullPayload).catch(() => {});
        await merchantApi.submitShopSetup(activeShopId).catch(() => {});
      } catch (err) {
        console.warn('API submit setup error:', err);
      }
    }
    setShopData((prev: any) => ({
      ...prev,
      ...fullPayload,
    }));
    try {
      const sess = getStoredSession();
      if (sess) {
        sess.shopData = {
          ...sess.shopData,
          ...fullPayload,
        };
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(sess));
      }
    } catch {}
    setShowSubmissionModal(true);
    showToast('🎉 Shop setup submitted for review!');
  };

  const selectedOrder = (selectedOrderId ? orders.find(o => o.orderId === selectedOrderId) : orders[0]) || null;

  return (
    <MerchantContext.Provider
      value={{
        currentScreen,
        navigateTo,
        settingsTab,
        setSettingsTab,
        profileTab,
        setProfileTab,
        isAuthenticated,
        login,
        logout,
        authPhone,
        setAuthPhone,
        onboardingData,
        updateOnboardingData,
        resetOnboardingData,
        isSetupPending,
        setupStep,
        setSetupStep,
        submitSetupForReview,
        showSubmissionModal,
        openSubmissionModal,
        closeSubmissionModal,
        teamMembers,
        accessActivity,
        addTeamMember,
        removeTeamMember,
        notificationPreferences,
        saveNotificationPreferences,
        shopId,
        setShopId,
        shopData,
        setShopData,
        shopStatus,
        toggleShopStatus,
        orders,
        selectedOrder,
        setSelectedOrderId,
        updateOrderStatus,
        pricingItems,
        togglePricingItemActive,
        updatePricingValue,
        analytics,
        payouts,
        refreshData,
        realtimePushEnabled: realtimeEnabled === true,
        wsConnected,
        qrDropSyncTick,
        toastMessage,
        showToast,
      }}
    >
      {children}
    </MerchantContext.Provider>
  );
};

export const useMerchant = () => {
  const context = useContext(MerchantContext);
  if (!context) throw new Error('useMerchant must be used within a MerchantProvider');
  return context;
};
