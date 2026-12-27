import axios from 'axios';
import { PDFDocument } from 'pdf-lib';
import { isKnownServiceablePincode, resolveCityFromLocation } from '../utils/locationUtils';

export const API_BASE = (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL)
  ? `${(import.meta as any).env.VITE_API_BASE_URL}/api/v1`
  : 'http://localhost:5000/api/v1';

/**
 * Normalizes backend order statuses (including paid 'accepted' / 'placed') into UI pipeline stages.
 */
export function normalizeOrderStatus(status?: string): string {
  const raw = (status || 'received').toLowerCase().trim();
  if (raw === 'pending' || raw === 'accepted' || raw === 'placed' || raw === 'paid') return 'received';
  if (raw === 'in_progress') return 'printing';
  if (raw === 'ready_for_pickup') return 'ready';
  if (raw === 'delivered') return 'completed';
  return raw;
}

function isProtectedS3Url(url?: string): boolean {
  if (!url) return false;
  if (url.includes('/files/document-preview') || url.includes('/files/proxy')) return false;
  return (url.includes('.s3.') && url.includes('amazonaws.com')) || url.startsWith('shops/') || url.startsWith('uploads/');
}

/**
 * Resolves protected S3 URLs/keys through the backend signed document-preview endpoint.
 */
export function resolveFilePreviewUrl(
  url?: string,
  opts?: { download?: boolean; filename?: string; format?: 'json' | 'redirect' }
): string {
  if (!url) return '';
  if (isProtectedS3Url(url)) {
    const params = new URLSearchParams({ url });
    if (opts?.download) params.set('download', '1');
    if (opts?.filename) params.set('filename', opts.filename);
    if (opts?.format === 'json') params.set('format', 'json');
    return `${API_BASE}/files/document-preview?${params.toString()}`;
  }
  return url;
}

async function resolveDownloadTargetUrl(
  fileUrl?: string,
  fileName?: string,
  download = true,
  onNotify?: (msg: string) => void
): Promise<string | null> {
  if (!fileUrl) {
    const msg = 'File download URL is not available for this document.';
    onNotify ? onNotify(msg) : alert(msg);
    return null;
  }

  if (!isProtectedS3Url(fileUrl)) {
    return fileUrl;
  }

  try {
    const lookupUrl = resolveFilePreviewUrl(fileUrl, { download, filename: fileName, format: 'json' });
    const res = await fetch(lookupUrl);
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.data?.url) {
      const errMsg = json?.error || 'File could not be retrieved from storage.';
      onNotify ? onNotify(errMsg) : alert(errMsg);
      return null;
    }
    return json.data.url;
  } catch {
    return resolveFilePreviewUrl(fileUrl, { download, filename: fileName });
  }
}

function triggerBrowserDownload(href: string, fileName: string): void {
  const link = document.createElement('a');
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Downloads a protected S3 or external asset cleanly via presigned URL resolution.
 */
export async function downloadOrderOrAssetFile(
  fileUrl?: string,
  fileName?: string,
  onNotify?: (msg: string) => void
): Promise<void> {
  const targetUrl = await resolveDownloadTargetUrl(fileUrl, fileName, true, onNotify);
  if (!targetUrl) return;
  triggerBrowserDownload(targetUrl, fileName || 'document.pdf');
}

/**
 * Downloads a PDF containing only the requested 1-based page numbers from a multi-page S3 PDF.
 * Falls back to full-document download if fetching or splitting fails.
 */
export async function downloadPdfPageSubset(
  fileUrl?: string,
  fileName?: string,
  pageNumbers?: number[],
  onNotify?: (msg: string) => void
): Promise<void> {
  if (!pageNumbers || pageNumbers.length === 0) {
    return downloadOrderOrAssetFile(fileUrl, fileName, onNotify);
  }

  const targetUrl = await resolveDownloadTargetUrl(fileUrl, fileName, false, onNotify);
  if (!targetUrl) return;

  try {
    const res = await fetch(targetUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = await res.arrayBuffer();
    const srcDoc = await PDFDocument.load(bytes);
    const totalPages = srcDoc.getPageCount();
    const indices = pageNumbers
      .map(n => n - 1)
      .filter(idx => idx >= 0 && idx < totalPages);

    if (indices.length === 0 || indices.length === totalPages) {
      return downloadOrderOrAssetFile(fileUrl, fileName, onNotify);
    }

    const outDoc = await PDFDocument.create();
    const copiedPages = await outDoc.copyPages(srcDoc, indices);
    copiedPages.forEach(page => outDoc.addPage(page));
    const outBytes = await outDoc.save();
    const blob = new Blob([new Uint8Array(outBytes)], { type: 'application/pdf' });
    const blobUrl = URL.createObjectURL(blob);
    triggerBrowserDownload(blobUrl, fileName || 'split-pages.pdf');
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  } catch {
    await downloadOrderOrAssetFile(fileUrl, fileName, onNotify);
  }
}

export const apiClient = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Intercept error responses to provide clean error messages
apiClient.interceptors.response.use(
  response => response,
  error => {
    const serverError =
      error.response?.data?.error ||
      error.response?.data?.message ||
      (error.code === 'ECONNABORTED' ? 'Request timed out' : error.message);
    const customError = new Error(serverError);
    (customError as any).response = error.response;
    (customError as any).status = error.response?.status;
    return Promise.reject(customError);
  }
);

export interface MerchantOrder {
  orderId: string;
  userId: string;
  shopId: string;
  customerName?: string;
  customerPhone?: string;
  customerType?: string;
  serviceType?: string;
  specs?: string;
  paperSize?: string;
  paperType?: string;
  colorMode?: string;
  sides?: string;
  copies?: number;
  binding?: string;
  instructions?: string;
  files?: Array<{
    fileName: string;
    fileUrl: string;
    fileSize?: string;
    pages?: number;
    copies?: number;
    paperSize?: string;
    paperType?: string;
    color?: string;
    colorMode?: string;
  }>;
  totalPrice: number;
  paymentStatus: string;
  paymentMethod: string;
  paymentRef?: string;
  status: string;
  timeAgo?: string;
  createdAt?: string;
  updatedAt?: string;
  pickupDetails?: {
    pickupDate: string;
    pickupLocation: string;
  };
  deliveryDetails?: {
    deliveryDate: string;
    deliveryAddress: string;
  };
  orderDetails?: {
    quantity: number;
    totalPrice: number;
    paymentMethod: string;
  };
}

export interface MerchantAnalytics {
  today: {
    ordersCount: number;
    ordersChangePct: number;
    revenue: number;
    revenueChangePct: number;
    inPrinting: number;
    overduePrinting: number;
    readyForPickup: number;
    pendingPickupAlerts: number;
  };
  pipeline: {
    received: number;
    printing: number;
    ready: number;
    completed: number;
  };
  summaryMetrics: {
    totalRevenue: number;
    totalOrders: number;
    avgOrderValue: number;
    repeatCustomerRate: number;
  };
  revenueTrend: Array<{ day: string; amount: number }>;
  serviceBreakdown: Array<{ name: string; percentage: number; revenue: number }>;
  topServices: Array<{ service: string; orders: number; revenue: number; growth: string }>;
  insights: string[];
}

export interface MerchantPayouts {
  totalSales: number;
  platformFeeRate: number;
  platformFee: number;
  netEarnings: number;
  nextPayoutAmount: number;
  nextPayoutDate: string;
  bankAccount: {
    bankName: string;
    accountNumberMasked: string;
    holderName: string;
    ifsc: string;
    status: string;
  };
  payoutSettings: {
    autoDailySettlement: boolean;
    instantPayoutEnabled: boolean;
    minimumPayoutThreshold: number;
  };
  weeklyEarnings: Array<{ date: string; amount: number }>;
  recentPayouts: Array<{ payoutId: string; date: string; amount: number; status: string; utr: string }>;
}

export const merchantApi = {
  // Auth
  async isExistingShop(mobile: string): Promise<boolean> {
    try {
      const cleanDigits = String(mobile).replace(/\D/g, '').slice(-10);
      const canonicalPhone = `+91${cleanDigits}`;
      const res = await apiClient.get(`/shops/auth/existing-shop/${encodeURIComponent(canonicalPhone)}`);
      return res.data?.data === true;
    } catch {
      return false;
    }
  },

  async sendLoginOTP(mobile: string) {
    const cleanDigits = String(mobile).replace(/\D/g, '').slice(-10);
    const canonicalPhone = `+91${cleanDigits}`;
    const res = await apiClient.post('/shops/auth/login', { mobile: canonicalPhone });
    return res.data;
  },

  async verifyOTP(mobile: string, otp: string) {
    const cleanDigits = String(mobile).replace(/\D/g, '').slice(-10);
    const canonicalPhone = `+91${cleanDigits}`;
    const res = await apiClient.post('/shops/auth/verifyOTP', { mobile: canonicalPhone, otp });
    return res.data;
  },

  async registerShop(shopData: any) {
    const cleanDigits = String(shopData.mobile || '').replace(/\D/g, '').slice(-10);
    const canonicalPhone = `+91${cleanDigits}`;
    const payload = { ...shopData, mobile: canonicalPhone };
    const res = await apiClient.post('/shops/auth/register', payload);
    return res.data;
  },

  // Shop Profile
  async getShop(shopId: string) {
    const res = await apiClient.get(`/shops/${shopId}`);
    return res.data?.data;
  },

  async updateShopProfile(shopId: string, data: any) {
    const res = await apiClient.put(`/shops/${shopId}/profile`, data);
    return res.data?.data;
  },

  async sendShopForVerification(shopId: string, profileData?: any) {
    const isResubmit = Boolean(
      profileData?.isResubmitted ||
      profileData?.verificationStatus === 'resubmitted' ||
      (Array.isArray(profileData?.adminComments) && profileData.adminComments.length > 0)
    );
    const payload = {
      ...profileData,
      verificationStatus: isResubmit ? 'resubmitted' : 'pending_approval',
      isResubmitted: isResubmit,
      resubmittedAt: isResubmit ? new Date().toISOString() : profileData?.resubmittedAt,
      isVerified: false,
      verificationSubmittedAt: new Date().toISOString(),
    };
    const res = await apiClient.put(`/shops/${shopId}/profile`, payload);
    return res.data?.data;
  },

  async approveShopVerification(shopId: string) {
    const payload = {
      verificationStatus: 'approved',
      isVerified: true,
      verifiedAt: new Date().toISOString(),
    };
    const res = await apiClient.put(`/shops/${shopId}/profile`, payload);
    return res.data?.data;
  },

  async rejectShopVerification(shopId: string, reason?: string) {
    const payload = {
      verificationStatus: 'rejected',
      isVerified: false,
      rejectionReason: reason || 'Incomplete business documents',
    };
    const res = await apiClient.put(`/shops/${shopId}/profile`, payload);
    return res.data?.data;
  },

  // Orders
  async getShopOrders(shopId: string): Promise<MerchantOrder[]> {
    const res = await apiClient.get(`/orders/shop/${shopId}?limit=100`);
    return res.data?.data?.orders || [];
  },

  async updateOrderStatus(orderId: string, status: string, userId?: string, shopId?: string) {
    const res = await apiClient.put(`/orders/update-status/${orderId}`, {
      status,
      userId: userId || 'user_demo',
      shopId: shopId,
    });
    return res.data;
  },

  // Analytics
  async getShopAnalytics(shopId: string): Promise<MerchantAnalytics> {
    const res = await apiClient.get(`/shops/${shopId}/analytics`);
    return res.data?.data;
  },

  // Payouts
  async getShopPayouts(shopId: string): Promise<MerchantPayouts> {
    const res = await apiClient.get(`/shops/${shopId}/payouts`);
    return res.data?.data;
  },

  // Team Members
  async getTeamMembers(shopId: string) {
    const res = await apiClient.get(`/shops/${shopId}/team-members`);
    return res.data?.data;
  },

  async addTeamMember(shopId: string, member: { name: string; phone: string; role?: string; access?: string }) {
    const res = await apiClient.post(`/shops/${shopId}/team-members`, member);
    return res.data?.data;
  },

  async deleteTeamMember(shopId: string, memberPhone: string) {
    const res = await apiClient.delete(`/shops/${shopId}/team-members/${encodeURIComponent(memberPhone)}`);
    return res.data?.data;
  },

  // Notifications
  async getNotifications(shopId: string) {
    const res = await apiClient.get(`/shops/${shopId}/notifications`);
    return res.data?.data;
  },

  async updateNotifications(shopId: string, prefs: any) {
    const res = await apiClient.put(`/shops/${shopId}/notifications`, prefs);
    return res.data?.data;
  },

  // Setup Completion
  async submitShopSetup(shopId: string) {
    const res = await apiClient.post(`/shops/${shopId}/submit-setup`);
    return res.data?.data;
  },

  // Serviceability & Coverage
  async checkServiceability(pincode: string) {
    const cleanPin = String(pincode || '').trim().replace(/\D/g, '');
    const isKnown = isKnownServiceablePincode(cleanPin);

    try {
      const res = await apiClient.get(`/serviceability/check?pincode=${encodeURIComponent(cleanPin)}`);
      const data = res.data?.data;
      if (data) {
        if (isKnown) {
          return {
            ...data,
            serviceable: true,
            status: 'ACTIVE',
          };
        }
        return data;
      }
    } catch {
      // Fallback if network call fails or times out
      if (isKnown) {
        return {
          serviceable: true,
          status: 'ACTIVE',
          pincode: cleanPin,
          location: {
            pincode: cleanPin,
            city: resolveCityFromLocation(cleanPin),
            area: cleanPin === '600028' ? 'RA Puram / Mandaveli' : 'Active Launch Hub',
            active: true,
          },
          message: `Service is active in ${resolveCityFromLocation(cleanPin)} (${cleanPin})`,
        };
      }
      return { serviceable: false, status: 'COMING_SOON', message: 'Unable to verify location' };
    }
  },

  async getServiceableLocations() {
    try {
      const res = await apiClient.get('/serviceability/locations');
      return res.data?.data || [];
    } catch {
      return [];
    }
  },

  // Merchant QR Drop endpoints
  async getQrDropStatus(shopId: string) {
    const res = await apiClient.get(`/qr-drops/merchant/${encodeURIComponent(shopId)}/status`);
    return res.data?.data;
  },

  async attachMerchantQr(shopId: string, qrId: string) {
    const res = await apiClient.post('/qr-drops/merchant/attach', { shopId, qrId });
    return res.data?.data;
  },

  async getMerchantQrDrops(shopId: string, status: 'received' | 'completed' | 'all' = 'all') {
    const res = await apiClient.get(`/qr-drops/merchant/${encodeURIComponent(shopId)}/drops`, {
      params: { status },
    });
    return res.data?.data;
  },

  async updateQrDropStatus(dropId: string, status: 'received' | 'completed') {
    const res = await apiClient.patch(`/qr-drops/${encodeURIComponent(dropId)}/status`, { status });
    return res.data?.data;
  },

  async getRealtimeConfig(shopId: string): Promise<{
    realtimePushEnabled: boolean;
    wsUrl: string;
    wsToken?: string;
    updatedAt?: string;
  }> {
    try {
      const res = await apiClient.get('/realtime/config', {
        params: shopId ? { shopId } : undefined,
      });
      const data = res.data?.data;
      return {
        realtimePushEnabled: Boolean(data?.realtimePushEnabled),
        wsUrl: String(data?.wsUrl || ''),
        wsToken: data?.wsToken ? String(data.wsToken) : undefined,
        updatedAt: data?.updatedAt,
      };
    } catch {
      return { realtimePushEnabled: false, wsUrl: '' };
    }
  },
};
