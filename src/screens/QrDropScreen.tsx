import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  QrCode,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useMerchant } from '../context/MerchantContext';
import { downloadOrderOrAssetFile, merchantApi } from '../services/api';
import { generateMerchantStandeePdfBytes, triggerPdfDownload } from '../utils/qrStandeePdf';
import { theme } from '../theme';

interface QrDropItem {
  dropId: string;
  pickupCode: string;
  qrId: string;
  shopId: string;
  shopName: string;
  customerLabel?: string;
  customerPhone?: string;
  note?: string;
  status: 'received' | 'completed';
  files: Array<{
    fileName: string;
    s3Key?: string;
    fileUrl?: string;
    fileSizeBytes?: number;
    mimeType?: string;
    expired?: boolean;
  }>;
  createdAt: string;
  completedAt?: string;
  expiresAt: string;
  filesExpired?: boolean;
}

interface QrDropAnalytics {
  activeReceivedDrops: number;
  activeCompletedDrops: number;
  activeReceivedFiles: number;
  activeCompletedFiles: number;
  totalDropsReceived: number;
  totalFilesReceived: number;
  totalDropsCompleted: number;
  totalFilesCompleted: number;
  todayDropsReceived: number;
  todayFilesReceived: number;
  todayDropsCompleted: number;
  todayFilesCompleted: number;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return 'File';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatExpiryCountdown(expiresAt?: string): string {
  if (!expiresAt) return 'Auto-deletes at 12 AM (24h)';
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return 'Scheduled for 12 AM cleanup';
  const hrs = Math.floor(diffMs / (1000 * 60 * 60));
  const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
  return `${hrs}h ${mins}m left before auto-delete`;
}

export const QrDropScreen: React.FC = () => {
  const { shopId, shopData, showToast, realtimePushEnabled, wsConnected, qrDropSyncTick } = useMerchant();

  const [loadingStatus, setLoadingStatus] = useState(true);
  const [isVerified, setIsVerified] = useState<boolean>(false);
  const [attachedQr, setAttachedQr] = useState<any | null>(null);

  // First-time QR attachment UI state
  const [qrInput, setQrInput] = useState('');
  const [attaching, setAttaching] = useState(false);
  const [scanningCamera, setScanningCamera] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  // Runnable QR Drop dashboard state
  const [drops, setDrops] = useState<QrDropItem[]>([]);
  const [analytics, setAnalytics] = useState<QrDropAnalytics | null>(null);
  const [loadingDrops, setLoadingDrops] = useState(false);
  const [statusTab, setStatusTab] = useState<'received' | 'completed'>('received');
  const [searchQuery, setSearchQuery] = useState('');
  const [updatingDropId, setUpdatingDropId] = useState<string | null>(null);
  const [standeeModalDataUrl, setStandeeModalDataUrl] = useState<string | null>(null);

  const stopCameraScanner = () => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    setScanningCamera(false);
  };

  useEffect(() => {
    return () => stopCameraScanner();
  }, []);

  const loadDrops = async () => {
    if (!shopId) return;
    setLoadingDrops(true);
    try {
      const res = await merchantApi.getMerchantQrDrops(shopId, 'all');
      setDrops(res?.drops || []);
      setAnalytics(res?.analytics || null);
    } catch (err: any) {
      showToast(err?.message || 'Could not load QR Drop submissions');
    } finally {
      setLoadingDrops(false);
    }
  };

  const loadStatus = async () => {
    if (!shopId) return;
    setLoadingStatus(true);
    try {
      const statusRes = await merchantApi.getQrDropStatus(shopId);
      const localVerified =
        shopData?.isVerified === true ||
        shopData?.verificationStatus === 'approved' ||
        shopData?.verificationStatus === 'verified';
      setIsVerified(Boolean(statusRes?.isVerified || localVerified));
      if (statusRes?.attached && statusRes?.qr) {
        setAttachedQr(statusRes.qr);
        await loadDrops();
      } else {
        setAttachedQr(null);
      }
    } catch (err: any) {
      showToast(err?.message || 'Could not check QR Drop status');
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, [shopId]);

  // Instant push refresh via shared MerchantContext WebSocket (or focus reconciliation)
  useEffect(() => {
    if (qrDropSyncTick > 0 && attachedQr && shopId) {
      void loadDrops();
    }
  }, [qrDropSyncTick]);

  // Legacy 20-second polling fallback ONLY when Admin WebSocket Push toggle is OFF
  useEffect(() => {
    if (!attachedQr || !shopId || realtimePushEnabled) return;
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadDrops();
    }, 20000);
    return () => window.clearInterval(id);
  }, [attachedQr, shopId, realtimePushEnabled]);

  const handleAttachQr = async (codeOverride?: string) => {
    const code = (codeOverride ?? qrInput).trim();
    if (!code) {
      showToast('Please enter or scan the QR Code ID printed on your standee.');
      return;
    }
    setAttaching(true);
    try {
      const res = await merchantApi.attachMerchantQr(shopId, code);
      stopCameraScanner();
      setAttachedQr(res.qr);
      setQrInput('');
      showToast(`QR Standee ${res.qr.qrId} linked and activated!`);
      await loadDrops();
    } catch (err: any) {
      showToast(err?.message || 'Failed to attach QR standee');
    } finally {
      setAttaching(false);
    }
  };

  const startCameraScanner = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('Camera scanning is unavailable on this browser. Enter the QR ID manually.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
      });
      streamRef.current = stream;
      setScanningCamera(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 100);

      scanTimerRef.current = window.setInterval(() => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || video.readyState < 2) return;
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (!w || !h) return;
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const decoded = jsQR(imageData.data, w, h);
        if (decoded?.data) {
          stopCameraScanner();
          setQrInput(decoded.data);
          void handleAttachQr(decoded.data);
        }
      }, 300);
    } catch {
      showToast('Camera permission denied. Enter the QR ID printed on your standee.');
    }
  };

  const handleToggleDropStatus = async (drop: QrDropItem) => {
    const nextStatus: 'received' | 'completed' = drop.status === 'received' ? 'completed' : 'received';
    setUpdatingDropId(drop.dropId);
    try {
      await merchantApi.updateQrDropStatus(drop.dropId, nextStatus);
      showToast(
        nextStatus === 'completed'
          ? `Drop #${drop.pickupCode} marked completed!`
          : `Drop #${drop.pickupCode} moved back to Received`
      );
      await loadDrops();
    } catch (err: any) {
      showToast(err?.message || 'Failed to update status');
    } finally {
      setUpdatingDropId(null);
    }
  };

  const handleDownloadStandee = async () => {
    if (!attachedQr) return;
    try {
      const bytes = await generateMerchantStandeePdfBytes({
        qrId: attachedQr.qrId,
        dropUrl: attachedQr.dropUrl,
        shopName: shopData?.shopName || attachedQr.shopName,
        city: shopData?.city || attachedQr.city,
      });
      triggerPdfDownload(bytes, `prinkout-standee-${attachedQr.qrId}.pdf`);
    } catch {
      showToast('Could not generate Standee PDF');
    }
  };

  const openStandeePreview = async () => {
    if (!attachedQr) return;
    const url = await QRCode.toDataURL(attachedQr.dropUrl, {
      width: 320,
      margin: 1,
      errorCorrectionLevel: 'H',
    });
    setStandeeModalDataUrl(url);
  };

  if (loadingStatus) {
    return (
      <div
        style={{
          backgroundColor: theme.colors.creamCard,
          border: `1px solid ${theme.colors.creamCardBorder}`,
          borderRadius: 18,
          padding: 40,
          textAlign: 'center',
          color: '#6B707B',
        }}
      >
        Checking QR Drop setup status...
      </div>
    );
  }

  // Gate 1: Verification required before counter QR attachment
  if (!isVerified) {
    return (
      <div
        style={{
          backgroundColor: theme.colors.creamCard,
          border: `1px solid ${theme.colors.creamCardBorder}`,
          borderRadius: 18,
          padding: '44px 28px',
          textAlign: 'center',
          maxWidth: 640,
          margin: '24px auto',
        }}
      >
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 16,
            backgroundColor: '#FEF3C7',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 16px',
          }}
        >
          <ShieldCheck size={28} color="#B45309" />
        </div>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#1A1C20' }}>
          Shop Verification Required for QR Drop
        </h2>
        <p style={{ margin: '10px auto 0', maxWidth: 460, fontSize: 13.5, color: '#555963', lineHeight: 1.6 }}>
          Once your shop profile is verified by the Prinkout Admin team, you can attach your counter QR standee here so walk-in customers can send print files without typing your WhatsApp number or email.
        </p>
      </div>
    );
  }

  // Gate 2: First-time QR Attachment Wizard after verification
  if (!attachedQr) {
    return (
      <div
        style={{
          backgroundColor: theme.colors.creamCard,
          border: `1px solid ${theme.colors.creamCardBorder}`,
          borderRadius: 20,
          padding: '32px 28px',
          maxWidth: 680,
          margin: '12px auto',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: 14,
              backgroundColor: '#EEF2FF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <QrCode size={24} color="#4F46E5" />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#1A1C20' }}>
              Attach Your Counter QR Standee
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: 13, color: '#555963' }}>
              One-time setup to link your printed Prinkout QR standee to {shopData?.shopName || 'your shop'}.
            </p>
          </div>
        </div>

        <div
          style={{
            backgroundColor: '#EFECE4',
            border: '1px solid #DAD5CB',
            borderRadius: 14,
            padding: '16px 18px',
            marginBottom: 18,
            fontSize: 13,
            color: '#374151',
            lineHeight: 1.55,
          }}
        >
          <strong>How it works:</strong> Scan the QR on your Prinkout standee (or type the unique{' '}
          <code>PK-XXXXXXXX</code> code printed at the bottom). Once attached, walk-in customers scan it to upload files straight to this tab—no WhatsApp number needed.
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
          <input
            type="text"
            value={qrInput}
            onChange={e => setQrInput(e.target.value)}
            placeholder="Enter QR Code ID (e.g. PK-8F3K92A1) or standee URL"
            style={{
              flex: 1,
              minWidth: 240,
              padding: '12px 14px',
              borderRadius: 12,
              border: '1px solid #CBD5E1',
              backgroundColor: '#FFFFFF',
              fontSize: 14,
              fontWeight: 600,
              outline: 'none',
            }}
          />
          <button
            type="button"
            disabled={attaching}
            onClick={() => void handleAttachQr()}
            style={{
              padding: '12px 20px',
              borderRadius: 12,
              border: 'none',
              backgroundColor: '#1C1D21',
              color: '#FFFFFF',
              fontSize: 13.5,
              fontWeight: 700,
              cursor: attaching ? 'wait' : 'pointer',
            }}
          >
            {attaching ? 'Activating...' : 'Attach & Activate QR →'}
          </button>
          <button
            type="button"
            onClick={() => (scanningCamera ? stopCameraScanner() : void startCameraScanner())}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              padding: '12px 16px',
              borderRadius: 12,
              border: '1px solid #4F46E5',
              backgroundColor: scanningCamera ? '#EEF2FF' : '#FFFFFF',
              color: '#4F46E5',
              fontSize: 13.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <Camera size={16} />
            <span>{scanningCamera ? 'Stop Camera' : 'Scan QR'}</span>
          </button>
        </div>

        {scanningCamera && (
          <div
            style={{
              marginTop: 14,
              borderRadius: 14,
              overflow: 'hidden',
              border: '2px solid #4F46E5',
              backgroundColor: '#000000',
              maxWidth: 420,
            }}
          >
            <video ref={videoRef} playsInline muted style={{ width: '100%', display: 'block' }} />
            <canvas ref={canvasRef} style={{ display: 'none' }} />
          </div>
        )}
      </div>
    );
  }

  // Runnable QR Drop Dashboard
  const receivedDrops = drops.filter(d => d.status === 'received');
  const completedDrops = drops.filter(d => d.status === 'completed');

  const visibleDrops = (statusTab === 'received' ? receivedDrops : completedDrops).filter(d => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      d.pickupCode.toLowerCase().includes(q) ||
      (d.customerLabel || '').toLowerCase().includes(q) ||
      (d.note || '').toLowerCase().includes(q) ||
      d.files.some(f => f.fileName.toLowerCase().includes(q))
    );
  });

  const kpiCards = [
    {
      label: 'Received (Waiting)',
      value: analytics?.activeReceivedDrops ?? receivedDrops.length,
      sub: `${analytics?.activeReceivedFiles ?? 0} files to print`,
      bg: '#EEF2FF',
      color: '#4338CA',
    },
    {
      label: 'Completed (Active 24h)',
      value: analytics?.activeCompletedDrops ?? completedDrops.length,
      sub: `${analytics?.activeCompletedFiles ?? 0} files printed`,
      bg: '#DCFCE7',
      color: '#166534',
    },
    {
      label: "Today's QR Files",
      value: analytics?.todayFilesReceived ?? 0,
      sub: `${analytics?.todayFilesCompleted ?? 0} printed today`,
      bg: '#FEF3C7',
      color: '#B45309',
    },
    {
      label: 'Total Lifetime Files',
      value: analytics?.totalFilesReceived ?? 0,
      sub: `${analytics?.totalFilesCompleted ?? 0} completed all-time`,
      bg: '#F3F4F6',
      color: '#111827',
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Active QR Standee + Auto-Delete Retention Strip */}
      <div
        style={{
          backgroundColor: theme.colors.creamCard,
          border: `1px solid ${theme.colors.creamCardBorder}`,
          borderRadius: 16,
          padding: '14px 18px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              backgroundColor: '#1C1D21',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <QrCode size={20} />
          </div>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 800, color: '#1A1C20', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span>Counter QR Active: {attachedQr.qrId}</span>
              <span
                data-testid="qr-drop-sync-mode-badge"
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 20,
                  backgroundColor: realtimePushEnabled ? '#DCFCE7' : '#FEF3C7',
                  color: realtimePushEnabled ? '#166534' : '#92400E',
                }}
              >
                {realtimePushEnabled
                  ? wsConnected
                    ? 'Live · WebSocket'
                    : 'Live · Reconnecting'
                  : 'Live · 20s Polling'}
              </span>
            </div>
            <div style={{ fontSize: 12, color: '#6B707B', marginTop: 2 }}>
              {attachedQr.dropUrl} • Files stored safely in S3 and auto-deleted nightly at 12:00 AM (24h retention)
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            onClick={() => void openStandeePreview()}
            style={{
              padding: '8px 12px',
              borderRadius: 10,
              border: '1px solid #DAD5CB',
              backgroundColor: '#FFFFFF',
              color: '#1A1C20',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Show Standee QR
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadStandee()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 14px',
              borderRadius: 10,
              border: 'none',
              backgroundColor: '#1C1D21',
              color: '#FFFFFF',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <Download size={14} />
            <span>Standee PDF</span>
          </button>
        </div>
      </div>

      {/* Analytics Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        {kpiCards.map(card => (
          <div
            key={card.label}
            style={{
              backgroundColor: theme.colors.creamCard,
              border: `1px solid ${theme.colors.creamCardBorder}`,
              borderRadius: 14,
              padding: '14px 16px',
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 600, color: '#6B707B' }}>{card.label}</div>
            <div style={{ fontSize: 24, fontWeight: 800, color: '#1A1C20', margin: '6px 0 4px' }}>{card.value}</div>
            <span
              style={{
                display: 'inline-block',
                fontSize: 11,
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: 12,
                backgroundColor: card.bg,
                color: card.color,
              }}
            >
              {card.sub}
            </span>
          </div>
        ))}
      </div>

      {/* Filter Bar + 2 Status Tabs (Received / Completed) */}
      <div
        style={{
          backgroundColor: theme.colors.creamCard,
          border: `1px solid ${theme.colors.creamCardBorder}`,
          borderRadius: 18,
          padding: '18px 20px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 16,
          }}
        >
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={() => setStatusTab('received')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                padding: '8px 16px',
                borderRadius: 20,
                border: 'none',
                backgroundColor: statusTab === 'received' ? '#1C1D21' : '#EFECE4',
                color: statusTab === 'received' ? '#FFFFFF' : '#1A1C20',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Clock size={14} />
              <span>Received ({receivedDrops.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setStatusTab('completed')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                padding: '8px 16px',
                borderRadius: 20,
                border: 'none',
                backgroundColor: statusTab === 'completed' ? '#166534' : '#EFECE4',
                color: statusTab === 'completed' ? '#FFFFFF' : '#1A1C20',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <CheckCircle2 size={14} />
              <span>Completed ({completedDrops.length})</span>
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 12px',
                borderRadius: 10,
                backgroundColor: '#EFECE4',
                border: '1px solid #DAD5CB',
                width: 240,
              }}
            >
              <Search size={14} color="#6B707B" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search code #4819, file..."
                style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%', fontSize: 12.5 }}
              />
            </div>
            <button
              type="button"
              onClick={() => void loadDrops()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '8px 12px',
                borderRadius: 10,
                border: '1px solid #DAD5CB',
                backgroundColor: '#FFFFFF',
                fontSize: 12.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <RefreshCw size={14} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Drop List */}
        {loadingDrops && drops.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: '#6B707B' }}>Loading QR Drops...</div>
        ) : visibleDrops.length === 0 ? (
          <div
            style={{
              padding: '44px 20px',
              textAlign: 'center',
              backgroundColor: '#F5F2EA',
              borderRadius: 14,
              color: '#6B707B',
            }}
          >
            <Sparkles size={24} color="#8E929B" style={{ marginBottom: 8 }} />
            <div style={{ fontSize: 14, fontWeight: 700, color: '#1A1C20' }}>
              {statusTab === 'received' ? 'No pending walk-in drops right now' : 'No completed drops yet'}
            </div>
            <div style={{ fontSize: 12.5, marginTop: 4 }}>
              When customers scan your counter QR standee, their files appear here immediately.
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {visibleDrops.map(drop => (
              <div
                key={drop.dropId}
                style={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #DAD5CB',
                  borderRadius: 14,
                  padding: '14px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <span
                      style={{
                        padding: '4px 10px',
                        borderRadius: 8,
                        backgroundColor: '#1C1D21',
                        color: '#FFFFFF',
                        fontWeight: 800,
                        fontSize: 13,
                        fontFamily: 'monospace',
                      }}
                    >
                      Token #{drop.pickupCode}
                    </span>
                    <span style={{ fontWeight: 700, fontSize: 14, color: '#1A1C20' }}>
                      {drop.customerLabel || 'Walk-in Customer'}
                    </span>
                    {drop.customerPhone && (
                      <span style={{ fontSize: 12, color: '#6B707B' }}>• {drop.customerPhone}</span>
                    )}
                    <span style={{ fontSize: 12, color: '#6B707B' }}>
                      • {new Date(drop.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 11.5, color: '#8E929B', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Trash2 size={12} />
                      {drop.filesExpired ? 'File URL deleted (24h retention)' : formatExpiryCountdown(drop.expiresAt)}
                    </span>
                    <button
                      type="button"
                      disabled={updatingDropId === drop.dropId}
                      onClick={() => void handleToggleDropStatus(drop)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 14px',
                        borderRadius: 10,
                        border: 'none',
                        backgroundColor: drop.status === 'received' ? '#166534' : '#EFECE4',
                        color: drop.status === 'received' ? '#FFFFFF' : '#1A1C20',
                        fontSize: 12.5,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      <CheckCircle2 size={14} />
                      <span>
                        {updatingDropId === drop.dropId
                          ? 'Updating...'
                          : drop.status === 'received'
                          ? 'Mark Completed'
                          : 'Move to Received'}
                      </span>
                    </button>
                  </div>
                </div>

                {drop.note && (
                  <div
                    style={{
                      fontSize: 12.5,
                      color: '#4338CA',
                      backgroundColor: '#EEF2FF',
                      padding: '6px 10px',
                      borderRadius: 8,
                      fontWeight: 600,
                    }}
                  >
                    Note: {drop.note}
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 8 }}>
                  {drop.files.map((f, idx) => (
                    <div
                      key={`${drop.dropId}-${idx}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '8px 10px',
                        borderRadius: 10,
                        backgroundColor: '#F6F4EE',
                        border: '1px solid #E5E0D5',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                        <FileText size={16} color="#EF4444" style={{ flexShrink: 0 }} />
                        <div style={{ minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 12.5,
                              fontWeight: 700,
                              color: '#1A1C20',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                            title={f.fileName}
                          >
                            {f.fileName}
                          </div>
                          <div style={{ fontSize: 11, color: '#6B707B' }}>{formatFileSize(f.fileSizeBytes)}</div>
                        </div>
                      </div>
                      {drop.filesExpired || f.expired || (!f.fileUrl && !f.s3Key) ? (
                        <span
                          style={{
                            padding: '4px 8px',
                            borderRadius: 8,
                            backgroundColor: '#E5E7EB',
                            color: '#6B7280',
                            fontSize: 11,
                            fontWeight: 700,
                            flexShrink: 0,
                          }}
                        >
                          File Deleted
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void downloadOrderOrAssetFile(f.fileUrl || f.s3Key, f.fileName, showToast)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '5px 9px',
                            borderRadius: 8,
                            border: 'none',
                            backgroundColor: '#1C1D21',
                            color: '#FFFFFF',
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: 'pointer',
                            flexShrink: 0,
                          }}
                        >
                          <Download size={12} />
                          <span>Download</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Standee QR Preview Modal */}
      {standeeModalDataUrl && attachedQr && (
        <div
          onClick={() => setStandeeModalDataUrl(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: 20,
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: 330,
              backgroundColor: '#FAF9F5',
              borderRadius: 18,
              overflow: 'hidden',
              border: '2px solid #0F172A',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                backgroundColor: '#0F172A',
                color: '#FFFFFF',
                padding: '16px 18px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontSize: 18, fontWeight: 800 }}>Prinkout.</div>
                <div style={{ fontSize: 10, color: '#C7D2FE', fontWeight: 700 }}>QR DROP STANDEE</div>
              </div>
              <button
                type="button"
                onClick={() => setStandeeModalDataUrl(null)}
                style={{ background: 'none', border: 'none', color: '#FFFFFF', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: 20 }}>
              <img src={standeeModalDataUrl} alt={attachedQr.qrId} style={{ width: 200, height: 200 }} />
              <div style={{ fontWeight: 800, fontSize: 14, color: '#0F172A', marginTop: 10 }}>
                {shopData?.shopName || attachedQr.shopName}
              </div>
              <div style={{ fontFamily: 'monospace', fontSize: 12, color: '#4F46E5', marginTop: 4 }}>
                {attachedQr.qrId}
              </div>
              <button
                type="button"
                onClick={() => void handleDownloadStandee()}
                style={{
                  width: '100%',
                  marginTop: 14,
                  padding: '10px 14px',
                  borderRadius: 10,
                  border: 'none',
                  backgroundColor: '#1C1D21',
                  color: '#FFFFFF',
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: 'pointer',
                }}
              >
                Download Standee PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
