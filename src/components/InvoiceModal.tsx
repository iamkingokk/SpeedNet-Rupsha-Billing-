import {
  Check,
  ExternalLink,
  FileDown,
  FileText,
  Image as ImageIcon,
  MessageCircle,
  Paperclip,
  Printer,
  Receipt,
  Share2,
  Wifi,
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
  buildInvoiceImageBlob,
  buildInvoicePdfBlob,
  buildInvoiceWhatsAppPayload,
  canShareInvoiceFileViaWebShare,
  canSharePdfViaWebShare,
  DEFAULT_INVOICE_VIEW_FORMAT,
  downloadFileBlob,
  getInvoicePaymentGuideData,
  getInvoiceSpecialNotesData,
  type InvoiceExportFormat,
  type InvoiceFileBundle,
  shareInvoiceFileToWhatsApp,
  shareInvoicePdfToWhatsApp,
} from '../utils/invoicePdf';
import type { WhatsAppModalPayload } from './WhatsAppModal';

interface InvoiceModalProps {
  receipt: PaymentReceipt | null;
  onClose: () => void;
  onOpenWhatsApp: (payload: WhatsAppModalPayload) => void;
}

export function InvoiceModal({ receipt, onClose, onOpenWhatsApp }: InvoiceModalProps) {
  const [viewMode, setViewMode] = useState<InvoiceExportFormat>(DEFAULT_INVOICE_VIEW_FORMAT);
  const [zoom, setZoom] = useState(100);
  const [downloadedFormat, setDownloadedFormat] = useState<InvoiceExportFormat | null>(null);
  const [sharingFile, setSharingFile] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<{
    mode: 'native-share' | 'download-and-whatsapp';
    filename: string;
    whatsappUrl: string;
    format: InvoiceExportFormat;
  } | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pngBundle, setPngBundle] = useState<InvoiceFileBundle | null>(null);
  const [jpgBundle, setJpgBundle] = useState<InvoiceFileBundle | null>(null);
  const [pngUrl, setPngUrl] = useState<string | null>(null);
  const [jpgUrl, setJpgUrl] = useState<string | null>(null);

  const pdfBundle = useMemo(() => {
    if (!receipt) return null;
    return buildInvoicePdfBlob(receipt);
  }, [receipt]);

  const waPayload = useMemo(() => {
    if (!receipt) return null;
    return buildInvoiceWhatsAppPayload(receipt);
  }, [receipt]);

  useEffect(() => {
    setZoom(100);
    setViewMode(DEFAULT_INVOICE_VIEW_FORMAT);
    setDownloadedFormat(null);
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

  // Pre-render high-DPI PNG & JPG photo versions so Share as Photo works instantly
  useEffect(() => {
    if (!receipt) {
      setPngBundle(null);
      setJpgBundle(null);
      return;
    }
    let cancelled = false;
    setPngBundle(null);
    setJpgBundle(null);

    Promise.all([
      buildInvoiceImageBlob(receipt, 'png'),
      buildInvoiceImageBlob(receipt, 'jpg'),
    ]).then(([pngRes, jpgRes]) => {
      if (cancelled) return;
      setPngBundle(pngRes);
      setJpgBundle(jpgRes);
    });

    return () => {
      cancelled = true;
    };
  }, [receipt]);

  useEffect(() => {
    if (!pngBundle) {
      setPngUrl(null);
      return;
    }
    const url = URL.createObjectURL(pngBundle.blob);
    setPngUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [pngBundle]);

  useEffect(() => {
    if (!jpgBundle) {
      setJpgUrl(null);
      return;
    }
    const url = URL.createObjectURL(jpgBundle.blob);
    setJpgUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [jpgBundle]);

  const activeBundle: InvoiceFileBundle | null = useMemo(() => {
    if (viewMode === 'png') return pngBundle;
    if (viewMode === 'jpg') return jpgBundle;
    if (!pdfBundle) return null;
    return {
      ...pdfBundle,
      mimeType: 'application/pdf',
      format: 'pdf',
    };
  }, [viewMode, pdfBundle, pngBundle, jpgBundle]);

  const canNativeFileShare = useMemo(() => {
    if (viewMode === 'pdf') {
      return pdfBundle ? canSharePdfViaWebShare(pdfBundle) : false;
    }
    return activeBundle ? canShareInvoiceFileViaWebShare(activeBundle) : false;
  }, [viewMode, pdfBundle, activeBundle]);

  if (!receipt || !pdfBundle || !waPayload) return null;

  const isPhotoMode = viewMode === 'png' || viewMode === 'jpg';
  const activeFilename =
    activeBundle?.filename ||
    (viewMode === 'pdf'
      ? pdfBundle.filename
      : `SpeedNet-Invoice-${receipt.invoiceNo}.${viewMode}`);
  const activeSizeKb = activeBundle ? Math.max(1, Math.round(activeBundle.sizeBytes / 1024)) : null;
  const formatUpper = viewMode.toUpperCase();
  const formattedAmount = `BDT ${Math.round(receipt.amount).toLocaleString('en-US')}/-`;
  const paymentGuide = getInvoicePaymentGuideData(receipt);
  const specialNotes = getInvoiceSpecialNotesData();

  async function ensureActiveBundle(): Promise<InvoiceFileBundle | null> {
    if (activeBundle) return activeBundle;
    if (!receipt) return null;
    if (viewMode === 'png' || viewMode === 'jpg') {
      return buildInvoiceImageBlob(receipt, viewMode);
    }
    return {
      ...pdfBundle!,
      mimeType: 'application/pdf',
      format: 'pdf',
    };
  }

  async function handleDownloadActive() {
    const bundle = await ensureActiveBundle();
    if (!bundle) return;
    downloadFileBlob(bundle.blob, bundle.filename);
    setDownloadedFormat(bundle.format);
    window.setTimeout(() => setDownloadedFormat(null), 2600);
  }

  async function handleShareActiveOnWhatsApp() {
    if (!receipt) return;
    const bundle = await ensureActiveBundle();
    if (!bundle) return;
    setSharingFile(true);
    try {
      const result =
        bundle.format === 'pdf'
          ? await shareInvoicePdfToWhatsApp(receipt, pdfBundle)
          : await shareInvoiceFileToWhatsApp(receipt, bundle);
      if (result.mode === 'native-share' || result.mode === 'download-and-whatsapp') {
        setShareFeedback({
          mode: result.mode,
          filename: result.filename,
          whatsappUrl: result.whatsappUrl,
          format: result.format,
        });
      }
    } finally {
      setSharingFile(false);
    }
  }

  async function handleDesktopDownloadAndWhatsApp() {
    const bundle = await ensureActiveBundle();
    if (!bundle || !waPayload) return;
    downloadFileBlob(bundle.blob, bundle.filename);
    setDownloadedFormat(bundle.format);
    window.setTimeout(() => setDownloadedFormat(null), 2600);
    setShareFeedback({
      mode: 'download-and-whatsapp',
      filename: bundle.filename,
      whatsappUrl: waPayload.whatsappUrl,
      format: bundle.format,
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

  const activeImageUrl = viewMode === 'png' ? pngUrl : viewMode === 'jpg' ? jpgUrl : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="invoice-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-md p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[94vh] flex flex-col rounded-3xl overflow-hidden shadow-2xl border border-white/80 dark:border-slate-700/70 bg-white/95 dark:bg-slate-900/95 backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-700/70 no-print shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-700 to-teal-600 text-white shadow-sm">
              <Receipt className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2
                id="invoice-modal-title"
                className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate"
              >
                Paid Invoice Preview
              </h2>
              <p className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400 truncate">
                A5 Landscape Receipt · {receipt.invoiceNo} · {receipt.customerName} ({receipt.custId}) · {receipt.method}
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

        {/* Viewer Format & Zoom Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-2.5 bg-slate-100/90 dark:bg-slate-800/80 border-b border-slate-200/80 dark:border-slate-700/70 no-print shrink-0">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            {/* Photo (PNG) | Photo (JPG) | A5 PDF Format Switcher */}
            <div
              role="tablist"
              aria-label="Invoice View Format"
              className="inline-flex items-center rounded-lg border border-slate-300/80 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 gap-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'png'}
                onClick={() => setViewMode('png')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'png'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <ImageIcon className="h-3 w-3" />
                Photo (PNG)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'jpg'}
                onClick={() => setViewMode('jpg')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'jpg'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <ImageIcon className="h-3 w-3" />
                Photo (JPG)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'pdf'}
                onClick={() => setViewMode('pdf')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'pdf'
                    ? 'bg-slate-900 dark:bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <FileText className="h-3 w-3" />
                A5 PDF
              </button>
            </div>

            <div className="hidden md:flex items-center gap-1.5 min-w-0">
              <span className="font-mono-num text-[11px] font-bold text-slate-700 dark:text-slate-200 truncate">
                {activeFilename}
              </span>
              {activeSizeKb !== null && (
                <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                  ({activeSizeKb} KB)
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="hidden sm:inline-flex items-center rounded-lg border border-slate-300/80 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(75, z - 10))}
                aria-label="Zoom out invoice preview"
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
                aria-label="Zoom in invoice preview"
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>

            {viewMode === 'pdf' && pdfUrl && (
              <a
                href={pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-600/30 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 py-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap"
              >
                Open Raw PDF
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>

        {/* Scrollable A5 Landscape Stage */}
        <div className="flex-1 overflow-y-auto bg-slate-200/85 dark:bg-slate-950/90 p-3 sm:p-5 space-y-4">
          <div className="flex justify-center">
            {isPhotoMode ? (
              <div
                data-testid="invoice-image-sheet"
                style={{ width: `${zoom}%`, maxWidth: '820px', minWidth: '280px' }}
                className="bg-white rounded-xl shadow-xl ring-1 ring-slate-900/10 overflow-hidden transition-[width] duration-150"
              >
                {activeImageUrl ? (
                  <img
                    src={activeImageUrl}
                    alt={`${receipt.invoiceNo} A5 Landscape ${formatUpper} Invoice Photo`}
                    referrerPolicy="no-referrer"
                    className="w-full h-auto block select-none"
                  />
                ) : (
                  <div className="py-20 text-center text-xs font-semibold text-slate-500">
                    Rendering A5 Landscape {formatUpper} invoice photo...
                  </div>
                )}
              </div>
            ) : (
              <div
                data-testid="invoice-pdf-sheet"
                style={{ width: `${zoom}%`, maxWidth: '820px', minWidth: '280px' }}
                className="bg-white text-slate-900 rounded-xl shadow-xl ring-1 ring-slate-900/10 overflow-hidden transition-[width] duration-150"
              >
                {/* Modern Emerald Architectural Header */}
                <div className="relative overflow-hidden bg-gradient-to-r from-[#064E3B] via-[#059669] to-[#0D9488] px-5 sm:px-6 py-3.5 text-white flex items-center justify-between gap-3">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-10 -top-12 h-36 w-36 rounded-full bg-white/[0.07]"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute right-24 -bottom-10 h-24 w-24 rounded-full bg-white/[0.05]"
                  />

                  <div className="relative min-w-0">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/15">
                        <Wifi className="h-4 w-4 text-white" />
                      </div>
                      <p className="text-lg sm:text-xl font-extrabold tracking-tight leading-none">
                        {BRAND_NAME}
                      </p>
                    </div>
                    <p className="text-[11px] text-emerald-100 mt-1.5">
                      High-Speed Broadband Internet · Official Payment Receipt
                    </p>
                    <p className="font-mono-num text-[10px] text-emerald-100/95 mt-0.5">
                      Helpline: {HELPLINE_NUMBER} &nbsp;|&nbsp; bKash / Nagad Merchant: {MERCHANT_NUMBER}
                    </p>
                  </div>

                  <div className="relative bg-white rounded-lg px-3.5 py-1.5 text-center shrink-0 border border-emerald-300 shadow-xs">
                    <p className="text-xs sm:text-sm font-black tracking-wider text-[#047857] leading-none">
                      ✓ PAID
                    </p>
                    <p className="text-[8px] font-bold tracking-widest text-emerald-600 mt-1">
                      VERIFIED
                    </p>
                  </div>
                </div>
                <div className="h-1 bg-[#10B981]" />

                {/* A5 Landscape Body */}
                <div className="p-4 sm:p-5 space-y-3">
                  {/* Full-width Metadata Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5">
                    <div>
                      <p className="text-[8.5px] font-bold tracking-wider text-slate-500">INVOICE NO</p>
                      <p className="font-mono-num text-[11px] font-extrabold text-[#047857] mt-0.5 truncate">
                        {receipt.invoiceNo}
                      </p>
                    </div>
                    <div className="sm:border-l sm:border-slate-200 sm:pl-2.5">
                      <p className="text-[8.5px] font-bold tracking-wider text-slate-500">PAYMENT DATE</p>
                      <p className="font-mono-num text-[11px] font-bold text-slate-900 mt-0.5">
                        {formatDDMMYYYY(receipt.paymentDate)}
                      </p>
                    </div>
                    <div className="sm:border-l sm:border-slate-200 sm:pl-2.5">
                      <p className="text-[8.5px] font-bold tracking-wider text-slate-500">PAYMENT METHOD</p>
                      <p className="text-[11px] font-bold text-[#1D4ED8] mt-0.5">{receipt.method}</p>
                    </div>
                    <div className="sm:border-l sm:border-slate-200 sm:pl-2.5">
                      <p className="text-[8.5px] font-bold tracking-wider text-slate-500">VALIDITY EXTENDED</p>
                      <p className="font-mono-num text-[11px] font-bold text-slate-900 mt-0.5">
                        +{receipt.extendDays} Days
                      </p>
                    </div>
                  </div>

                  {/* Two-Column A5 Landscape Details + Compact Payment Instructions & Special Notice */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-stretch">
                    <div className="md:col-span-7 flex flex-col justify-between space-y-2.5">
                      <div>
                        <p className="text-[9px] font-extrabold tracking-wider text-slate-900 mb-1">
                          BILL TO (CUSTOMER DETAILS)
                        </p>
                        <div className="grid grid-cols-2 gap-x-3.5 gap-y-2 rounded-lg border border-slate-200 px-3.5 py-2.5">
                          <div>
                            <p className="text-[9px] text-slate-500">Customer Name</p>
                            <p className="text-xs sm:text-sm font-extrabold text-slate-900 leading-snug">
                              {receipt.customerName}
                            </p>
                          </div>
                          <div>
                            <p className="text-[9px] text-slate-500">Internet ID (Cust ID)</p>
                            <p className="font-mono-num text-xs sm:text-sm font-extrabold text-[#047857] leading-snug">
                              {receipt.custId}
                            </p>
                          </div>
                          <div>
                            <p className="text-[9px] text-slate-500">Mobile Number</p>
                            <p className="font-mono-num text-[11px] font-bold text-slate-800">
                              {receipt.customerMobile}
                            </p>
                          </div>
                          <div>
                            <p className="text-[9px] text-slate-500">Subscribed Package</p>
                            <p className="text-[11px] font-bold text-slate-800">{receipt.packageName}</p>
                          </div>
                        </div>
                      </div>

                      <div>
                        <p className="text-[9px] font-extrabold tracking-wider text-slate-900 mb-1">
                          PAYMENT SUMMARY
                        </p>
                        <div className="rounded-lg overflow-hidden border border-slate-200">
                          <div className="grid grid-cols-12 bg-slate-900 text-white px-3 py-1.5 text-[8px] font-bold tracking-wider">
                            <span className="col-span-6">DESCRIPTION</span>
                            <span className="col-span-3">VALIDITY</span>
                            <span className="col-span-3 text-right">AMOUNT</span>
                          </div>
                          <div className="grid grid-cols-12 items-center px-3 py-2 bg-white text-[11px]">
                            <div className="col-span-6 pr-2">
                              <p className="font-bold text-slate-900 leading-snug">
                                Monthly Bill — {receipt.packageName}
                              </p>
                              <p className="text-[9px] text-slate-500 mt-0.5">
                                ID: {receipt.custId} · Paid via {receipt.method}
                              </p>
                            </div>
                            <div className="col-span-3 font-mono-num text-[10.5px] font-medium text-slate-700">
                              +{receipt.extendDays} Days
                            </div>
                            <div className="col-span-3 text-right font-mono-num text-xs font-extrabold text-[#047857]">
                              {formattedAmount}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg bg-emerald-50 border border-emerald-300 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-[8px] font-extrabold tracking-wider text-[#047857]">
                            NEXT EXPIRY DATE (ACTIVE UNTIL)
                          </p>
                          <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                            {formatLongDate(receipt.newExpDate)}
                          </p>
                          <p className="text-[9px] text-slate-600">
                            Previous Expiry: {formatLongDate(receipt.previousExpDate)}
                          </p>
                        </div>
                        <div className="text-left sm:text-right">
                          <p className="text-[8px] font-extrabold tracking-wider text-[#047857]">
                            TOTAL PAID AMOUNT
                          </p>
                          <p className="font-mono-num text-lg font-black text-[#047857] mt-0.5">
                            {formattedAmount}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="md:col-span-5 flex flex-col justify-between gap-2.5">
                      <div>
                        <p className="text-[9px] font-extrabold tracking-wider text-slate-900 mb-1">
                          PAYMENT INSTRUCTIONS
                        </p>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 font-['Hind_Siliguri',sans-serif]">
                          <p className="text-[11.5px] font-bold text-slate-900 pb-1 border-b border-slate-200/80 leading-snug">
                            {paymentGuide.title}
                          </p>
                          <ol className="mt-1.5 space-y-0.5 text-[10.5px] text-slate-700 leading-snug">
                            {paymentGuide.steps.map((step) => (
                              <li key={step.serial} className="flex items-baseline gap-1.5">
                                <span className="font-bold text-[#059669] shrink-0 w-3.5">
                                  {step.serial}
                                </span>
                                <span className="font-medium">{step.text}</span>
                              </li>
                            ))}
                          </ol>
                          <p className="text-[10.5px] font-bold text-[#047857] pt-1.5 mt-1.5 border-t border-slate-200/80 leading-snug">
                            {paymentGuide.helpline}
                          </p>
                        </div>
                      </div>

                      {/* Organized Special Notice ("বিশেষ দ্রষ্টব্য:") */}
                      <div className="flex-1 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] px-3 py-2 font-['Hind_Siliguri',sans-serif]">
                        <p className="text-[11px] font-bold text-[#065F46] pb-1 border-b border-emerald-200/70 leading-snug">
                          {specialNotes.title}
                        </p>
                        <ul className="mt-1.5 space-y-1 text-[10.5px] text-slate-800 leading-snug">
                          {specialNotes.notes.map((note, idx) => (
                            <li key={idx} className="flex items-baseline gap-1.5">
                              <span className="font-bold text-[#059669] shrink-0">{note.serial}</span>
                              <span className="font-medium">{note.text}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>

                  {/* Bottom-Left Official Approval Seal ("APPROVED" / "SpeedNet Rupsha") — Right side blank */}
                  <div className="pt-1.5 flex items-center justify-start">
                    <div className="inline-flex flex-col rounded-lg border-2 border-[#047857] bg-[#F0FDF4] p-0.5 shadow-2xs">
                      <div className="rounded-md border border-[#10B981] px-5 py-1.5 text-center">
                        <p className="text-[11px] font-black tracking-[0.14em] text-[#047857] leading-none">
                          APPROVED
                        </p>
                        <div className="my-1 border-t border-[#A7F3D0]" />
                        <p className="text-[10px] font-extrabold text-[#064E3B] leading-none">
                          {BRAND_NAME}
                        </p>
                      </div>
                    </div>
                  </div>

                  <p className="text-center text-[9.5px] text-slate-400 pt-0.5">
                    Thank you for staying connected with {BRAND_NAME}. This is a computer-generated receipt.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Pinned WhatsApp Share Guidance Banner */}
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
                    ইনভয়েস ({shareFeedback.format === 'pdf' ? 'PDF' : 'Photo'} ·{' '}
                    <span className="font-mono-num">{shareFeedback.filename}</span>) সফলভাবে WhatsApp-এ শেয়ার করা হয়েছে।
                  </p>
                ) : (
                  <p className="font-medium">
                    <strong className="font-bold">
                      {shareFeedback.format === 'pdf' ? 'PDF ডাউনলোড হয়েছে:' : 'ছবি (Photo) ডাউনলোড হয়েছে:'}
                    </strong>{' '}
                    <span className="font-mono-num font-semibold">{shareFeedback.filename}</span> — খোলা WhatsApp চ্যাটে{' '}
                    <strong>{shareFeedback.format === 'pdf' ? '📎 Document' : '🖼️ Photo / Gallery'}</strong> থেকে পাঠিয়ে দিন।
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
              Print A5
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
              onClick={handleDownloadActive}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 px-3.5 py-2.5 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 transition-all active:scale-95 whitespace-nowrap"
            >
              {downloadedFormat === viewMode ? (
                <>
                  <Check className="h-4 w-4 text-emerald-600" />
                  {isPhotoMode ? `Photo (${formatUpper}) Saved` : 'PDF Downloaded'}
                </>
              ) : (
                <>
                  <FileDown className="h-4 w-4" />
                  {isPhotoMode ? `Download Photo (${formatUpper})` : 'Download PDF'}
                </>
              )}
            </button>

            {canNativeFileShare ? (
              <button
                type="button"
                onClick={handleShareActiveOnWhatsApp}
                disabled={sharingFile}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 disabled:opacity-60 px-4 py-2.5 text-xs sm:text-sm font-extrabold text-white shadow-md shadow-emerald-600/25 transition-all active:scale-95 whitespace-nowrap"
              >
                <Share2 className="h-4 w-4" />
                {sharingFile
                  ? 'Preparing...'
                  : isPhotoMode
                    ? 'Share as Photo'
                    : 'Send PDF on WhatsApp'}
              </button>
            ) : (
              <a
                href={waPayload.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleDesktopDownloadAndWhatsApp}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 px-4 py-2.5 text-xs sm:text-sm font-extrabold text-white shadow-md shadow-emerald-600/25 transition-all active:scale-95 whitespace-nowrap"
              >
                <Share2 className="h-4 w-4" />
                {isPhotoMode ? 'Share as Photo' : 'Send PDF on WhatsApp'}
                <ExternalLink className="h-3.5 w-3.5 opacity-90" />
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
