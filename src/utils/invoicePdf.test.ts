import assert from 'node:assert/strict';
import test from 'node:test';
import type { PaymentReceipt } from '../types/portal';
import {
  buildInvoiceImageBlob,
  buildInvoicePdfBlob,
  buildInvoicePdfDocument,
  buildInvoiceWhatsAppPayload,
  DEFAULT_INVOICE_VIEW_FORMAT,
  getInvoiceImageFilename,
  getInvoicePaymentGuideData,
  getInvoicePdfFilename,
  getInvoiceSpecialNotesData,
  INVOICE_MODERN_THEME,
  INVOICE_PAGE_SIZE_MM,
} from './invoicePdf';

const sampleReceipt: PaymentReceipt = {
  id: 'rcpt-test-1',
  invoiceNo: 'SPNET-2611-2276',
  custId: '15000',
  customerName: 'Seam',
  customerMobile: '01744755095',
  packageName: '30Mbps',
  amount: 400,
  method: 'Online',
  paymentDate: '2026-11-25',
  extendDays: 30,
  previousExpDate: '2026-11-25',
  newExpDate: '2026-12-25',
  receivedBy: 'Admin Desk',
  receivedById: 'emp-admin',
  createdAt: '2026-11-25T10:00:00.000Z',
};

test('getInvoicePdfFilename and getInvoiceImageFilename build clean .pdf, .png, and .jpg filenames', () => {
  assert.equal(getInvoicePdfFilename('SPNET-2611-2276'), 'SpeedNet-Invoice-SPNET-2611-2276.pdf');
  assert.equal(getInvoicePdfFilename('INV / 01'), 'SpeedNet-Invoice-INV-01.pdf');
  assert.equal(
    getInvoiceImageFilename('SPNET-2611-2276', 'png'),
    'SpeedNet-Invoice-SPNET-2611-2276.png'
  );
  assert.equal(
    getInvoiceImageFilename('SPNET-2611-2276', 'jpg'),
    'SpeedNet-Invoice-SPNET-2611-2276.jpg'
  );
  assert.equal(DEFAULT_INVOICE_VIEW_FORMAT, 'png');
});

test('getInvoicePaymentGuideData formats Bengali title and ১-৫ vertical steps', () => {
  const guide = getInvoicePaymentGuideData(sampleReceipt);
  assert.equal(guide.title, 'বিল পরিশোধের নিয়ম (বিকাশ / নগদ পেমেন্ট)');
  assert.deepEqual(
    guide.steps.map((s) => s.serial),
    ['১.', '২.', '৩.', '৪.', '৫.']
  );
  assert.ok(guide.steps[1].text.includes('01400003080'));
  assert.ok(guide.steps[2].text.includes('400/-'));
  assert.ok(guide.steps[3].text.includes('15000'));
  assert.ok(guide.helpline.includes('01986068012'));
});

test('getInvoiceSpecialNotesData provides বিশেষ দ্রষ্টব্য organized billing notices', () => {
  const notes = getInvoiceSpecialNotesData();
  assert.equal(notes.title, 'বিশেষ দ্রষ্টব্য:');
  assert.equal(notes.notes.length, 2);
  assert.ok(notes.notes[0].text.includes('মেয়াদ'));
  assert.ok(notes.notes[1].text.includes('01986068012'));
});

test('buildInvoicePdfDocument uses A5 landscape size, modern emerald theme, APPROVED seal, and blank right side', () => {
  assert.equal(INVOICE_PAGE_SIZE_MM.format, 'a5');
  assert.equal(INVOICE_PAGE_SIZE_MM.orientation, 'landscape');
  assert.equal(INVOICE_PAGE_SIZE_MM.width, 210);
  assert.equal(INVOICE_PAGE_SIZE_MM.height, 148);
  const doc = buildInvoicePdfDocument(sampleReceipt);
  const widthMm = doc.internal.pageSize.getWidth();
  const heightMm = doc.internal.pageSize.getHeight();
  assert.ok(
    Math.abs(widthMm - INVOICE_PAGE_SIZE_MM.width) < 1 &&
      Math.abs(heightMm - INVOICE_PAGE_SIZE_MM.height) < 1 &&
      widthMm > heightMm,
    `Expected A5 landscape (~210x148mm), got ${widthMm.toFixed(1)}x${heightMm.toFixed(1)}mm`
  );
  assert.deepEqual(INVOICE_MODERN_THEME.headerDeepRgb, [6, 78, 59]);
  assert.deepEqual(INVOICE_MODERN_THEME.headerPrimaryRgb, [5, 150, 105]);
  assert.deepEqual(INVOICE_MODERN_THEME.paidBadgeTextRgb, [4, 120, 87]);

  const arrayBuffer = doc.output('arraybuffer');
  const raw = Buffer.from(arrayBuffer).toString('latin1');

  assert.ok(raw.startsWith('%PDF-'), 'Output must start with PDF header');
  assert.ok(arrayBuffer.byteLength > 1500, 'PDF must contain rendered content');
  assert.ok(raw.includes('SPNET-2611-2276'), 'PDF must contain invoice number');
  assert.ok(raw.includes('Seam'), 'PDF must contain customer name');
  assert.ok(raw.includes('Online'), 'PDF must show Online payment method');
  assert.ok(raw.includes('BDT 400/-'), 'PDF must contain paid amount');
  assert.ok(raw.includes('APPROVED'), 'PDF must include APPROVED official seal');
  assert.ok(raw.includes('SpeedNet Rupsha'), 'PDF seal must include SpeedNet Rupsha');
  assert.ok(!raw.includes('Authorized Signature'), 'PDF must not include right-side Authorized Signature');
  assert.ok(raw.includes('01400003080'), 'PDF must include merchant number');
  assert.ok(raw.includes('01986068012'), 'PDF must include helpline number');
});

test('buildInvoicePdfBlob, buildInvoiceImageBlob (Node safe), and WhatsApp payload work cleanly', async () => {
  const bundle = buildInvoicePdfBlob(sampleReceipt);
  assert.equal(bundle.filename, 'SpeedNet-Invoice-SPNET-2611-2276.pdf');
  assert.equal(bundle.blob.type, 'application/pdf');
  assert.ok(bundle.sizeBytes > 1500);
  const head = Buffer.from(await bundle.blob.arrayBuffer()).subarray(0, 5).toString('latin1');
  assert.equal(head, '%PDF-');

  // Outside a browser DOM (Node test environment), buildInvoiceImageBlob resolves safely to null
  assert.equal(await buildInvoiceImageBlob(sampleReceipt, 'png'), null);
  assert.equal(await buildInvoiceImageBlob(sampleReceipt, 'jpg'), null);

  const wa = buildInvoiceWhatsAppPayload(sampleReceipt);
  assert.equal(wa.filename, bundle.filename);
  assert.ok(wa.whatsappUrl.startsWith('https://wa.me/8801744755095?text='));
  assert.ok(wa.message.includes('Seam'));
  assert.ok(wa.message.includes('15000'));
});
