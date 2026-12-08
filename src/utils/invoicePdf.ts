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

export interface InvoiceSpecialNotesData {
  title: string;
  notes: { serial: string; text: string }[];
}

export function getInvoiceSpecialNotesData(): InvoiceSpecialNotesData {
  return {
    title: 'বিশেষ দ্রষ্টব্য:',
    notes: [
      {
        serial: '•',
        text: 'সংযোগ সচল রাখতে মেয়াদ শেষ হওয়ার পূর্বেই মাসিক বিল পরিশোধ করুন।',
      },
      {
        serial: '•',
        text: `ভবিষ্যৎ রেফারেন্সের জন্য রসিদটি সংরক্ষণ করুন। সহায়তা: ${HELPLINE_NUMBER}`,
      },
    ],
  };
}

/**
 * Ensures Hind Siliguri and portal fonts are loaded in the browser before canvas drawing
 * so Bengali text renders crisply in true Hind Siliguri.
 */
async function ensureInvoiceFontsLoaded(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  try {
    const loads = [
      document.fonts.ready,
      document.fonts.load('500 18px "Hind Siliguri"'),
      document.fonts.load('600 18px "Hind Siliguri"'),
      document.fonts.load('700 18px "Hind Siliguri"'),
      document.fonts.load('700 18px "Plus Jakarta Sans"'),
      document.fonts.load('700 18px "JetBrains Mono"'),
    ];
    await Promise.race([
      Promise.allSettled(loads),
      new Promise<void>((resolve) => setTimeout(resolve, 1400)),
    ]);
  } catch {
    // Ignore font loading fallback errors
  }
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

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

/**
 * Renders the compact Bengali payment guide card onto a high-DPI offscreen canvas
 * using Hind Siliguri for the A5 Landscape right column with tight line spacing.
 */
function renderBengaliPaymentGuideImage(
  guide: InvoicePaymentGuideData,
  widthMm: number,
  heightMm: number
): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const pxPerMm = 7;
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
    drawRoundedRectPath(ctx, 1, 1, w - 2, h - 2, 14);
    ctx.fill();
    ctx.stroke();

    const fontFamily = '"Hind Siliguri", sans-serif';
    const padX = 18;

    // Title
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 17.5px ${fontFamily}`;
    ctx.textBaseline = 'top';
    ctx.fillText(guide.title, padX, 12);

    // Hairline divider under title
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(padX, 40);
    ctx.lineTo(w - padX, 40);
    ctx.stroke();

    // Tight numbered vertical steps (১–৫) with zero wasted gaps
    let curY = 50;
    const lineStep = 31;
    const textMaxW = w - padX * 2 - 26;
    guide.steps.forEach((step) => {
      ctx.fillStyle = INVOICE_MODERN_THEME.headerPrimaryHex;
      ctx.font = `700 16.5px ${fontFamily}`;
      ctx.fillText(step.serial, padX, curY);

      ctx.fillStyle = '#334155';
      ctx.font = `500 16px ${fontFamily}`;
      const wrapped = wrapCanvasText(ctx, step.text, textMaxW);
      wrapped.forEach((line, idx) => {
        ctx.fillText(line, padX + 24, curY + idx * 22);
      });
      curY += wrapped.length > 1 ? 22 * wrapped.length + 7 : lineStep;
    });

    // Bottom hairline + helpline
    const helpDivY = h - 42;
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(padX, helpDivY);
    ctx.lineTo(w - padX, helpDivY);
    ctx.stroke();

    ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
    ctx.font = `700 16px ${fontFamily}`;
    ctx.fillText(guide.helpline, padX, helpDivY + 10);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
    return dataUrl.startsWith('data:image/jpeg') ? dataUrl : null;
  } catch {
    return null;
  }
}

/**
 * Renders the "বিশেষ দ্রষ্টব্য:" organized notice box onto a high-DPI offscreen canvas
 * using Hind Siliguri for the A5 Landscape right column beneath Payment Instructions.
 */
function renderBengaliSpecialNotesImage(
  specialNotes: InvoiceSpecialNotesData,
  widthMm: number,
  heightMm: number
): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const pxPerMm = 7;
    const w = Math.round(widthMm * pxPerMm);
    const h = Math.round(heightMm * pxPerMm);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#F0FDF4';
    ctx.strokeStyle = '#BBF7D0';
    ctx.lineWidth = 2;
    drawRoundedRectPath(ctx, 1, 1, w - 2, h - 2, 14);
    ctx.fill();
    ctx.stroke();

    const fontFamily = '"Hind Siliguri", sans-serif';
    const padX = 18;

    ctx.fillStyle = '#065F46';
    ctx.font = `700 16.5px ${fontFamily}`;
    ctx.textBaseline = 'top';
    ctx.fillText(specialNotes.title, padX, 11);

    ctx.strokeStyle = '#DCFCE7';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(padX, 37);
    ctx.lineTo(w - padX, 37);
    ctx.stroke();

    let curY = 47;
    const textMaxW = w - padX * 2 - 18;
    specialNotes.notes.forEach((note) => {
      ctx.fillStyle = '#059669';
      ctx.font = `700 16px ${fontFamily}`;
      ctx.fillText(note.serial, padX, curY);

      ctx.fillStyle = '#1E293B';
      ctx.font = `500 15.2px ${fontFamily}`;
      const wrapped = wrapCanvasText(ctx, note.text, textMaxW);
      wrapped.forEach((line, idx) => {
        ctx.fillText(line, padX + 16, curY + idx * 23);
      });
      curY += wrapped.length * 23 + 12;
    });

    const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
    return dataUrl.startsWith('data:image/jpeg') ? dataUrl : null;
  } catch {
    return null;
  }
}

/**
 * Builds a modern, branded SpeedNet Rupsha A5 Landscape (210 x 148 mm) PDF Invoice
 * with an Emerald Green header, Green PAID seal, tight Hind Siliguri instructions,
 * বিশেষ দ্রষ্টব্য box, and bottom-left APPROVED / SpeedNet Rupsha seal (right side blank).
 */
export function buildInvoicePdfDocument(receipt: PaymentReceipt): jsPDF {
  const doc = new jsPDF({
    orientation: INVOICE_PAGE_SIZE_MM.orientation,
    unit: 'mm',
    format: INVOICE_PAGE_SIZE_MM.format,
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210 mm on A5 Landscape
  const margin = 8;
  const contentWidth = pageWidth - margin * 2; // 194 mm

  const [dR, dG, dB] = INVOICE_MODERN_THEME.headerDeepRgb;
  const [pR, pG, pB] = INVOICE_MODERN_THEME.headerPrimaryRgb;
  const [aR, aG, aB] = INVOICE_MODERN_THEME.headerAccentRgb;
  const [subR, subG, subB] = INVOICE_MODERN_THEME.headerSubtitleRgb;
  const [ptR, ptG, ptB] = INVOICE_MODERN_THEME.paidBadgeTextRgb;
  const [bgR, bgG, bgB] = INVOICE_MODERN_THEME.paidSoftBgRgb;
  const [bdR, bdG, bdB] = INVOICE_MODERN_THEME.paidSoftBorderRgb;
  const [mR, mG, mB] = INVOICE_MODERN_THEME.methodAccentRgb;

  // Modern layered emerald header
  doc.setFillColor(dR, dG, dB);
  doc.rect(0, 0, pageWidth, 22.5, 'F');

  doc.setFillColor(pR, pG, pB);
  doc.triangle(118, 0, pageWidth, 0, pageWidth, 22.5, 'F');
  doc.triangle(118, 0, 96, 22.5, pageWidth, 22.5, 'F');

  doc.setFillColor(aR, aG, aB);
  doc.rect(0, 22.5, pageWidth, 1.2, 'F');

  // Brand title & receipt subtitle
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(BRAND_NAME, margin, 9.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(subR, subG, subB);
  doc.text('High-Speed Broadband Internet  |  Official Payment Receipt', margin, 14.5);
  doc.setFontSize(7);
  doc.text(
    `Helpline: ${HELPLINE_NUMBER}   |   bKash / Nagad Merchant: ${MERCHANT_NUMBER}`,
    margin,
    19.2
  );

  // Modern PAID seal stamp box in top header
  const badgeX = pageWidth - margin - 27;
  const badgeY = 4.5;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(aR, aG, aB);
  doc.roundedRect(badgeX, badgeY, 27, 13.5, 2.2, 2.2, 'FD');

  doc.setTextColor(ptR, ptG, ptB);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('PAID', badgeX + 13.5, badgeY + 6.9, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6);
  doc.setTextColor(pR, pG, pB);
  doc.text('VERIFIED', badgeX + 13.5, badgeY + 11.1, { align: 'center' });

  // Full-width Metadata Strip
  const metaY = 26.8;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, metaY, contentWidth, 12.5, 2.2, 2.2, 'FD');

  const metaColW = contentWidth / 4;
  const metaItems = [
    { label: 'INVOICE NO', value: truncateText(toPdfSafeText(receipt.invoiceNo), 20) },
    { label: 'PAYMENT DATE', value: formatDDMMYYYY(receipt.paymentDate) },
    { label: 'PAYMENT METHOD', value: toPdfSafeText(receipt.method) },
    { label: 'VALIDITY EXTENDED', value: `+${receipt.extendDays} Days` },
  ];

  metaItems.forEach((item, idx) => {
    const x = margin + idx * metaColW + 3.5;
    if (idx > 0) {
      doc.setDrawColor(226, 232, 240);
      doc.line(margin + idx * metaColW, metaY + 2.4, margin + idx * metaColW, metaY + 10.1);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.8);
    doc.setTextColor(100, 116, 139);
    doc.text(item.label, x, metaY + 4.6);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    if (idx === 0) {
      doc.setTextColor(ptR, ptG, ptB);
    } else if (idx === 2) {
      doc.setTextColor(mR, mG, mB);
    } else {
      doc.setTextColor(15, 23, 42);
    }
    doc.text(item.value, x, metaY + 9.6);
  });

  // Two-column A5 Landscape geometry (Left: 110 mm, Gap: 5 mm, Right: 79 mm)
  const colGap = 5;
  const leftColX = margin;
  const leftColW = 110;
  const rightColX = leftColX + leftColW + colGap;
  const rightColW = contentWidth - leftColW - colGap; // 79 mm

  // LEFT COLUMN: 1) BILL TO
  let y = 44.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(15, 23, 42);
  doc.text('BILL TO (CUSTOMER DETAILS)', leftColX, y);

  y += 2.2;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(leftColX, y, leftColW, 21, 2.2, 2.2, 'FD');

  const billLeftX = leftColX + 3.8;
  const billRightX = leftColX + leftColW / 2 + 2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.setTextColor(100, 116, 139);
  doc.text('Customer Name', billLeftX, y + 4.7);
  doc.text('Internet ID (Cust ID)', billRightX, y + 4.7);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(15, 23, 42);
  doc.text(
    truncateText(toPdfSafeText(receipt.customerName, `Customer #${receipt.custId}`), 25),
    billLeftX,
    y + 9.1
  );
  doc.setTextColor(ptR, ptG, ptB);
  doc.text(toPdfSafeText(receipt.custId), billRightX, y + 9.1);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.setTextColor(100, 116, 139);
  doc.text('Mobile Number', billLeftX, y + 14.3);
  doc.text('Subscribed Package', billRightX, y + 14.3);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(30, 41, 59);
  doc.text(toPdfSafeText(receipt.customerMobile), billLeftX, y + 18.6);
  doc.text(truncateText(toPdfSafeText(receipt.packageName), 24), billRightX, y + 18.6);

  // LEFT COLUMN: 2) PAYMENT SUMMARY
  y += 25.3;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(15, 23, 42);
  doc.text('PAYMENT SUMMARY', leftColX, y);

  y += 2.2;
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(leftColX, y, leftColW, 6.2, 1.4, 1.4, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.4);
  doc.text('DESCRIPTION', leftColX + 3.5, y + 4.2);
  doc.text('VALIDITY', leftColX + 63, y + 4.2);
  doc.text('AMOUNT (BDT)', leftColX + leftColW - 3.5, y + 4.2, { align: 'right' });

  y += 6.2;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.rect(leftColX, y, leftColW, 11.8, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.text(
    truncateText(`Monthly Bill — ${toPdfSafeText(receipt.packageName)}`, 36),
    leftColX + 3.5,
    y + 4.8
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `ID: ${toPdfSafeText(receipt.custId)} · Paid via ${toPdfSafeText(receipt.method)}`,
    leftColX + 3.5,
    y + 9.2
  );

  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.text(`+${receipt.extendDays} Days`, leftColX + 63, y + 7);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.6);
  doc.setTextColor(ptR, ptG, ptB);
  doc.text(
    `BDT ${Math.round(receipt.amount).toLocaleString('en-US')}/-`,
    leftColX + leftColW - 3.5,
    y + 7.2,
    { align: 'right' }
  );

  // LEFT COLUMN: 3) FEATURED GREEN TOTAL & NEXT EXPIRY CARD
  y += 15;
  doc.setFillColor(bgR, bgG, bgB);
  doc.setDrawColor(bdR, bdG, bdB);
  doc.roundedRect(leftColX, y, leftColW, 21.5, 2.2, 2.2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.2);
  doc.setTextColor(ptR, ptG, ptB);
  doc.text('NEXT EXPIRY DATE (ACTIVE UNTIL)', leftColX + 4, y + 5.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.8);
  doc.setTextColor(15, 23, 42);
  doc.text(formatLongDate(receipt.newExpDate), leftColX + 4, y + 12.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.3);
  doc.setTextColor(71, 85, 105);
  doc.text(`Previous Expiry: ${formatLongDate(receipt.previousExpDate)}`, leftColX + 4, y + 17.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.2);
  doc.setTextColor(ptR, ptG, ptB);
  doc.text('TOTAL PAID AMOUNT', leftColX + leftColW - 4, y + 5.8, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(ptR, ptG, ptB);
  doc.text(
    `BDT ${Math.round(receipt.amount).toLocaleString('en-US')}/-`,
    leftColX + leftColW - 4,
    y + 14.5,
    { align: 'right' }
  );

  // RIGHT COLUMN: 1) PAYMENT INSTRUCTIONS (Hind Siliguri, tight spacing)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(15, 23, 42);
  doc.text('PAYMENT INSTRUCTIONS', rightColX, 44.5);

  const guideY = 46.7;
  const guideH = 39.5;
  const guideData = getInvoicePaymentGuideData(receipt);
  const bengaliGuideImage = renderBengaliPaymentGuideImage(guideData, rightColW, guideH);

  if (bengaliGuideImage) {
    doc.addImage(bengaliGuideImage, 'JPEG', rightColX, guideY, rightColW, guideH, undefined, 'FAST');
  } else {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(rightColX, guideY, rightColW, guideH, 2.2, 2.2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(15, 23, 42);
    doc.text('Bill Payment Guide (bKash / Nagad)', rightColX + 3.5, guideY + 5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(51, 65, 85);
    const fallbackSteps = [
      '1. Open Payment in bKash / Nagad App',
      `2. Merchant Number: ${MERCHANT_NUMBER}`,
      `3. Bill Amount: ${Math.round(receipt.amount)}/-`,
      `4. Reference: ${toPdfSafeText(receipt.custId)}`,
      '5. Complete payment with PIN',
      `Helpline: ${HELPLINE_NUMBER}`,
    ];
    fallbackSteps.forEach((line, idx) => {
      doc.text(line, rightColX + 3.5, guideY + 10.2 + idx * 4.7);
    });
  }

  // RIGHT COLUMN: 2) SPECIAL NOTICE ("বিশেষ দ্রষ্টব্য:") aligned flush with left column bottom
  const notesY = guideY + guideH + 3; // 89.2 mm
  const notesH = 27.5; // ends at 116.7 mm — flush with left column!
  const specialNotesData = getInvoiceSpecialNotesData();
  const specialNotesImage = renderBengaliSpecialNotesImage(specialNotesData, rightColW, notesH);

  if (specialNotesImage) {
    doc.addImage(specialNotesImage, 'JPEG', rightColX, notesY, rightColW, notesH, undefined, 'FAST');
  } else {
    doc.setFillColor(240, 253, 244);
    doc.setDrawColor(187, 247, 208);
    doc.roundedRect(rightColX, notesY, rightColW, notesH, 2.2, 2.2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(6, 95, 70);
    doc.text('Special Notice:', rightColX + 3.5, notesY + 5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.3);
    doc.setTextColor(30, 41, 59);
    doc.text('• Pay monthly bill before expiry.', rightColX + 3.5, notesY + 10.5);
    doc.text(`• Keep receipt. Support: ${HELPLINE_NUMBER}`, rightColX + 3.5, notesY + 15.8);
  }

  // Bottom-Left Official Approval Seal ("APPROVED" / "SpeedNet Rupsha") — Right side blank
  const sealX = margin;
  const sealY = 122;
  const sealW = 42;
  const sealH = 13;

  doc.setFillColor(240, 253, 244);
  doc.setDrawColor(ptR, ptG, ptB);
  doc.setLineWidth(0.5);
  doc.roundedRect(sealX, sealY, sealW, sealH, 2, 2, 'FD');

  doc.setDrawColor(aR, aG, aB);
  doc.setLineWidth(0.25);
  doc.roundedRect(sealX + 1.1, sealY + 1.1, sealW - 2.2, sealH - 2.2, 1.4, 1.4, 'D');

  doc.setTextColor(ptR, ptG, ptB);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text('APPROVED', sealX + sealW / 2, sealY + 5.6, { align: 'center' });

  doc.setDrawColor(167, 243, 208);
  doc.line(sealX + 4, sealY + 7.2, sealX + sealW - 4, sealY + 7.2);

  doc.setTextColor(dR, dG, dB);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.text(BRAND_NAME, sealX + sealW / 2, sealY + 10.8, { align: 'center' });

  // Quiet centered footer
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Thank you for staying connected with ${BRAND_NAME}. This is a computer-generated receipt.`,
    pageWidth / 2,
    142.8,
    { align: 'center' }
  );

  return doc;
}

/**
 * Renders the modern A5 Landscape (210 x 148 mm) Invoice onto a high-DPI HTML5 Canvas
 * using Hind Siliguri for tight Payment Instructions & বিশেষ দ্রষ্টব্য, with the
 * bottom-left APPROVED / SpeedNet Rupsha seal and empty bottom-right side.
 */
function renderFullA5InvoiceToCanvas(receipt: PaymentReceipt): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;

  const pxPerMm = 8; // 1680 x 1184 px — crisp high-DPI A5 Landscape photo
  const pageWidthMm = INVOICE_PAGE_SIZE_MM.width; // 210
  const pageHeightMm = INVOICE_PAGE_SIZE_MM.height; // 148
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(pageWidthMm * pxPerMm);
  canvas.height = Math.round(pageHeightMm * pxPerMm);

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const m = (val: number) => val * pxPerMm;
  const marginMm = 8;
  const contentWidthMm = pageWidthMm - marginMm * 2; // 194 mm
  const displayFont = '"Plus Jakarta Sans", "Hind Siliguri", system-ui, sans-serif';
  const monoFont = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
  const bengaliFont = '"Hind Siliguri", sans-serif';

  // Crisp paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Modern Emerald Green Gradient Header with architectural light arcs
  const grad = ctx.createLinearGradient(0, 0, m(pageWidthMm), m(22.5));
  grad.addColorStop(0, INVOICE_MODERN_THEME.headerDeepHex);
  grad.addColorStop(0.55, INVOICE_MODERN_THEME.headerPrimaryHex);
  grad.addColorStop(1, '#0D9488');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, m(pageWidthMm), m(22.5));

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, m(pageWidthMm), m(22.5));
  ctx.clip();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.065)';
  ctx.beginPath();
  ctx.arc(m(pageWidthMm - 20), m(3), m(22), 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.beginPath();
  ctx.arc(m(pageWidthMm - 42), m(21), m(14), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = INVOICE_MODERN_THEME.headerAccentHex;
  ctx.fillRect(0, m(22.5), m(pageWidthMm), m(1.2));

  // WiFi emblem chip
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  drawRoundedRectPath(ctx, m(marginMm), m(4.2), m(7.4), m(7.4), m(1.6));
  ctx.fill();

  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  const iconCx = m(marginMm + 3.7);
  const iconCy = m(9.3);
  ctx.beginPath();
  ctx.arc(iconCx, iconCy, m(2.35), Math.PI * 1.2, Math.PI * 1.8);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(iconCx, iconCy, m(1.35), Math.PI * 1.2, Math.PI * 1.8);
  ctx.stroke();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(iconCx, iconCy + m(0.35), m(0.46), 0, Math.PI * 2);
  ctx.fill();

  // Brand title & subtitle
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 ${m(4.9)}px ${displayFont}`;
  ctx.fillText(BRAND_NAME, m(marginMm + 9.6), m(9.4));

  ctx.fillStyle = INVOICE_MODERN_THEME.headerSubtitleHex;
  ctx.font = `600 ${m(2.45)}px ${displayFont}`;
  ctx.fillText('High-Speed Broadband Internet  ·  Official Payment Receipt', m(marginMm), m(14.7));

  ctx.font = `600 ${m(2.3)}px ${monoFont}`;
  ctx.fillText(
    `Helpline: ${HELPLINE_NUMBER}   |   bKash / Nagad Merchant: ${MERCHANT_NUMBER}`,
    m(marginMm),
    m(19.4)
  );

  // Green PAID Verified badge in top right
  const badgeX = pageWidthMm - marginMm - 27;
  const badgeY = 4.4;
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = INVOICE_MODERN_THEME.paidSoftBorderHex;
  ctx.lineWidth = 2;
  drawRoundedRectPath(ctx, m(badgeX), m(badgeY), m(27), m(13.7), m(2.2));
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `900 ${m(3.5)}px ${displayFont}`;
  ctx.fillText('✓ PAID', m(badgeX + 13.5), m(badgeY + 7.2));
  ctx.fillStyle = INVOICE_MODERN_THEME.headerPrimaryHex;
  ctx.font = `800 ${m(1.85)}px ${displayFont}`;
  ctx.fillText('VERIFIED', m(badgeX + 13.5), m(badgeY + 11.4));

  // Full-width Metadata Strip
  ctx.textAlign = 'left';
  const metaY = 26.8;
  ctx.fillStyle = '#F8FAFC';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  drawRoundedRectPath(ctx, m(marginMm), m(metaY), m(contentWidthMm), m(12.5), m(2.2));
  ctx.fill();
  ctx.stroke();

  const metaColW = contentWidthMm / 4;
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
    const xMm = marginMm + idx * metaColW + 3.5;
    if (idx > 0) {
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(m(marginMm + idx * metaColW), m(metaY + 2.3));
      ctx.lineTo(m(marginMm + idx * metaColW), m(metaY + 10.2));
      ctx.stroke();
    }

    ctx.fillStyle = '#64748B';
    ctx.font = `700 ${m(1.95)}px ${displayFont}`;
    ctx.fillText(item.label, m(xMm), m(metaY + 4.7));

    ctx.fillStyle = item.color;
    ctx.font = `700 ${m(2.55)}px ${item.isMono ? monoFont : displayFont}`;
    ctx.fillText(item.value, m(xMm), m(metaY + 9.8));
  });

  // Two-column A5 Landscape geometry
  const colGap = 5;
  const leftColX = marginMm;
  const leftColW = 110;
  const rightColX = leftColX + leftColW + colGap;
  const rightColW = contentWidthMm - leftColW - colGap; // 79 mm

  // LEFT COLUMN: 1) BILL TO
  let yMm = 44.5;
  ctx.fillStyle = '#0F172A';
  ctx.font = `800 ${m(2.45)}px ${displayFont}`;
  ctx.fillText('BILL TO (CUSTOMER DETAILS)', m(leftColX), m(yMm));

  yMm += 2.2;
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  drawRoundedRectPath(ctx, m(leftColX), m(yMm), m(leftColW), m(21), m(2.2));
  ctx.fill();
  ctx.stroke();

  const billLeftX = leftColX + 3.8;
  const billRightX = leftColX + leftColW / 2 + 2;

  ctx.fillStyle = '#64748B';
  ctx.font = `600 ${m(2.05)}px ${displayFont}`;
  ctx.fillText('Customer Name', m(billLeftX), m(yMm + 4.7));
  ctx.fillText('Internet ID (Cust ID)', m(billRightX), m(yMm + 4.7));

  ctx.fillStyle = '#0F172A';
  ctx.font = `800 ${m(3.05)}px ${displayFont}`;
  ctx.fillText(
    truncateText(receipt.customerName || `Customer #${receipt.custId}`, 24),
    m(billLeftX),
    m(yMm + 9.2)
  );
  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `800 ${m(3.05)}px ${monoFont}`;
  ctx.fillText(String(receipt.custId), m(billRightX), m(yMm + 9.2));

  ctx.fillStyle = '#64748B';
  ctx.font = `600 ${m(2.05)}px ${displayFont}`;
  ctx.fillText('Mobile Number', m(billLeftX), m(yMm + 14.4));
  ctx.fillText('Subscribed Package', m(billRightX), m(yMm + 14.4));

  ctx.fillStyle = '#1E293B';
  ctx.font = `700 ${m(2.65)}px ${monoFont}`;
  ctx.fillText(String(receipt.customerMobile || '-'), m(billLeftX), m(yMm + 18.7));
  ctx.font = `700 ${m(2.65)}px ${displayFont}`;
  ctx.fillText(truncateText(String(receipt.packageName || '-'), 24), m(billRightX), m(yMm + 18.7));

  // LEFT COLUMN: 2) PAYMENT SUMMARY
  yMm += 25.3;
  ctx.fillStyle = '#0F172A';
  ctx.font = `800 ${m(2.45)}px ${displayFont}`;
  ctx.fillText('PAYMENT SUMMARY', m(leftColX), m(yMm));

  yMm += 2.2;
  ctx.fillStyle = '#0F172A';
  drawRoundedRectPath(ctx, m(leftColX), m(yMm), m(leftColW), m(6.2), m(1.5));
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${m(2.1)}px ${displayFont}`;
  ctx.fillText('DESCRIPTION', m(leftColX + 3.5), m(yMm + 4.2));
  ctx.fillText('VALIDITY', m(leftColX + 63), m(yMm + 4.2));
  ctx.textAlign = 'right';
  ctx.fillText('AMOUNT (BDT)', m(leftColX + leftColW - 3.5), m(yMm + 4.2));

  yMm += 6.2;
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.fillRect(m(leftColX), m(yMm), m(leftColW), m(11.8));
  ctx.strokeRect(m(leftColX), m(yMm), m(leftColW), m(11.8));

  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 ${m(2.6)}px ${displayFont}`;
  ctx.fillText(
    truncateText(`Monthly Bill — ${receipt.packageName}`, 36),
    m(leftColX + 3.5),
    m(yMm + 4.8)
  );
  ctx.fillStyle = '#64748B';
  ctx.font = `500 ${m(2.15)}px ${displayFont}`;
  ctx.fillText(
    `ID: ${receipt.custId} · Paid via ${receipt.method}`,
    m(leftColX + 3.5),
    m(yMm + 9.2)
  );

  ctx.fillStyle = '#1E293B';
  ctx.font = `600 ${m(2.5)}px ${monoFont}`;
  ctx.fillText(`+${receipt.extendDays} Days`, m(leftColX + 63), m(yMm + 7.1));

  ctx.textAlign = 'right';
  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `800 ${m(3.05)}px ${monoFont}`;
  const amountFormatted = `BDT ${Math.round(receipt.amount).toLocaleString('en-US')}/-`;
  ctx.fillText(amountFormatted, m(leftColX + leftColW - 3.5), m(yMm + 7.3));

  // LEFT COLUMN: 3) FEATURED EMERALD GREEN TOTAL & NEXT EXPIRY BOX
  yMm += 15;
  ctx.fillStyle = INVOICE_MODERN_THEME.paidSoftBgHex;
  ctx.strokeStyle = INVOICE_MODERN_THEME.paidSoftBorderHex;
  ctx.lineWidth = 1.8;
  drawRoundedRectPath(ctx, m(leftColX), m(yMm), m(leftColW), m(21.5), m(2.2));
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `800 ${m(2.05)}px ${displayFont}`;
  ctx.fillText('NEXT EXPIRY DATE (ACTIVE UNTIL)', m(leftColX + 4), m(yMm + 5.8));

  ctx.fillStyle = '#0F172A';
  ctx.font = `800 ${m(3.5)}px ${displayFont}`;
  ctx.fillText(formatLongDate(receipt.newExpDate), m(leftColX + 4), m(yMm + 12.4));

  ctx.fillStyle = '#475569';
  ctx.font = `500 ${m(2.15)}px ${displayFont}`;
  ctx.fillText(
    `Previous Expiry: ${formatLongDate(receipt.previousExpDate)}`,
    m(leftColX + 4),
    m(yMm + 17.6)
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `800 ${m(2.05)}px ${displayFont}`;
  ctx.fillText('TOTAL PAID AMOUNT', m(leftColX + leftColW - 4), m(yMm + 5.8));

  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `900 ${m(4.6)}px ${monoFont}`;
  ctx.fillText(amountFormatted, m(leftColX + leftColW - 4), m(yMm + 14.8));

  // RIGHT COLUMN: 1) COMPACT PAYMENT INSTRUCTIONS (Hind Siliguri, zero wasted gaps)
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = `800 ${m(2.45)}px ${displayFont}`;
  ctx.fillText('PAYMENT INSTRUCTIONS', m(rightColX), m(44.5));

  const guideY = 46.7;
  const guideH = 39.5;
  const guide = getInvoicePaymentGuideData(receipt);

  ctx.fillStyle = '#F8FAFC';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  drawRoundedRectPath(ctx, m(rightColX), m(guideY), m(rightColW), m(guideH), m(2.2));
  ctx.fill();
  ctx.stroke();

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 ${m(2.5)}px ${bengaliFont}`;
  ctx.fillText(guide.title, m(rightColX + 2.8), m(guideY + 1.8));

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(m(rightColX + 2.8), m(guideY + 5.8));
  ctx.lineTo(m(rightColX + rightColW - 2.8), m(guideY + 5.8));
  ctx.stroke();

  let stepYMm = guideY + 7.2;
  const stepMaxWidthPx = m(rightColW - 9.2);
  guide.steps.forEach((step) => {
    ctx.fillStyle = INVOICE_MODERN_THEME.headerPrimaryHex;
    ctx.font = `700 ${m(2.3)}px ${bengaliFont}`;
    ctx.fillText(step.serial, m(rightColX + 2.8), m(stepYMm));

    ctx.fillStyle = '#334155';
    ctx.font = `500 ${m(2.25)}px ${bengaliFont}`;
    const lines = wrapCanvasText(ctx, step.text, stepMaxWidthPx);
    lines.forEach((line, idx) => {
      ctx.fillText(line, m(rightColX + 6.3), m(stepYMm + idx * 3.1));
    });
    stepYMm += lines.length > 1 ? lines.length * 3.1 + 1.1 : 4.45;
  });

  const guideHelpDivY = guideY + guideH - 6.2;
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(m(rightColX + 2.8), m(guideHelpDivY));
  ctx.lineTo(m(rightColX + rightColW - 2.8), m(guideHelpDivY));
  ctx.stroke();

  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `700 ${m(2.25)}px ${bengaliFont}`;
  ctx.fillText(guide.helpline, m(rightColX + 2.8), m(guideHelpDivY + 1.5));

  // RIGHT COLUMN: 2) ORGANIZED "বিশেষ দ্রষ্টব্য:" NOTICE BOX (aligned flush at y = 116.7 mm)
  const notesY = guideY + guideH + 3; // 89.2 mm
  const notesH = 27.5; // flush with left column bottom
  const specialNotes = getInvoiceSpecialNotesData();

  ctx.fillStyle = '#F0FDF4';
  ctx.strokeStyle = '#BBF7D0';
  ctx.lineWidth = 1.5;
  drawRoundedRectPath(ctx, m(rightColX), m(notesY), m(rightColW), m(notesH), m(2.2));
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#065F46';
  ctx.font = `700 ${m(2.4)}px ${bengaliFont}`;
  ctx.fillText(specialNotes.title, m(rightColX + 2.8), m(notesY + 1.7));

  ctx.strokeStyle = '#DCFCE7';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(m(rightColX + 2.8), m(notesY + 5.5));
  ctx.lineTo(m(rightColX + rightColW - 2.8), m(notesY + 5.5));
  ctx.stroke();

  let noteYMm = notesY + 6.8;
  const noteMaxWidthPx = m(rightColW - 8);
  specialNotes.notes.forEach((note) => {
    ctx.fillStyle = INVOICE_MODERN_THEME.headerPrimaryHex;
    ctx.font = `700 ${m(2.25)}px ${bengaliFont}`;
    ctx.fillText(note.serial, m(rightColX + 2.8), m(noteYMm));

    ctx.fillStyle = '#1E293B';
    ctx.font = `500 ${m(2.15)}px ${bengaliFont}`;
    const lines = wrapCanvasText(ctx, note.text, noteMaxWidthPx);
    lines.forEach((line, idx) => {
      ctx.fillText(line, m(rightColX + 5.3), m(noteYMm + idx * 3.35));
    });
    noteYMm += lines.length * 3.35 + 1.9;
  });

  // Bottom-Left Official Approval Seal ("APPROVED" / "SpeedNet Rupsha") — Right side blank
  const sealX = marginMm;
  const sealY = 122;
  const sealW = 42;
  const sealH = 13;

  ctx.fillStyle = '#F0FDF4';
  ctx.strokeStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.lineWidth = 2.6;
  drawRoundedRectPath(ctx, m(sealX), m(sealY), m(sealW), m(sealH), m(2));
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = INVOICE_MODERN_THEME.headerAccentHex;
  ctx.lineWidth = 1.1;
  drawRoundedRectPath(
    ctx,
    m(sealX + 1.1),
    m(sealY + 1.1),
    m(sealW - 2.2),
    m(sealH - 2.2),
    m(1.4)
  );
  ctx.stroke();

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  ctx.fillStyle = INVOICE_MODERN_THEME.paidBadgeTextHex;
  ctx.font = `900 ${m(2.9)}px ${displayFont}`;
  ctx.fillText('APPROVED', m(sealX + sealW / 2), m(sealY + 5.7));

  ctx.strokeStyle = '#A7F3D0';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(m(sealX + 4), m(sealY + 7.2));
  ctx.lineTo(m(sealX + sealW - 4), m(sealY + 7.2));
  ctx.stroke();

  ctx.fillStyle = INVOICE_MODERN_THEME.headerDeepHex;
  ctx.font = `800 ${m(2.45)}px ${displayFont}`;
  ctx.fillText(BRAND_NAME, m(sealX + sealW / 2), m(sealY + 10.9));

  // Quiet bottom footer
  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748B';
  ctx.font = `500 ${m(2.2)}px ${displayFont}`;
  ctx.fillText(
    `Thank you for staying connected with ${BRAND_NAME}. This is a computer-generated receipt.`,
    m(pageWidthMm / 2),
    m(142.8)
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
 * Generates an in-memory A5 PDF Blob so it can be previewed inline, downloaded, or shared via WhatsApp.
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
 * Generates an in-memory high-DPI PNG or JPG Photo Blob of the modern A5 Invoice
 * after ensuring Hind Siliguri and display fonts have finished loading.
 */
export async function buildInvoiceImageBlob(
  receipt: PaymentReceipt,
  format: InvoiceImageFormat
): Promise<InvoiceFileBundle | null> {
  if (typeof document === 'undefined') return null;
  await ensureInvoiceFontsLoaded();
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
