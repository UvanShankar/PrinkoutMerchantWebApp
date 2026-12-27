import QRCode from 'qrcode';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import logoWhiteUrl from '../assets/prinkout-logo-white.png';
import pMarkWhiteUrl from '../assets/prinkout-p-mark-white.png';

export interface QrStandeeInput {
  qrId: string;
  dropUrl: string;
  shopName?: string;
  city?: string;
}

function drawCenteredText(
  page: any,
  text: string,
  y: number,
  font: any,
  size: number,
  color: any,
  pageWidth: number
) {
  const clean = text.replace(/[^\x20-\x7E]/g, ' ').trim();
  const width = font.widthOfTextAtSize(clean, size);
  page.drawText(clean, {
    x: Math.max(20, (pageWidth - width) / 2),
    y,
    size,
    font,
    color,
  });
}

/**
 * Generates a print-ready GPay / Paytm-style counter standee PDF (A5 Portrait).
 */
export async function generateMerchantStandeePdfBytes(item: QrStandeeInput): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const [logoBytes, pMarkBytes] = await Promise.all([
    fetch(logoWhiteUrl).then((r) => r.arrayBuffer()),
    fetch(pMarkWhiteUrl).then((r) => r.arrayBuffer()),
  ]);
  const logoImage = await pdfDoc.embedPng(logoBytes);
  const pMarkImage = await pdfDoc.embedPng(pMarkBytes);

  const pageWidth = 420;
  const pageHeight = 595;

  const brandDark = rgb(0.06, 0.09, 0.16);
  const brandAccent = rgb(0.31, 0.27, 0.9);
  const goldAccent = rgb(0.96, 0.62, 0.04);
  const cardBg = rgb(0.98, 0.98, 0.96);
  const borderGray = rgb(0.85, 0.87, 0.91);
  const mutedText = rgb(0.39, 0.45, 0.55);
  const white = rgb(1, 1, 1);

  const page = pdfDoc.addPage([pageWidth, pageHeight]);

  page.drawRectangle({
    x: 14,
    y: 14,
    width: pageWidth - 28,
    height: pageHeight - 28,
    color: cardBg,
    borderColor: borderGray,
    borderWidth: 1.5,
  });

  page.drawRectangle({
    x: 14,
    y: pageHeight - 108,
    width: pageWidth - 28,
    height: 94,
    color: brandDark,
  });

  page.drawRectangle({
    x: 14,
    y: pageHeight - 113,
    width: (pageWidth - 28) / 2,
    height: 5,
    color: brandAccent,
  });
  page.drawRectangle({
    x: 14 + (pageWidth - 28) / 2,
    y: pageHeight - 113,
    width: (pageWidth - 28) / 2,
    height: 5,
    color: goldAccent,
  });

  const logoH = 44;
  const logoW = Math.round(logoH * (logoImage.width / logoImage.height));
  page.drawImage(logoImage, {
    x: (pageWidth - logoW) / 2,
    y: pageHeight - 69,
    width: logoW,
    height: logoH,
  });
  drawCenteredText(page, 'QR DROP  |  INSTANT PRINT SHARE', pageHeight - 92, fontBold, 10, rgb(0.81, 0.84, 0.99), pageWidth);

  drawCenteredText(page, 'SCAN TO SHARE FILES', pageHeight - 152, fontBold, 17, brandDark, pageWidth);

  const qrBoxSize = 228;
  const qrBoxX = (pageWidth - qrBoxSize) / 2;
  const qrBoxY = pageHeight - 408;

  page.drawRectangle({
    x: qrBoxX,
    y: qrBoxY,
    width: qrBoxSize,
    height: qrBoxSize,
    color: white,
    borderColor: brandDark,
    borderWidth: 2,
  });

  const qrDataUrl = await QRCode.toDataURL(item.dropUrl, {
    width: 560,
    margin: 1,
    errorCorrectionLevel: 'H',
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
  const base64 = qrDataUrl.split(',')[1];
  const qrBytes = Uint8Array.from(atob(base64), ch => ch.charCodeAt(0));
  const qrImage = await pdfDoc.embedPng(qrBytes);
  page.drawImage(qrImage, {
    x: qrBoxX + 12,
    y: qrBoxY + 12,
    width: qrBoxSize - 24,
    height: qrBoxSize - 24,
  });

  const centerBadge = 36;
  const badgeX = qrBoxX + (qrBoxSize - centerBadge) / 2;
  const badgeY = qrBoxY + (qrBoxSize - centerBadge) / 2;
  page.drawRectangle({
    x: badgeX,
    y: badgeY,
    width: centerBadge,
    height: centerBadge,
    color: brandDark,
    borderColor: white,
    borderWidth: 2.5,
  });
  const markH = 26;
  const markW = Math.round(markH * (pMarkImage.width / pMarkImage.height));
  page.drawImage(pMarkImage, {
    x: badgeX + (centerBadge - markW) / 2,
    y: badgeY + (centerBadge - markH) / 2,
    width: markW,
    height: markH,
  });

  if (item.shopName) {
    const nameBoxW = 310;
    const nameBoxH = 54;
    const nameBoxX = (pageWidth - nameBoxW) / 2;
    const nameBoxY = qrBoxY - 72;

    page.drawRectangle({
      x: nameBoxX,
      y: nameBoxY,
      width: nameBoxW,
      height: nameBoxH,
      color: white,
      borderColor: borderGray,
      borderWidth: 1.2,
    });

    drawCenteredText(
      page,
      item.shopName.toUpperCase().slice(0, 32),
      nameBoxY + 30,
      fontBold,
      13,
      brandDark,
      pageWidth
    );
    drawCenteredText(
      page,
      item.city ? `${item.city}  •  Verified Prinkout Partner` : 'Verified Prinkout Partner',
      nameBoxY + 13,
      fontRegular,
      9.5,
      mutedText,
      pageWidth
    );
  }

  drawCenteredText(page, 'Supports PDF, Photos & Docs', 92, fontRegular, 9.5, mutedText, pageWidth);

  page.drawRectangle({
    x: 14,
    y: 14,
    width: pageWidth - 28,
    height: 54,
    color: rgb(0.94, 0.95, 0.98),
    borderColor: borderGray,
    borderWidth: 1,
  });
  drawCenteredText(page, `QR ID: ${item.qrId}`, 45, fontBold, 12.5, brandDark, pageWidth);
  drawCenteredText(page, item.dropUrl.replace(/^https?:\/\//, ''), 26, fontRegular, 9.5, brandAccent, pageWidth);

  return pdfDoc.save();
}

export function triggerPdfDownload(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
