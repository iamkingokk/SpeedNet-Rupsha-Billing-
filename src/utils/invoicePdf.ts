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

export function getInvoicePdfFilename(invoiceNo: string): string {
  const safeId = String(invoiceNo || 'RECEIPT')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `SpeedNet-Invoice-${safeId || 'RECEIPT'}.pdf`;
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

/**
 * Renders the Bengali payment guide card onto a high-DPI offscreen canvas in the browser
 * so jsPDF embeds perfectly shaped Bengali conjuncts, matras, and numerals.
 */
function renderBengaliPaymentGuideImage(
  guide: InvoicePaymentGuideData,
  widthMm: number,
  heightMm: number
): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const pxPerMm = 6; // Crisp ~152 DPI while keeping PDF lightweight (~60 KB) for WhatsApp
    const w = Math.round(widthMm * pxPerMm);
    const h = Math.round(heightMm * pxPerMm);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Solid white background for clean JPEG edges
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    const r = 18;
    ctx.fillStyle = '#F8FAFC';
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(r, 1);
    ctx.lineTo(w - r, 1);
    ctx.quadraticCurveTo(w - 1, 1, w - 1, r);
    ctx.lineTo(w - 1, h - r);
    ctx.quadraticCurveTo(w - 1, h - 1, w - r, h - 1);
    ctx.lineTo(r, h - 1);
    ctx.quadraticCurveTo(1, h - 1, 1, h - r);
    ctx.lineTo(1, r);
    ctx.quadraticCurveTo(1, 1, r, 1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Left emerald accent stripe
    ctx.fillStyle = '#057A55';
    ctx.fillRect(1, 12, 7, h - 24);

    const fontFamily = '"Hind Siliguri", "Noto Sans Bengali", "SolaimanLipi", system-ui, sans-serif';

    // Title
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 22px ${fontFamily}`;
    ctx.textBaseline = 'top';
    ctx.fillText(guide.title, 31, 17);

    // Helpline aligned right on title row
    ctx.save();
    ctx.fillStyle = '#047857';
    ctx.font = `700 18px ${fontFamily}`;
    ctx.textAlign = 'right';
    ctx.fillText(guide.helpline, w - 26, 19);
    ctx.restore();

    // Subtle divider under title
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(31, 48);
    ctx.lineTo(w - 26, 48);
    ctx.stroke();

    // Numbered vertical steps (১, ২, ৩, ৪, ৫)
    let curY = 58;
    const rowStep = 34;
    guide.steps.forEach((step) => {
      ctx.fillStyle = '#057A55';
      ctx.font = `700 19px ${fontFamily}`;
      ctx.fillText(step.serial, 33, curY);

      ctx.fillStyle = '#334155';
      ctx.font = `600 18.5px ${fontFamily}`;
      ctx.fillText(step.text, 64, curY);
      curY += rowStep;
    });

    const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
    return dataUrl.startsWith('data:image/jpeg') ? dataUrl : null;
  } catch {
    return null;
  }
}

/**
 * Builds a clean, branded SpeedNet Rupsha A4 PDF Invoice using jsPDF.
 */
export function buildInvoicePdfDocument(receipt: PaymentReceipt): jsPDF {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 16;
  const contentWidth = pageWidth - margin * 2;

  // Top emerald header banner
  doc.setFillColor(5, 122, 85); // Deep emerald
  doc.rect(0, 0, pageWidth, 42, 'F');

  // Subtle teal accent bar at bottom of header
  doc.setFillColor(13, 148, 136);
  doc.rect(0, 42, pageWidth, 2.5, 'F');

  // Brand title
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text(BRAND_NAME, margin, 19);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(209, 250, 229);
  doc.text('High-Speed Broadband Internet · Official Payment Receipt', margin, 26);
  doc.text(`Helpline: ${HELPLINE_NUMBER}   |   bKash / Nagad Merchant: ${MERCHANT_NUMBER}`, margin, 33);

  // PAID status stamp box in header
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(pageWidth - margin - 34, 12, 34, 18, 3, 3, 'F');
  doc.setTextColor(5, 122, 85);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('PAID', pageWidth - margin - 17, 21.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('VERIFIED', pageWidth - margin - 17, 26.8, { align: 'center' });

  // Invoice Metadata Strip
  let y = 55;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, contentWidth, 24, 3, 3, 'FD');

  const colW = contentWidth / 4;
  const metaItems = [
    { label: 'INVOICE NO', value: toPdfSafeText(receipt.invoiceNo) },
    { label: 'PAYMENT DATE', value: formatDDMMYYYY(receipt.paymentDate) },
    { label: 'PAYMENT METHOD', value: toPdfSafeText(receipt.method) },
    { label: 'VALIDITY EXTENDED', value: `+${receipt.extendDays} Days` },
  ];

  metaItems.forEach((item, idx) => {
    const x = margin + idx * colW + 5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(item.label, x, y + 8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(idx === 0 ? 5 : 15, idx === 0 ? 122 : 23, idx === 0 ? 85 : 42);
    doc.text(item.value, x, y + 17);
  });

  // Customer Billing Info Card
  y += 33;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('BILL TO (CUSTOMER DETAILS)', margin, y);

  y += 4;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, contentWidth, 34, 3, 3, 'FD');

  const leftX = margin + 6;
  const rightX = margin + contentWidth / 2 + 4;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Customer Name', leftX, y + 8);
  doc.text('Internet ID (Cust ID)', rightX, y + 8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(toPdfSafeText(receipt.customerName, `Customer #${receipt.custId}`), leftX, y + 14.5);
  doc.setTextColor(5, 122, 85);
  doc.text(toPdfSafeText(receipt.custId), rightX, y + 14.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Mobile Number', leftX, y + 23);
  doc.text('Subscribed Package', rightX, y + 23);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(30, 41, 59);
  doc.text(toPdfSafeText(receipt.customerMobile), leftX, y + 29.5);
  doc.text(toPdfSafeText(receipt.packageName), rightX, y + 29.5);

  // Itemized Service Table
  y += 45;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('PAYMENT SUMMARY', margin, y);

  y += 4;
  // Table header
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(margin, y, contentWidth, 10, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('DESCRIPTION', margin + 5, y + 6.5);
  doc.text('CYCLE / VALIDITY', margin + 92, y + 6.5);
  doc.text('AMOUNT (BDT)', pageWidth - margin - 5, y + 6.5, { align: 'right' });

  // Table row
  y += 10;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.rect(margin, y, contentWidth, 18, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Monthly Broadband Bill — ${toPdfSafeText(receipt.packageName)}`, margin + 5, y + 7.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`Internet ID: ${toPdfSafeText(receipt.custId)} · Paid via ${toPdfSafeText(receipt.method)}`, margin + 5, y + 13.5);

  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`+${receipt.extendDays} Days`, margin + 92, y + 10);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(5, 122, 85);
  doc.text(`BDT ${Math.round(receipt.amount).toLocaleString('en-US')}/-`, pageWidth - margin - 5, y + 10.5, {
    align: 'right',
  });

  // Total Paid & Next Expiry Highlight Box
  y += 26;
  doc.setFillColor(236, 253, 245);
  doc.setDrawColor(16, 185, 129);
  doc.roundedRect(margin, y, contentWidth, 28, 3, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(4, 120, 87);
  doc.text('NEXT EXPIRY DATE (ACTIVE UNTIL)', margin + 6, y + 9);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(formatLongDate(receipt.newExpDate), margin + 6, y + 18.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(`Previous Expiry: ${formatLongDate(receipt.previousExpDate)}`, margin + 6, y + 24);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(4, 120, 87);
  doc.text('TOTAL PAID AMOUNT', pageWidth - margin - 6, y + 9, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(5, 122, 85);
  doc.text(`BDT ${Math.round(receipt.amount).toLocaleString('en-US')}/-`, pageWidth - margin - 6, y + 19.5, {
    align: 'right',
  });

  // Bengali Online Payment Guide (numbered 1..5 vertical serial list)
  y += 34;
  const guideHeight = 44;
  const guideData = getInvoicePaymentGuideData(receipt);
  const bengaliGuideImage = renderBengaliPaymentGuideImage(guideData, contentWidth, guideHeight);

  if (bengaliGuideImage) {
    doc.addImage(bengaliGuideImage, 'JPEG', margin, y, contentWidth, guideHeight, undefined, 'FAST');
  } else {
    // Non-DOM fallback (e.g., unit tests in Node.js)
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(margin, y, contentWidth, guideHeight, 3, 3, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text('Bill Payment Guide (bKash / Nagad Payment)', margin + 6, y + 7.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    const fallbackSteps = [
      '1. Go to Payment option in bKash / Nagad App',
      `2. Merchant Number: ${MERCHANT_NUMBER}`,
      `3. Bill Amount: ${Math.round(receipt.amount)}/-`,
      `4. Reference: ${toPdfSafeText(receipt.custId)}`,
      `5. Complete payment with PIN   |   Helpline: ${HELPLINE_NUMBER}`,
    ];
    fallbackSteps.forEach((line, idx) => {
      doc.text(line, margin + 6, y + 14.5 + idx * 5.6);
    });
  }

  // Signature & Received By Footer
  y += guideHeight + 13;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, margin + 58, y);
  doc.line(pageWidth - margin - 58, y, pageWidth - margin, y);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(`Received By: ${toPdfSafeText(receipt.receivedBy, 'SpeedNet Accounts Desk')}`, margin, y + 5.5);
  doc.text('Authorized Signature', pageWidth - margin, y + 5.5, { align: 'right' });

  // Bottom thank-you note
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Thank you for staying connected with ${BRAND_NAME}. This is a computer-generated receipt.`,
    pageWidth / 2,
    284,
    { align: 'center' }
  );

  return doc;
}

export interface InvoicePdfBundle {
  blob: Blob;
  filename: string;
  sizeBytes: number;
}

export interface InvoiceWhatsAppShareResult {
  mode: 'native-share' | 'download-and-whatsapp' | 'cancelled';
  filename: string;
  whatsappUrl: string;
  message: string;
}

/**
 * Generates an in-memory PDF Blob so it can be previewed inline, downloaded, or shared via WhatsApp.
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
 * Triggers a browser file download from an already-generated PDF Blob.
 */
export function downloadPdfBlob(blob: Blob, filename: string): void {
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
 * Generates and triggers an immediate .pdf file download in the browser.
 */
export function downloadInvoicePdf(receipt: PaymentReceipt): string {
  const { blob, filename } = buildInvoicePdfBlob(receipt);
  downloadPdfBlob(blob, filename);
  return filename;
}

/**
 * Synchronously checks whether the current browser supports native Web Share Level 2 file sharing
 * for an invoice PDF file (typically mobile Chrome/Safari/Edge/Android WebView).
 */
export function canSharePdfViaWebShare(bundle?: Pick<InvoicePdfBundle, 'blob' | 'filename'> | null): boolean {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function' ||
    typeof File === 'undefined'
  ) {
    return false;
  }
  try {
    const sampleBlob = bundle?.blob || new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    const sampleName = bundle?.filename || 'invoice.pdf';
    const pdfFile = new File([sampleBlob], sampleName, { type: 'application/pdf' });
    return navigator.canShare({ files: [pdfFile] });
  } catch {
    return false;
  }
}

/**
 * Shares the generated Invoice PDF directly to WhatsApp via Web Share API (mobile/supported browsers),
 * or downloads the PDF cleanly and returns the customer's pre-filled WhatsApp chat link on desktop.
 */
export async function shareInvoicePdfToWhatsApp(
  receipt: PaymentReceipt,
  precomputed?: InvoicePdfBundle | null
): Promise<InvoiceWhatsAppShareResult> {
  const bundle = precomputed || buildInvoicePdfBlob(receipt);
  const { message, whatsappUrl } = buildInvoiceWhatsAppPayload(receipt);

  if (canSharePdfViaWebShare(bundle)) {
    const pdfFile = new File([bundle.blob], bundle.filename, { type: 'application/pdf' });
    try {
      await navigator.share({
        files: [pdfFile],
        title: `SpeedNet Rupsha Invoice ${receipt.invoiceNo}`,
        text: message,
      });
      return {
        mode: 'native-share',
        filename: bundle.filename,
        whatsappUrl,
        message,
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return {
          mode: 'cancelled',
          filename: bundle.filename,
          whatsappUrl,
          message,
        };
      }
      // Fall through to download + WhatsApp chat link if native share is blocked (e.g. iframe policy)
    }
  }

  downloadPdfBlob(bundle.blob, bundle.filename);
  return {
    mode: 'download-and-whatsapp',
    filename: bundle.filename,
    whatsappUrl,
    message,
  };
}

