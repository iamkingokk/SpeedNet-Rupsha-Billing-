import {
  Check,
  ExternalLink,
  FileDown,
  FileText,
  MessageCircle,
  Paperclip,
  Printer,
  Receipt,
  Share2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { PaymentReceipt } from '../types/portal';
import {
  BRAND_NAME,
  buildPaymentConfirmationMessage,
  formatDDMMYYYY,
  formatLongDate,
  HELPLINE_NUMBER,
  MERCHANT_NUMBER,
} from '../utils/billing';
import {
  buildInvoicePdfBlob,
  buildInvoiceWhatsAppPayload,
  canSharePdfViaWebShare,
  downloadPdfBlob,
  getInvoicePaymentGuideData,
  shareInvoicePdfToWhatsApp,
} from '../utils/invoicePdf';
import type { WhatsAppModalPayload } from './WhatsAppModal';

interface InvoiceModalProps {
  receipt: PaymentReceipt | null;
  onClose: () => void;
  onOpenWhatsApp: (payload: WhatsAppModalPayload) => void;
}

export function InvoiceModal({ receipt, onClose, onOpenWhatsApp }: InvoiceModalProps) {
  const [zoom, setZoom] = useState(100);
  const [downloaded, setDownloaded] = useState(false);
  const [sharingPdf, setSharingPdf] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<{
    mode: 'native-share' | 'download-and-whatsapp';
    filename: string;
    whatsappUrl: string;
  } | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);

  const pdfBundle = useMemo(() => {
    if (!receipt) return null;
    return buildInvoicePdfBlob(receipt);
  }, [receipt]);

  const waPayload = useMemo(() => {
    if (!receipt) return null;
    return buildInvoiceWhatsAppPayload(receipt);
  }, [receipt]);

  const canNativeFileShare = useMemo(
    () => (pdfBundle ? canSharePdfViaWebShare(pdfBundle) : false),
    [pdfBundle]
  );

  useEffect(() => {
    setZoom(100);
    setDownloaded(false);
    setShareFeedback(null);
  }, [receipt?.id, receipt?.invoiceNo]);

  useEffect(() => {
    if (!pdfBundle) {
      setPdfUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(pdfBundle.blob);
    setPdfUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [pdfBundle]);

  if (!receipt || !pdfBundle || !waPayload) return null;

  const sizeKb = Math.max(1, Math.round(pdfBundle.sizeBytes / 1024));
  const formattedAmount = `BDT ${Math.round(receipt.amount).toLocaleString('en-US')}/-`;
  const paymentGuide = getInvoicePaymentGuideData(receipt);

  function handleDownloadPdf() {
    if (!pdfBundle) return;
    downloadPdfBlob(pdfBundle.blob, pdfBundle.filename);
    setDownloaded(true);
    window.setTimeout(() => setDownloaded(false), 2600);
  }

  async function handleSharePdfOnWhatsApp() {
    if (!receipt || !pdfBundle) return;
    setSharingPdf(true);
    try {
      const result = await shareInvoicePdfToWhatsApp(receipt, pdfBundle);
      if (result.mode === 'native-share') {
        setShareFeedback({
          mode: 'native-share',
          filename: result.filename,
          whatsappUrl: result.whatsappUrl,
        });
      } else if (result.mode === 'download-and-whatsapp') {
        setShareFeedback({
          mode: 'download-and-whatsapp',
          filename: result.filename,
          whatsappUrl: result.whatsappUrl,
        });
      }
    } finally {
      setSharingPdf(false);
    }
  }

  function handleDesktopPdfAndWhatsApp() {
    if (!pdfBundle || !waPayload) return;
    downloadPdfBlob(pdfBundle.blob, pdfBundle.filename);
    setDownloaded(true);
    window.setTimeout(() => setDownloaded(false), 2600);
    setShareFeedback({
      mode: 'download-and-whatsapp',
      filename: pdfBundle.filename,
      whatsappUrl: waPayload.whatsappUrl,
    });
  }

  function handleSendTextConfirmation() {
    if (!receipt) return;
    const msg = buildPaymentConfirmationMessage({
      name: receipt.customerName,
      custId: receipt.custId,
      amount: receipt.amount,
      newExpDate: receipt.newExpDate,
    });
    onOpenWhatsApp({
      title: `Payment Confirmation — ${receipt.customerName}`,
      subtitle: `ID: ${receipt.custId} · Mobile: ${receipt.customerMobile}`,
      recipientMobile: receipt.customerMobile,
      message: msg,
      invoiceReceipt: receipt,
    });
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="invoice-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-md p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[94vh] flex flex-col rounded-3xl overflow-hidden shadow-2xl border border-white/80 dark:border-slate-700/70 bg-white/95 dark:bg-slate-900/95 backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-700/70 no-print shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm">
              <Receipt className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2
                id="invoice-modal-title"
                className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate"
              >
                Invoice PDF Preview (পিডিএফ প্রিভিউ)
              </h2>
              <p className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {receipt.invoiceNo} · {receipt.customerName} ({receipt.custId})
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close invoice modal"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* PDF Viewer Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-2.5 bg-slate-100/90 dark:bg-slate-800/80 border-b border-slate-200/80 dark:border-slate-700/70 no-print shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span className="font-mono-num text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
              {pdfBundle.filename}
            </span>
            <span className="font-mono-num text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
              ({sizeKb} KB · Page 1/1)
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="hidden sm:inline-flex items-center rounded-lg border border-slate-300/80 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(75, z - 10))}
                aria-label="Zoom out PDF preview"
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="font-mono-num px-2 text-[11px] font-bold text-slate-700 dark:text-slate-200">
                {zoom}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(125, z + 10))}
                aria-label="Zoom in PDF preview"
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>

            {pdfUrl && (
              <a
                href={pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 px-2.5 py-1.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap"
              >
                Open Raw PDF
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>

        {/* Scrollable A4 PDF Document Stage */}
        <div className="flex-1 overflow-y-auto bg-slate-200/85 dark:bg-slate-950/90 p-3 sm:p-5 space-y-4">
          <div className="flex justify-center">
            <div
              data-testid="invoice-pdf-sheet"
              style={{ width: `${zoom}%`, maxWidth: '680px', minWidth: '280px' }}
              className="bg-white text-slate-900 rounded-xl shadow-xl ring-1 ring-slate-900/10 overflow-hidden transition-[width] duration-150"
            >
              {/* Emerald Header Banner matching jsPDF layout */}
              <div className="bg-[#057A55] px-5 sm:px-7 py-5 text-white flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xl sm:text-2xl font-extrabold tracking-tight leading-none">
                    {BRAND_NAME}
                  </p>
                  <p className="text-[11px] sm:text-xs text-emerald-100 mt-1.5">
                    High-Speed Broadband Internet · Official Payment Receipt
                  </p>
                  <p className="font-mono-num text-[10px] sm:text-[11px] text-emerald-100/95 mt-1">
                    Helpline: {HELPLINE_NUMBER} &nbsp;|&nbsp; bKash / Nagad Merchant: {MERCHANT_NUMBER}
                  </p>
                </div>

                <div className="bg-white rounded-lg px-3.5 py-2 text-center shrink-0 shadow-xs">
                  <p className="text-sm font-black tracking-wider text-[#057A55] leading-none">
                    PAID
                  </p>
                  <p className="text-[9px] font-bold tracking-widest text-slate-500 mt-1">
                    VERIFIED
                  </p>
                </div>
              </div>
              <div className="h-1 bg-[#0D9488]" />

              {/* PDF Body */}
              <div className="p-5 sm:p-7 space-y-5">
                {/* Metadata Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg bg-slate-50 border border-slate-200 px-4 py-3">
                  <div>
                    <p className="text-[9px] font-bold tracking-wider text-slate-500">INVOICE NO</p>
                    <p className="font-mono-num text-xs font-extrabold text-[#057A55] mt-0.5 truncate">
                      {receipt.invoiceNo}
                    </p>
                  </div>
                  <div>
                    <p className="text-[9px] font-bold tracking-wider text-slate-500">PAYMENT DATE</p>
                    <p className="font-mono-num text-xs font-bold text-slate-900 mt-0.5">
                      {formatDDMMYYYY(receipt.paymentDate)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[9px] font-bold tracking-wider text-slate-500">PAYMENT METHOD</p>
                    <p className="text-xs font-bold text-slate-900 mt-0.5">{receipt.method}</p>
                  </div>
                  <div>
                    <p className="text-[9px] font-bold tracking-wider text-slate-500">VALIDITY EXTENDED</p>
                    <p className="font-mono-num text-xs font-bold text-slate-900 mt-0.5">
                      +{receipt.extendDays} Days
                    </p>
                  </div>
                </div>

                {/* Bill To */}
                <div>
                  <p className="text-[10px] font-extrabold tracking-wider text-slate-900 mb-1.5">
                    BILL TO (CUSTOMER DETAILS)
                  </p>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg border border-slate-300/90 px-4 py-3">
                    <div>
                      <p className="text-[10px] text-slate-500">Customer Name</p>
                      <p className="text-sm font-extrabold text-slate-900 leading-snug">
                        {receipt.customerName}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500">Internet ID (Cust ID)</p>
                      <p className="font-mono-num text-sm font-extrabold text-[#057A55] leading-snug">
                        {receipt.custId}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500">Mobile Number</p>
                      <p className="font-mono-num text-xs font-bold text-slate-800">
                        {receipt.customerMobile}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500">Subscribed Package</p>
                      <p className="text-xs font-bold text-slate-800">{receipt.packageName}</p>
                    </div>
                  </div>
                </div>

                {/* Itemized Payment Summary */}
                <div>
                  <p className="text-[10px] font-extrabold tracking-wider text-slate-900 mb-1.5">
                    PAYMENT SUMMARY
                  </p>
                  <div className="rounded-lg overflow-hidden border border-slate-200">
                    <div className="grid grid-cols-12 bg-slate-900 text-white px-3.5 py-2 text-[9px] font-bold tracking-wider">
                      <span className="col-span-6">DESCRIPTION</span>
                      <span className="col-span-3">CYCLE / VALIDITY</span>
                      <span className="col-span-3 text-right">AMOUNT (BDT)</span>
                    </div>
                    <div className="grid grid-cols-12 items-center px-3.5 py-3 bg-white text-xs">
                      <div className="col-span-6 pr-2">
                        <p className="font-bold text-slate-900 leading-snug">
                          Monthly Broadband Bill — {receipt.packageName}
                        </p>
                        <p className="text-[10px] text-slate-500 mt-0.5">
                          Internet ID: {receipt.custId} · Paid via {receipt.method}
                        </p>
                      </div>
                      <div className="col-span-3 font-mono-num text-[11px] font-medium text-slate-700">
                        +{receipt.extendDays} Days
                      </div>
                      <div className="col-span-3 text-right font-mono-num text-xs sm:text-sm font-extrabold text-[#057A55]">
                        {formattedAmount}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Next Expiry & Total Paid Box */}
                <div className="rounded-lg bg-emerald-50 border border-emerald-500/70 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[9px] font-extrabold tracking-wider text-emerald-800">
                      NEXT EXPIRY DATE (ACTIVE UNTIL)
                    </p>
                    <p className="text-base sm:text-lg font-extrabold text-slate-900 mt-0.5">
                      {formatLongDate(receipt.newExpDate)}
                    </p>
                    <p className="text-[10px] text-slate-600">
                      Previous Expiry: {formatLongDate(receipt.previousExpDate)}
                    </p>
                  </div>
                  <div className="text-left sm:text-right">
                    <p className="text-[9px] font-extrabold tracking-wider text-emerald-800">
                      TOTAL PAID AMOUNT
                    </p>
                    <p className="font-mono-num text-xl sm:text-2xl font-black text-[#057A55] mt-0.5">
                      {formattedAmount}
                    </p>
                  </div>
                </div>

                {/* Bengali Online Payment Instructions (Serial 1-5) */}
                <div className="rounded-lg bg-slate-50 border border-slate-200 border-l-4 border-l-[#057A55] px-4 py-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-slate-200/80">
                    <p className="text-xs sm:text-[13px] font-bold text-slate-900">
                      {paymentGuide.title}
                    </p>
                    <span className="text-[11px] font-bold text-[#057A55]">
                      {paymentGuide.helpline}
                    </span>
                  </div>
                  <ol className="space-y-1 text-[11px] sm:text-xs text-slate-700 leading-relaxed">
                    {paymentGuide.steps.map((step) => (
                      <li key={step.serial} className="flex items-start gap-2">
                        <span className="font-bold text-[#057A55] shrink-0 w-4">
                          {step.serial}
                        </span>
                        <span className="font-medium">{step.text}</span>
                      </li>
                    ))}
                  </ol>
                </div>

                {/* Signature & Footer */}
                <div className="pt-5 space-y-3">
                  <div className="flex items-end justify-between gap-6 text-[10px] font-bold text-slate-700">
                    <div className="w-44 border-t border-slate-300 pt-1.5">
                      Received By: {receipt.receivedBy}
                    </div>
                    <div className="w-40 border-t border-slate-300 pt-1.5 text-right">
                      Authorized Signature
                    </div>
                  </div>
                  <p className="text-center text-[10px] text-slate-400">
                    Thank you for staying connected with {BRAND_NAME}. This is a computer-generated receipt.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Pinned WhatsApp PDF Share Guidance Banner (always visible above footer) */}
        {shareFeedback && (
          <div
            role="status"
            className="px-4 sm:px-5 py-3 border-t border-emerald-500/35 bg-emerald-50 dark:bg-emerald-950/75 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 no-print shrink-0"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Paperclip className="h-4 w-4 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5" />
              <div className="text-xs text-emerald-950 dark:text-emerald-100 leading-snug">
                {shareFeedback.mode === 'native-share' ? (
                  <p className="font-semibold">
                    PDF ইনভয়েস (<span className="font-mono-num">{shareFeedback.filename}</span>) শেয়ার শিট থেকে সফলভাবে WhatsApp-এ পাঠানো হয়েছে।
                  </p>
                ) : (
                  <p className="font-medium">
                    <strong className="font-bold">PDF ডাউনলোড হয়েছে:</strong>{' '}
                    <span className="font-mono-num font-semibold">{shareFeedback.filename}</span> — খোলা WhatsApp চ্যাটে{' '}
                    <strong>📎 (Attach Document)</strong> থেকে ফাইলটি পাঠিয়ে দিন।
                  </p>
                )}
              </div>
            </div>

            {shareFeedback.mode === 'download-and-whatsapp' && (
              <a
                href={shareFeedback.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-extrabold text-white shadow-sm shrink-0 whitespace-nowrap"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                Open WhatsApp ({receipt.customerMobile})
                <ExternalLink className="h-3 w-3 opacity-90" />
              </a>
            )}
          </div>
        )}

        {/* Sticky Action Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-t border-slate-200/80 dark:border-slate-700/70 bg-white/90 dark:bg-slate-900/90 no-print shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={handleSendTextConfirmation}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 transition-colors whitespace-nowrap"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              WhatsApp Preview
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-600 to-indigo-600 hover:from-sky-700 hover:to-indigo-700 px-3.5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-md shadow-sky-600/20 transition-all active:scale-95 whitespace-nowrap"
            >
              {downloaded ? (
                <>
                  <Check className="h-4 w-4" />
                  PDF Downloaded
                </>
              ) : (
                <>
                  <FileDown className="h-4 w-4" />
                  Download PDF
                </>
              )}
            </button>

            {canNativeFileShare ? (
              <button
                type="button"
                onClick={handleSharePdfOnWhatsApp}
                disabled={sharingPdf}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 disabled:opacity-60 px-4 py-2.5 text-xs sm:text-sm font-extrabold text-white shadow-md shadow-emerald-600/25 transition-all active:scale-95 whitespace-nowrap"
              >
                <Share2 className="h-4 w-4" />
                {sharingPdf ? 'Preparing PDF...' : 'Send PDF on WhatsApp'}
              </button>
            ) : (
              <a
                href={waPayload.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleDesktopPdfAndWhatsApp}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 px-4 py-2.5 text-xs sm:text-sm font-extrabold text-white shadow-md shadow-emerald-600/25 transition-all active:scale-95 whitespace-nowrap"
              >
                <Share2 className="h-4 w-4" />
                Send PDF on WhatsApp
                <ExternalLink className="h-3.5 w-3.5 opacity-90" />
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
