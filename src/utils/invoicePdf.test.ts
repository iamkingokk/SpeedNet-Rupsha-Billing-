import assert from 'node:assert/strict';
import test from 'node:test';
import type { PaymentReceipt } from '../types/portal';
import {
  buildInvoicePdfBlob,
  buildInvoicePdfDocument,
  buildInvoiceWhatsAppPayload,
  getInvoicePaymentGuideData,
  getInvoicePdfFilename,
} from './invoicePdf';

const sampleReceipt: PaymentReceipt = {
  id: 'rcpt-test-1',
  invoiceNo: 'SPNET-2611-2276',
  custId: '15000',
  customerName: 'Seam',
  customerMobile: '01744755095',
  packageName: '30Mbps',
  amount: 400,
  method: 'bKash',
  paymentDate: '2026-11-25',
  extendDays: 30,
  previousExpDate: '2026-11-25',
  newExpDate: '2026-12-25',
  receivedBy: 'Admin Desk',
  receivedById: 'emp-admin',
  createdAt: '2026-11-25T10:00:00.000Z',
};

test('getInvoicePdfFilename builds clean .pdf filename', () => {
  assert.equal(getInvoicePdfFilename('SPNET-2611-2276'), 'SpeedNet-Invoice-SPNET-2611-2276.pdf');
  assert.equal(getInvoicePdfFilename('INV / 01'), 'SpeedNet-Invoice-INV-01.pdf');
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

test('buildInvoicePdfDocument produces valid PDF bytes containing invoice details', () => {
  const doc = buildInvoicePdfDocument(sampleReceipt);
  const arrayBuffer = doc.output('arraybuffer');
  const raw = Buffer.from(arrayBuffer).toString('latin1');

  assert.ok(raw.startsWith('%PDF-'), 'Output must start with PDF header');
  assert.ok(arrayBuffer.byteLength > 1500, 'PDF must contain rendered content');
  assert.ok(raw.includes('SPNET-2611-2276'), 'PDF must contain invoice number');
  assert.ok(raw.includes('Seam'), 'PDF must contain customer name');
  assert.ok(raw.includes('BDT 400/-'), 'PDF must contain paid amount');
  assert.ok(raw.includes('01400003080'), 'PDF must include merchant number');
  assert.ok(raw.includes('01986068012'), 'PDF must include helpline number');
});

test('buildInvoicePdfBlob and buildInvoiceWhatsAppPayload return previewable PDF blob and wa.me link', async () => {
  const bundle = buildInvoicePdfBlob(sampleReceipt);
  assert.equal(bundle.filename, 'SpeedNet-Invoice-SPNET-2611-2276.pdf');
  assert.equal(bundle.blob.type, 'application/pdf');
  assert.ok(bundle.sizeBytes > 1500);
  const head = Buffer.from(await bundle.blob.arrayBuffer()).subarray(0, 5).toString('latin1');
  assert.equal(head, '%PDF-');

  const wa = buildInvoiceWhatsAppPayload(sampleReceipt);
  assert.equal(wa.filename, bundle.filename);
  assert.ok(wa.whatsappUrl.startsWith('https://wa.me/8801744755095?text='));
  assert.ok(wa.message.includes('Seam'));
  assert.ok(wa.message.includes('15000'));
});
