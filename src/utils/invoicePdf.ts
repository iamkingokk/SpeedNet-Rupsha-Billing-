import { jsPDF } from 'jspdf';
import type { PaymentReceipt } from '../types/portal';
import {
  BRAND_NAME,
  buildPaymentConfirmationMessage,
  buildWhatsAppUrl,
  formatDDMMYYYY,
  formatLongDate,
  HELPLINE_NUMBER,
  MERCHANT_NUMBER,
} from './billing';

export const INVOICE_PAGE_SIZE_MM = {
  format: 'a5' as const,
  orientation: 'landscape' as const,
  width: 210,
  height: 148,
};

export const INVOICE_MODERN_THEME = {
  headerDeepHex: '#064E3B',
  headerDeepRgb: [6, 78, 59] as const,
  headerPrimaryHex: '#059669',
  headerPrimaryRgb: [5, 150, 105] as const,
  headerAccentHex: '#10B981',
  headerAccentRgb: [16, 185, 129] as const,
  headerSubtitleHex: '#D1FAE5',
  headerSubtitleRgb: [209, 250, 229] as const,
  paidBadgeTextHex: '#047857',
  paidBadgeTextRgb: [4, 120, 87] as const,
  paidSoftBgHex: '#ECFDF5',
  paidSoftBgRgb: [236, 253, 245] as const,
  paidSoftBorderHex: '#6EE7B7',
  paidSoftBorderRgb: [110, 231, 183] as const,
  slateDarkHex: '#0F172A',
  slateDarkRgb: [15, 23, 42] as const,
  methodAccentHex: '#1D4ED8',
  methodAccentRgb: [29, 78, 216] as const,
};

export type InvoiceExportFormat = 'pdf' | 'png' | 'jpg';
export type InvoiceImageFormat = 'png' | 'jpg';
export const DEFAULT_INVOICE_VIEW_FORMAT: InvoiceExportFormat = 'png';

/**
 * Strips non-Latin characters cleanly for jsPDF's built-in Helvetica font so PDFs
 * never render garbled symbols when employee/customer names contain mixed scripts.
 */
function toPdfSafeText(input: string, fallback = '-'): string {
  const cleaned = String(input || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

function truncateText(input: string, maxLen: number): string {
  if (input.length <= maxLen) return input;
  return `${input.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function sanitizeFilenameSegment(invoiceNo: string): string {
  const safeId = String(invoiceNo || 'RECEIPT')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return safeId || 'RECEIPT';
}

export function getInvoicePdfFilename(invoiceNo: string): string {
  return `SpeedNet-Invoice-${sanitizeFilenameSegment(invoiceNo)}.pdf`;
}

export function getInvoiceImageFilename(invoiceNo: string, format: InvoiceImageFormat): string {
  const ext = format === 'png' ? 'png' : 'jpg';
  return `SpeedNet-Invoice-${sanitizeFilenameSegment(invoiceNo)}.${ext}`;
}

export interface InvoicePaymentGuideData {
  title: string;
  steps: { serial: string; text: string }[];
  helpline: string;
}

export function getInvoicePaymentGuideData(
  receipt: Pick<PaymentReceipt, 'amount' | 'custId'>
): InvoicePaymentGuideData {
  const amountText = `${Math.round(receipt.amount)}/-`;
  return {
    title: 'বিল পরিশোধের নিয়ম (বিকাশ / নগদ পেমেন্ট)',
    steps: [
      { serial: '১.', text: 'বিকাশ বা নগদ অ্যাপ থেকে Payment অপশনে যান' },
      { serial: '২.', text: `মার্চেন্ট নম্বর দিন: ${MERCHANT_NUMBER}` },
      { serial: '৩.', text: `টাকার পরিমাণ দিন: ${amountText}` },
      { serial: '৪.', text: `রেফারেন্সে লিখুন: ${receipt.custId}` },
      { serial: '৫.', text: 'পিন দিয়ে পেমেন্ট সম্পন্ন করুন' },
    ],
    helpline: `হেল্পলাইন: ${HELPLINE_NUMBER}`,
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * Renders the Bengali payment guide card sized specifically for the right-hand panel of
 * the A5 Landscape PDF (~84 x 76.5 mm) so Bengali text stays large, crisp, and legible.
 */
function renderBengaliPaymentGuideImage(
  guide: InvoicePaymentGuideData,
  widthMm: number,
  heightMm: number
): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const pxPerMm = 8; // 672 x 612 px for 84 x 76.5 mm
    const w = Math.round(widthMm * pxPerMm);
    const h = Math.round(heightMm * pxPerMm);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#F8FAFC';
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2;
    drawRoundedRectPath(ctx, 1, 1, w - 2, h - 2, 18);
    ctx.fill();
    ctx.stroke();

    const fontFamily = '"Hind Siliguri", "Plus Jakarta Sans", "Noto Sans Bengali", system-ui, sans-serif';

    // Title
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 23px ${fontFamily}`;
    ctx.textBaseline = 'top';
    ctx.fillText(guide.title, 26, 22);

    // Subtle hairline divider under title
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(26, 60);
    ctx.lineTo(w - 26, 60);
    ctx.stroke();

    // Numbered vertical steps (১, ২, ৩, ৪, ৫) with balanced vertical spacing
    let curY = 82;
    const rowStep = 76;
    guide.steps.forEach((step) => {
      ctx.fillStyle = INVOICE_MODERN_THEME.headerPrimaryHex;
      ctx.font = `700 22px ${fontFamily}`;
      ctx.fillText(step.serial, 26, curY);

      ctx.fillStyle = '#334155';
      ctx.font = `600 21px ${fontFamily}`;
      ctx.fillText(step.text, 62, curY);
      curY += rowStep;
    });

    // Bottom helpline footer row inside the guide card
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(26, h - 66);
    ctx.lineTo(w - 26, h - 66);
    ctx.stroke();

    ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
    ctx.font = `700 21px ${fontFamily}`;
    ctx.fillText(guide.helpline, 26, h - 48);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
    return dataUrl.startsWith('data:image/jpeg') ? dataUrl : null;
  } catch {
    return null;
  }
}

/**
 * Builds a modern, branded SpeedNet Rupsha A5 Landscape (210 x 148 mm) PDF Invoice
 * with an Emerald Green architectural header and Green PAID verification badge.
 */
export function buildInvoicePdfDocument(receipt: PaymentReceipt): jsPDF {
  const doc = new jsPDF({
    orientation: INVOICE_PAGE_SIZE_MM.orientation,
    unit: 'mm',
    format: INVOICE_PAGE_SIZE_MM.format,
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210 mm on A5 landscape
  const margin = 9;
  const contentWidth = pageWidth - margin * 2; // 192 mm

  const [dR, dG, dB] = INVOICE_MODERN_THEME.headerDeepRgb;
  const [pR, pG, pB] = INVOICE_MODERN_THEME.headerPrimaryRgb;
  const [aR, aG, aB] = INVOICE_MODERN_THEME.headerAccentRgb;
  const [subR, subG, subB] = INVOICE_MODERN_THEME.headerSubtitleRgb;
  const [ptR, ptG, ptB] = INVOICE_MODERN_THEME.paidBadgeTextRgb;
  const [bgR, bgG, bgB] = INVOICE_MODERN_THEME.paidSoftBgRgb;
  const [bdR, bdG, bdB] = INVOICE_MODERN_THEME.paidSoftBorderRgb;
  const [mR, mG, mB] = INVOICE_MODERN_THEME.methodAccentRgb;

  // Modern layered emerald landscape header (0..23.5 mm)
  doc.setFillColor(dR, dG, dB);
  doc.rect(0, 0, pageWidth, 23.5, 'F');

  doc.setFillColor(pR, pG, pB);
  doc.triangle(122, 0, pageWidth, 0, pageWidth, 23.5, 'F');
  doc.triangle(122, 0, 96, 23.5, pageWidth, 23.5, 'F');

  doc.setFillColor(aR, aG, aB);
  doc.rect(0, 23.5, pageWidth, 1.5, 'F');

  // Brand title & subtitle
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16.5);
  doc.text(BRAND_NAME, margin, 10.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(subR, subG, subB);
  doc.text('High-Speed Broadband Internet  ·  Official Payment Receipt', margin, 15.6);

  doc.setFontSize(7.2);
  doc.text(
    `Helpline: ${HELPLINE_NUMBER}   |   bKash / Nagad Merchant: ${MERCHANT_NUMBER}`,
    margin,
    20.2
  );

  // Crisp Green PAID seal box
  const badgeX = pageWidth - margin - 27;
  const badgeY = 4.5;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(aR, aG, aB);
  doc.roundedRect(badgeX, badgeY, 27, 14, 2.2, 2.2, 'FD');

  doc.setTextColor(ptR, ptG, ptB);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.8);
  doc.text('PAID', badgeX + 13.5, badgeY + 7.2, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6);
  doc.setTextColor(pR, pG, pB);
  doc.text('VERIFIED', badgeX + 13.5, badgeY + 11.4, { align: 'center' });

  // Full-width Metadata Strip (y = 28..42 mm)
  const metaY = 28;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, metaY, contentWidth, 14, 2.2, 2.2, 'FD');

  const colW = contentWidth / 4; // 48 mm per column
  const metaItems = [
    { label: 'INVOICE NO', value: truncateText(toPdfSafeText(receipt.invoiceNo), 20) },
    { label: 'PAYMENT DATE', value: formatDDMMYYYY(receipt.paymentDate) },
    { label: 'PAYMENT METHOD', value: toPdfSafeText(receipt.method) },
    { label: 'VALIDITY EXTENDED', value: `+${receipt.extendDays} Days` },
  ];

  metaItems.forEach((item, idx) => {
    const x = margin + idx * colW + 4;
    if (idx > 0) {
      doc.setDrawColor(226, 232, 240);
      doc.line(margin + idx * colW, metaY + 2.5, margin + idx * colW, metaY + 11.5);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(100, 116, 139);
    doc.text(item.label, x, metaY + 4.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    if (idx === 0) {
      doc.setTextColor(ptR, ptG, ptB);
    } else if (idx === 2) {
      doc.setTextColor(mR, mG, mB);
    } else {
      doc.setTextColor(15, 23, 42);
    }
    doc.text(item.value, x, metaY + 10.4);
  });

  // Two-column Landscape Body (y = 46 .. 125 mm)
  const leftW = 104;
  const colGap = 4;
  const rightColX = margin + leftW + colGap; // 117 mm
  const rightW = contentWidth - leftW - colGap; // 84 mm

  // Left Col Part 1: BILL TO (Customer Details)
  let ly = 46;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  doc.text('BILL TO (CUSTOMER DETAILS)', margin, ly);

  ly += 2.5; // 48.5
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, ly, leftW, 23, 2.2, 2.2, 'FD');

  const cLeft = margin + 4;
  const cRight = margin + leftW / 2 + 2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Customer Name', cLeft, ly + 5);
  doc.text('Internet ID (Cust ID)', cRight, ly + 5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.setTextColor(15, 23, 42);
  doc.text(
    truncateText(toPdfSafeText(receipt.customerName, `Customer #${receipt.custId}`), 22),
    cLeft,
    ly + 9.8
  );
  doc.setTextColor(ptR, ptG, ptB);
  doc.text(toPdfSafeText(receipt.custId), cRight, ly + 9.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Mobile Number', cLeft, ly + 15.2);
  doc.text('Subscribed Package', cRight, ly + 15.2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(30, 41, 59);
  doc.text(toPdfSafeText(receipt.customerMobile), cLeft, ly + 19.8);
  doc.text(truncateText(toPdfSafeText(receipt.packageName), 22), cRight, ly + 19.8);

  // Left Col Part 2: PAYMENT SUMMARY
  ly += 27.5; // 76
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  doc.text('PAYMENT SUMMARY', margin, ly);

  ly += 2.5; // 78.5
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(margin, ly, leftW, 6.8, 1.5, 1.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.text('DESCRIPTION', margin + 3.5, ly + 4.6);
  doc.text('VALIDITY', margin + 62, ly + 4.6);
  doc.text('AMOUNT', margin + leftW - 3.5, ly + 4.6, { align: 'right' });

  ly += 6.8; // 85.3
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.rect(margin, ly, leftW, 13.2, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text(
    truncateText(`Monthly Bill — ${toPdfSafeText(receipt.packageName)}`, 32),
    margin + 3.5,
    ly + 5.2
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `ID: ${toPdfSafeText(receipt.custId)} · Paid via ${toPdfSafeText(receipt.method)}`,
    margin + 3.5,
    ly + 10
  );

  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.text(`+${receipt.extendDays} Days`, margin + 62, ly + 7.6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(ptR, ptG, ptB);
  doc.text(
    `BDT ${Math.round(receipt.amount).toLocaleString('en-US')}/-`,
    margin + leftW - 3.5,
    ly + 8,
    { align: 'right' }
  );

  // Left Col Part 3: Featured Green PAID & Next Expiry Card (y = 102 .. 125)
  const totalBoxY = 102;
  const totalBoxH = 23;
  doc.setFillColor(bgR, bgG, bgB);
  doc.setDrawColor(bdR, bdG, bdB);
  doc.roundedRect(margin, totalBoxY, leftW, totalBoxH, 2.2, 2.2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.6);
  doc.setTextColor(ptR, ptG, ptB);
  doc.text('NEXT EXPIRY DATE (ACTIVE UNTIL)', margin + 4, totalBoxY + 6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.2);
  doc.setTextColor(15, 23, 42);
  doc.text(formatLongDate(receipt.newExpDate), margin + 4, totalBoxY + 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Previous Expiry: ${formatLongDate(receipt.previousExpDate)}`, margin + 4, totalBoxY + 18.2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.6);
  doc.setTextColor(ptR, ptG, ptB);
  doc.text('TOTAL PAID AMOUNT', margin + leftW - 4, totalBoxY + 6, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(ptR, ptG, ptB);
  doc.text(
    `BDT ${Math.round(receipt.amount).toLocaleString('en-US')}/-`,
    margin + leftW - 4,
    totalBoxY + 14.8,
    { align: 'right' }
  );

  // Right Col: Bengali Payment Guide (aligns top 48.5 & bottom 125 with left column)
  const guideY = 48.5;
  const guideH = 76.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  doc.text('PAYMENT INSTRUCTIONS', rightColX, 46);

  const guideData = getInvoicePaymentGuideData(receipt);
  const bengaliGuideImage = renderBengaliPaymentGuideImage(guideData, rightW, guideH);

  if (bengaliGuideImage) {
    doc.addImage(bengaliGuideImage, 'JPEG', rightColX, guideY, rightW, guideH, undefined, 'FAST');
  } else {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(rightColX, guideY, rightW, guideH, 2.2, 2.2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Bill Payment Guide (bKash / Nagad)', rightColX + 4, guideY + 7);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(51, 65, 85);
    const fallbackSteps = [
      '1. Go to Payment in bKash / Nagad App',
      `2. Merchant Number: ${MERCHANT_NUMBER}`,
      `3. Bill Amount: ${Math.round(receipt.amount)}/-`,
      `4. Reference: ${toPdfSafeText(receipt.custId)}`,
      '5. Complete payment with PIN',
      `Helpline: ${HELPLINE_NUMBER}`,
    ];
    fallbackSteps.forEach((line, idx) => {
      doc.text(line, rightColX + 4, guideY + 15 + idx * 9);
    });
  }

  // Bottom Signatures & Footer (y = 133 .. 144.5 mm inside 148 mm A5 Landscape)
  const sigY = 134.5;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, sigY, margin + 48, sigY);
  doc.line(pageWidth - margin - 48, sigY, pageWidth - margin, sigY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Received By: ${truncateText(toPdfSafeText(receipt.receivedBy, 'SpeedNet Accounts Desk'), 26)}`,
    margin,
    sigY + 4
  );
  doc.text('Authorized Signature', pageWidth - margin, sigY + 4, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Thank you for staying connected with ${BRAND_NAME}. This is a computer-generated receipt.`,
    pageWidth / 2,
    143.8,
    { align: 'center' }
  );

  return doc;
}

/**
 * Renders the modern A5 Landscape (210 x 148 mm) Emerald-Header & Green-PAID Invoice
 * onto a high-DPI HTML5 Canvas (1680 x 1184 px) for Share as Photo (PNG / JPG).
 */
function renderFullA5InvoiceToCanvas(receipt: PaymentReceipt): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;

  const pxPerMm = 8; // 1680 x 1184 px crisp high-DPI A5 landscape photo
  const pageWidthMm = INVOICE_PAGE_SIZE_MM.width; // 210
  const pageHeightMm = INVOICE_PAGE_SIZE_MM.height; // 148
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(pageWidthMm * pxPerMm);
  canvas.height = Math.round(pageHeightMm * pxPerMm);

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const m = (val: number) => val * pxPerMm;
  const marginMm = 9;
  const contentWidthMm = pageWidthMm - marginMm * 2; // 192
  const displayFont = '"Plus Jakarta Sans", "Hind Siliguri", system-ui, sans-serif';
  const monoFont = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
  const bengaliFont = '"Hind Siliguri", "Plus Jakarta Sans", "Noto Sans Bengali", system-ui, sans-serif';

  // Crisp paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Modern Emerald Gradient Header
  const grad = ctx.createLinearGradient(0, 0, m(pageWidthMm), m(23.5));
  grad.addColorStop(0, INVOICE_MODERN_THEME.headerDeepHex);
  grad.addColorStop(0.55, INVOICE_MODERN_THEME.headerPrimaryHex);
  grad.addColorStop(1, '#0D9488');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, m(pageWidthMm), m(23.5));

  // Subtle architectural light geometric circles inside header clip
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, m(pageWidthMm), m(23.5));
  ctx.clip();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.065)';
  ctx.beginPath();
  ctx.arc(m(pageWidthMm - 18), m(3), m(22), 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.beginPath();
  ctx.arc(m(pageWidthMm - 38), m(22), m(14), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Accent stripe
  ctx.fillStyle = INVOICE_MODERN_THEME.headerAccentHex;
  ctx.fillRect(0, m(23.5), m(pageWidthMm), m(1.5));

  // WiFi emblem chip next to Brand title
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  drawRoundedRectPath(ctx, m(marginMm), m(4.2), m(7.8), m(7.8), m(1.8));
  ctx.fill();

  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  const iconCx = m(marginMm + 3.9);
  const iconCy = m(9.4);
  ctx.beginPath();
  ctx.arc(iconCx, iconCy, m(2.5), Math.PI * 1.2, Math.PI * 1.8);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(iconCx, iconCy, m(1.4), Math.PI * 1.2, Math.PI * 1.8);
  ctx.stroke();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(iconCx, iconCy + m(0.4), m(0.5), 0, Math.PI * 2);
  ctx.fill();

  // Brand title & subtitle
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 ${m(5.3)}px ${displayFont}`;
  ctx.fillText(BRAND_NAME, m(marginMm + 10), m(9.8));

  ctx.fillStyle = INVOICE_MODERN_THEME.headerSubtitleHex;
  ctx.font = `600 ${m(2.6)}px ${displayFont}`;
  ctx.fillText('High-Speed Broadband Internet  ·  Official Payment Receipt', m(marginMm), m(15.6));

  ctx.font = `600 ${m(2.45)}px ${monoFont}`;
  ctx.fillText(
    `Helpline: ${HELPLINE_NUMBER}   |   bKash / Nagad Merchant: ${MERCHANT_NUMBER}`,
    m(marginMm),
    m(20.4)
  );

  // Green PAID Seal
  const badgeX = pageWidthMm - marginMm - 28;
  const badgeY = 4.4;
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = INVOICE_MODERN_THEME.paidSoftBorderHex;
  ctx.lineWidth = 2;
  drawRoundedRectPath(ctx, m(badgeX), m(badgeY), m(28), m(14.5), m(2.2));
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `900 ${m(3.75)}px ${displayFont}`;
  ctx.fillText('✓ PAID', m(badgeX + 14), m(badgeY + 7.8));
  ctx.fillStyle = INVOICE_MODERN_THEME.headerPrimaryHex;
  ctx.font = `800 ${m(2)}px ${displayFont}`;
  ctx.fillText('VERIFIED', m(badgeX + 14), m(badgeY + 12));

  // Full-width Metadata Strip
  ctx.textAlign = 'left';
  const metaY = 28;
  ctx.fillStyle = '#F8FAFC';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  drawRoundedRectPath(ctx, m(marginMm), m(metaY), m(contentWidthMm), m(14), m(2.2));
  ctx.fill();
  ctx.stroke();

  const colW = contentWidthMm / 4; // 48 mm each
  const metaItems = [
    {
      label: 'INVOICE NO',
      value: truncateText(String(receipt.invoiceNo || '-'), 20),
      color: INVOICE_MODERN_THEME.paidBadgeTextHex,
      isMono: true,
    },
    {
      label: 'PAYMENT DATE',
      value: formatDDMMYYYY(receipt.paymentDate),
      color: '#0F172A',
      isMono: true,
    },
    {
      label: 'PAYMENT METHOD',
      value: String(receipt.method || 'Online'),
      color: INVOICE_MODERN_THEME.methodAccentHex,
      isMono: false,
    },
    {
      label: 'VALIDITY EXTENDED',
      value: `+${receipt.extendDays} Days`,
      color: '#0F172A',
      isMono: true,
    },
  ];

  metaItems.forEach((item, idx) => {
    const xMm = marginMm + idx * colW + 4;
    if (idx > 0) {
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(m(marginMm + idx * colW), m(metaY + 2.5));
      ctx.lineTo(m(marginMm + idx * colW), m(metaY + 11.5));
      ctx.stroke();
    }

    ctx.fillStyle = '#64748B';
    ctx.font = `700 ${m(2.1)}px ${displayFont}`;
    ctx.fillText(item.label, m(xMm), m(metaY + 5));

    ctx.fillStyle = item.color;
    ctx.font = `700 ${m(2.65)}px ${item.isMono ? monoFont : displayFont}`;
    ctx.fillText(item.value, m(xMm), m(metaY + 10.6));
  });

  // 2-Column Body Geometry
  const leftW = 104;
  const colGap = 4;
  const rightColX = marginMm + leftW + colGap; // 117
  const rightW = contentWidthMm - leftW - colGap; // 84

  // Left Col Part 1: BILL TO
  let ly = 46;
  ctx.fillStyle = '#0F172A';
  ctx.font = `800 ${m(2.65)}px ${displayFont}`;
  ctx.fillText('BILL TO (CUSTOMER DETAILS)', m(marginMm), m(ly));

  ly += 2.5;
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  drawRoundedRectPath(ctx, m(marginMm), m(ly), m(leftW), m(23), m(2.2));
  ctx.fill();
  ctx.stroke();

  const cLeft = marginMm + 4;
  const cRight = marginMm + leftW / 2 + 2;

  ctx.fillStyle = '#64748B';
  ctx.font = `600 ${m(2.2)}px ${displayFont}`;
  ctx.fillText('Customer Name', m(cLeft), m(ly + 5));
  ctx.fillText('Internet ID (Cust ID)', m(cRight), m(ly + 5));

  ctx.fillStyle = '#0F172A';
  ctx.font = `800 ${m(3.2)}px ${displayFont}`;
  ctx.fillText(
    truncateText(receipt.customerName || `Customer #${receipt.custId}`, 22),
    m(cLeft),
    m(ly + 9.8)
  );
  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `800 ${m(3.2)}px ${monoFont}`;
  ctx.fillText(String(receipt.custId), m(cRight), m(ly + 9.8));

  ctx.fillStyle = '#64748B';
  ctx.font = `600 ${m(2.2)}px ${displayFont}`;
  ctx.fillText('Mobile Number', m(cLeft), m(ly + 15.2));
  ctx.fillText('Subscribed Package', m(cRight), m(ly + 15.2));

  ctx.fillStyle = '#1E293B';
  ctx.font = `700 ${m(2.75)}px ${monoFont}`;
  ctx.fillText(String(receipt.customerMobile || '-'), m(cLeft), m(ly + 19.8));
  ctx.font = `700 ${m(2.75)}px ${displayFont}`;
  ctx.fillText(truncateText(String(receipt.packageName || '-'), 22), m(cRight), m(ly + 19.8));

  // Left Col Part 2: PAYMENT SUMMARY
  ly += 27.5; // 76
  ctx.fillStyle = '#0F172A';
  ctx.font = `800 ${m(2.65)}px ${displayFont}`;
  ctx.fillText('PAYMENT SUMMARY', m(marginMm), m(ly));

  ly += 2.5;
  ctx.fillStyle = '#0F172A';
  drawRoundedRectPath(ctx, m(marginMm), m(ly), m(leftW), m(6.8), m(1.5));
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${m(2.25)}px ${displayFont}`;
  ctx.fillText('DESCRIPTION', m(marginMm + 3.5), m(ly + 4.6));
  ctx.fillText('VALIDITY', m(marginMm + 62), m(ly + 4.6));
  ctx.textAlign = 'right';
  ctx.fillText('AMOUNT', m(marginMm + leftW - 3.5), m(ly + 4.6));

  ly += 6.8;
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.fillRect(m(marginMm), m(ly), m(leftW), m(13.2));
  ctx.strokeRect(m(marginMm), m(ly), m(leftW), m(13.2));

  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 ${m(2.7)}px ${displayFont}`;
  ctx.fillText(
    truncateText(`Monthly Bill — ${receipt.packageName}`, 32),
    m(marginMm + 3.5),
    m(ly + 5.2)
  );
  ctx.fillStyle = '#64748B';
  ctx.font = `500 ${m(2.25)}px ${displayFont}`;
  ctx.fillText(
    `ID: ${receipt.custId} · Paid via ${receipt.method}`,
    m(marginMm + 3.5),
    m(ly + 10)
  );

  ctx.fillStyle = '#1E293B';
  ctx.font = `600 ${m(2.6)}px ${monoFont}`;
  ctx.fillText(`+${receipt.extendDays} Days`, m(marginMm + 62), m(ly + 7.6));

  ctx.textAlign = 'right';
  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `800 ${m(3.1)}px ${monoFont}`;
  const amountFormatted = `BDT ${Math.round(receipt.amount).toLocaleString('en-US')}/-`;
  ctx.fillText(amountFormatted, m(marginMm + leftW - 3.5), m(ly + 8));

  // Left Col Part 3: Featured Green PAID & Next Expiry Card
  const totalBoxY = 102;
  const totalBoxH = 23;
  ctx.fillStyle = INVOICE_MODERN_THEME.paidSoftBgHex;
  ctx.strokeStyle = INVOICE_MODERN_THEME.paidSoftBorderHex;
  ctx.lineWidth = 1.8;
  drawRoundedRectPath(ctx, m(marginMm), m(totalBoxY), m(leftW), m(totalBoxH), m(2.2));
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `800 ${m(2.2)}px ${displayFont}`;
  ctx.fillText('NEXT EXPIRY DATE (ACTIVE UNTIL)', m(marginMm + 4), m(totalBoxY + 6));

  ctx.fillStyle = '#0F172A';
  ctx.font = `800 ${m(3.55)}px ${displayFont}`;
  ctx.fillText(formatLongDate(receipt.newExpDate), m(marginMm + 4), m(totalBoxY + 13));

  ctx.fillStyle = '#475569';
  ctx.font = `500 ${m(2.2)}px ${displayFont}`;
  ctx.fillText(
    `Previous Expiry: ${formatLongDate(receipt.previousExpDate)}`,
    m(marginMm + 4),
    m(totalBoxY + 18.2)
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `800 ${m(2.2)}px ${displayFont}`;
  ctx.fillText('TOTAL PAID AMOUNT', m(marginMm + leftW - 4), m(totalBoxY + 6));

  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `900 ${m(4.65)}px ${monoFont}`;
  ctx.fillText(amountFormatted, m(marginMm + leftW - 4), m(totalBoxY + 14.8));

  // Right Column: Bengali Payment Instructions Card (48.5 .. 125 mm)
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = `800 ${m(2.65)}px ${displayFont}`;
  ctx.fillText('PAYMENT INSTRUCTIONS', m(rightColX), m(46));

  const guideY = 48.5;
  const guideH = 76.5;
  const guide = getInvoicePaymentGuideData(receipt);

  ctx.fillStyle = '#F8FAFC';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  drawRoundedRectPath(ctx, m(rightColX), m(guideY), m(rightW), m(guideH), m(2.2));
  ctx.fill();
  ctx.stroke();

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 ${m(2.85)}px ${bengaliFont}`;
  ctx.fillText(guide.title, m(rightColX + 3.2), m(guideY + 2.8));

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(m(rightColX + 3.2), m(guideY + 7.5));
  ctx.lineTo(m(rightColX + rightW - 3.2), m(guideY + 7.5));
  ctx.stroke();

  let stepYMm = guideY + 10.2;
  guide.steps.forEach((step) => {
    ctx.fillStyle = INVOICE_MODERN_THEME.headerPrimaryHex;
    ctx.font = `700 ${m(2.7)}px ${bengaliFont}`;
    ctx.fillText(step.serial, m(rightColX + 3.2), m(stepYMm));

    ctx.fillStyle = '#334155';
    ctx.font = `600 ${m(2.6)}px ${bengaliFont}`;
    ctx.fillText(step.text, m(rightColX + 7.8), m(stepYMm));
    stepYMm += 9.5;
  });

  // Helpline footer inside guide card
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(m(rightColX + 3.2), m(guideY + guideH - 8.2));
  ctx.lineTo(m(rightColX + rightW - 3.2), m(guideY + guideH - 8.2));
  ctx.stroke();

  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `700 ${m(2.6)}px ${bengaliFont}`;
  ctx.fillText(guide.helpline, m(rightColX + 3.2), m(guideY + guideH - 6));

  // Signatures & Official Footer
  ctx.textBaseline = 'alphabetic';
  const sigYMm = 134.5;
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(m(marginMm), m(sigYMm));
  ctx.lineTo(m(marginMm + 48), m(sigYMm));
  ctx.moveTo(m(pageWidthMm - marginMm - 48), m(sigYMm));
  ctx.lineTo(m(pageWidthMm - marginMm), m(sigYMm));
  ctx.stroke();

  ctx.fillStyle = '#334155';
  ctx.font = `700 ${m(2.4)}px ${displayFont}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    `Received By: ${truncateText(receipt.receivedBy || 'SpeedNet Accounts Desk', 26)}`,
    m(marginMm),
    m(sigYMm + 4)
  );
  ctx.textAlign = 'right';
  ctx.fillText('Authorized Signature', m(pageWidthMm - marginMm), m(sigYMm + 4));

  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748B';
  ctx.font = `500 ${m(2.25)}px ${displayFont}`;
  ctx.fillText(
    `Thank you for staying connected with ${BRAND_NAME}. This is a computer-generated receipt.`,
    m(pageWidthMm / 2),
    m(143.8)
  );

  return canvas;
}

export interface InvoicePdfBundle {
  blob: Blob;
  filename: string;
  sizeBytes: number;
}

export interface InvoiceFileBundle {
  blob: Blob;
  filename: string;
  sizeBytes: number;
  mimeType: string;
  format: InvoiceExportFormat;
}

export interface InvoiceWhatsAppShareResult {
  mode: 'native-share' | 'download-and-whatsapp' | 'cancelled';
  filename: string;
  whatsappUrl: string;
  message: string;
  format: InvoiceExportFormat;
}

/**
 * Generates an in-memory A5 Landscape PDF Blob so it can be previewed inline, downloaded, or shared via WhatsApp.
 */
export function buildInvoicePdfBlob(receipt: PaymentReceipt): InvoicePdfBundle {
  const filename = getInvoicePdfFilename(receipt.invoiceNo);
  const doc = buildInvoicePdfDocument(receipt);
  const arrayBuffer = doc.output('arraybuffer');
  const blob = new Blob([arrayBuffer], { type: 'application/pdf' });
  return {
    blob,
    filename,
    sizeBytes: blob.size,
  };
}

/**
 * Generates an in-memory high-DPI PNG or JPG Photo Blob of the modern A5 Landscape Invoice.
 */
export async function buildInvoiceImageBlob(
  receipt: PaymentReceipt,
  format: InvoiceImageFormat
): Promise<InvoiceFileBundle | null> {
  const canvas = renderFullA5InvoiceToCanvas(receipt);
  if (!canvas) return null;

  const mimeType = format === 'png' ? 'image/png' : 'image/jpeg';
  const filename = getInvoiceImageFilename(receipt.invoiceNo, format);
  const quality = format === 'png' ? undefined : 0.94;

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), mimeType, quality);
  });
  if (!blob) return null;

  return {
    blob,
    filename,
    sizeBytes: blob.size,
    mimeType,
    format,
  };
}

/**
 * Builds the Bengali payment confirmation text and customer WhatsApp chat link for an invoice.
 */
export function buildInvoiceWhatsAppPayload(receipt: PaymentReceipt): {
  message: string;
  whatsappUrl: string;
  filename: string;
} {
  const filename = getInvoicePdfFilename(receipt.invoiceNo);
  const message = buildPaymentConfirmationMessage({
    name: receipt.customerName,
    custId: receipt.custId,
    amount: receipt.amount,
    newExpDate: receipt.newExpDate,
  });
  const whatsappUrl = buildWhatsAppUrl(receipt.customerMobile, message);
  return { message, whatsappUrl, filename };
}

/**
 * Triggers a browser file download from an already-generated PDF or Photo Blob.
 */
export function downloadFileBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Backwards-compatible alias for triggering a PDF Blob download.
 */
export function downloadPdfBlob(blob: Blob, filename: string): void {
  downloadFileBlob(blob, filename);
}

/**
 * Generates and triggers an immediate .pdf file download in the browser.
 */
export function downloadInvoicePdf(receipt: PaymentReceipt): string {
  const { blob, filename } = buildInvoicePdfBlob(receipt);
  downloadFileBlob(blob, filename);
  return filename;
}

/**
 * Checks whether the current browser supports Web Share Level 2 file sharing
 * for a specific invoice file type (PNG, JPG, or PDF).
 */
export function canShareInvoiceFileViaWebShare(
  bundle?: Pick<InvoiceFileBundle, 'blob' | 'filename' | 'mimeType'> | null
): boolean {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function' ||
    typeof File === 'undefined'
  ) {
    return false;
  }
  try {
    const mimeType = bundle?.mimeType || 'image/png';
    const sampleBlob = bundle?.blob || new Blob([''], { type: mimeType });
    const sampleName = bundle?.filename || 'invoice.png';
    const file = new File([sampleBlob], sampleName, { type: mimeType });
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export function canSharePdfViaWebShare(
  bundle?: Pick<InvoicePdfBundle, 'blob' | 'filename'> | null
): boolean {
  return canShareInvoiceFileViaWebShare(
    bundle
      ? { blob: bundle.blob, filename: bundle.filename, mimeType: 'application/pdf' }
      : null
  );
}

/**
 * Shares any generated invoice file (PNG Photo, JPG Photo, or PDF) directly to WhatsApp via Web Share API
 * on mobile/supported browsers, or downloads the file cleanly with a customer WhatsApp chat link on desktop.
 */
export async function shareInvoiceFileToWhatsApp(
  receipt: PaymentReceipt,
  bundle: InvoiceFileBundle
): Promise<InvoiceWhatsAppShareResult> {
  const { message, whatsappUrl } = buildInvoiceWhatsAppPayload(receipt);

  if (canShareInvoiceFileViaWebShare(bundle)) {
    const shareFile = new File([bundle.blob], bundle.filename, { type: bundle.mimeType });
    try {
      await navigator.share({
        files: [shareFile],
        title: `SpeedNet Rupsha Invoice ${receipt.invoiceNo}`,
        text: message,
      });
      return {
        mode: 'native-share',
        filename: bundle.filename,
        whatsappUrl,
        message,
        format: bundle.format,
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return {
          mode: 'cancelled',
          filename: bundle.filename,
          whatsappUrl,
          message,
          format: bundle.format,
        };
      }
      // Fall through to download + WhatsApp chat link if native share is blocked
    }
  }

  downloadFileBlob(bundle.blob, bundle.filename);
  return {
    mode: 'download-and-whatsapp',
    filename: bundle.filename,
    whatsappUrl,
    message,
    format: bundle.format,
  };
}

/**
 * Shares the generated Invoice PDF to WhatsApp (Web Share API on mobile, download + wa.me on desktop).
 */
export async function shareInvoicePdfToWhatsApp(
  receipt: PaymentReceipt,
  precomputed?: InvoicePdfBundle | null
): Promise<InvoiceWhatsAppShareResult> {
  const bundle = precomputed || buildInvoicePdfBlob(receipt);
  return shareInvoiceFileToWhatsApp(receipt, {
    ...bundle,
    mimeType: 'application/pdf',
    format: 'pdf',
  });
}
