import {
  Check,
  Copy,
  ExternalLink,
  FileDown,
  FileText,
  Image as ImageIcon,
  MessageCircle,
  Paperclip,
  Share2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { PaymentReceipt } from '../types/portal';
import { buildWhatsAppUrl } from '../utils/billing';
import {
  buildInvoiceImageBlob,
  buildInvoicePdfBlob,
  canShareInvoiceFileViaWebShare,
  canSharePdfViaWebShare,
  DEFAULT_INVOICE_VIEW_FORMAT,
  downloadFileBlob,
  type InvoiceExportFormat,
  type InvoiceFileBundle,
  shareInvoiceFileToWhatsApp,
  shareInvoicePdfToWhatsApp,
} from '../utils/invoicePdf';

export interface WhatsAppModalPayload {
  title: string;
  subtitle?: string;
  recipientMobile: string;
  message: string;
  invoiceReceipt?: PaymentReceipt;
}

interface WhatsAppModalProps {
  payload: WhatsAppModalPayload | null;
  onClose: () => void;
}

export function WhatsAppModal({ payload, onClose }: WhatsAppModalProps) {
  const [copied, setCopied] = useState(false);
  const [shareFormat, setShareFormat] = useState<InvoiceExportFormat>(DEFAULT_INVOICE_VIEW_FORMAT);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [sharingFile, setSharingFile] = useState(false);
  const [pngBundle, setPngBundle] = useState<InvoiceFileBundle | null>(null);
  const [jpgBundle, setJpgBundle] = useState<InvoiceFileBundle | null>(null);

  const invoiceReceipt = payload?.invoiceReceipt;

  const pdfBundle = useMemo(() => {
    if (!invoiceReceipt) return null;
    return buildInvoicePdfBlob(invoiceReceipt);
  }, [invoiceReceipt]);

  useEffect(() => {
    setCopied(false);
    setShareFormat(DEFAULT_INVOICE_VIEW_FORMAT);
    setFileNotice(null);
    setSharingFile(false);
  }, [payload?.title, payload?.recipientMobile, invoiceReceipt?.invoiceNo]);

  useEffect(() => {
    if (!invoiceReceipt) {
      setPngBundle(null);
      setJpgBundle(null);
      return;
    }
    let cancelled = false;
    Promise.all([
      buildInvoiceImageBlob(invoiceReceipt, 'png'),
      buildInvoiceImageBlob(invoiceReceipt, 'jpg'),
    ]).then(([pngRes, jpgRes]) => {
      if (cancelled) return;
      setPngBundle(pngRes);
      setJpgBundle(jpgRes);
    });
    return () => {
      cancelled = true;
    };
  }, [invoiceReceipt]);

  const activeBundle: InvoiceFileBundle | null = useMemo(() => {
    if (shareFormat === 'png') return pngBundle;
    if (shareFormat === 'jpg') return jpgBundle;
    if (!pdfBundle) return null;
    return {
      ...pdfBundle,
      mimeType: 'application/pdf',
      format: 'pdf',
    };
  }, [shareFormat, pdfBundle, pngBundle, jpgBundle]);

  const canNativeFileShare = useMemo(() => {
    if (shareFormat === 'pdf') {
      return pdfBundle ? canSharePdfViaWebShare(pdfBundle) : false;
    }
    return activeBundle ? canShareInvoiceFileViaWebShare(activeBundle) : false;
  }, [shareFormat, pdfBundle, activeBundle]);

  if (!payload) return null;

  const waUrl = buildWhatsAppUrl(payload.recipientMobile, payload.message);
  const isPhotoFormat = shareFormat === 'png' || shareFormat === 'jpg';
  const formatUpper = shareFormat.toUpperCase();
  const activeFilename =
    activeBundle?.filename ||
    (invoiceReceipt
      ? `SpeedNet-Invoice-${invoiceReceipt.invoiceNo}.${shareFormat}`
      : pdfBundle?.filename || '');

  async function ensureActiveBundle(): Promise<InvoiceFileBundle | null> {
    if (activeBundle) return activeBundle;
    if (!invoiceReceipt) return null;
    if (shareFormat === 'png' || shareFormat === 'jpg') {
      return buildInvoiceImageBlob(invoiceReceipt, shareFormat);
    }
    if (!pdfBundle) return null;
    return {
      ...pdfBundle,
      mimeType: 'application/pdf',
      format: 'pdf',
    };
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(payload!.message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function handleDownloadInvoiceFile() {
    const bundle = await ensureActiveBundle();
    if (!bundle) return;
    downloadFileBlob(bundle.blob, bundle.filename);
    setFileNotice(
      bundle.format === 'pdf'
        ? `PDF ডাউনলোড হয়েছে (${bundle.filename}) — WhatsApp চ্যাটে 📎 (Attach) থেকে পাঠিয়ে দিন।`
        : `ছবি (Photo) ডাউনলোড হয়েছে (${bundle.filename}) — WhatsApp চ্যাটে 🖼️ Gallery থেকে পাঠিয়ে দিন।`
    );
  }

  async function handleNativeFileShare() {
    if (!invoiceReceipt) return;
    const bundle = await ensureActiveBundle();
    if (!bundle) return;
    setSharingFile(true);
    try {
      const result =
        bundle.format === 'pdf'
          ? await shareInvoicePdfToWhatsApp(invoiceReceipt, pdfBundle)
          : await shareInvoiceFileToWhatsApp(invoiceReceipt, bundle);
      if (result.mode === 'native-share') {
        setFileNotice(
          `${result.format === 'pdf' ? 'PDF' : 'Photo'} ইনভয়েস (${result.filename}) WhatsApp-এ শেয়ার করা হয়েছে।`
        );
      } else if (result.mode === 'download-and-whatsapp') {
        setFileNotice(
          `${result.format === 'pdf' ? 'PDF' : 'Photo'} ডাউনলোড হয়েছে (${result.filename}) — এখন WhatsApp চ্যাটে পাঠিয়ে দিন।`
        );
      }
    } finally {
      setSharingFile(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="whatsapp-modal-title"
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-sm p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="glass-panel w-full max-w-xl max-h-[90dvh] rounded-2xl overflow-hidden shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200/80 dark:border-slate-700/70 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
              <MessageCircle className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="whatsapp-modal-title"
                className="text-base font-bold text-slate-900 dark:text-white truncate"
              >
                {payload.title}
              </h2>
              {payload.subtitle && (
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {payload.subtitle}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close WhatsApp preview"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
          <div className="rounded-xl bg-slate-900/[0.04] dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-4 max-h-72 overflow-y-auto">
            <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800 dark:text-slate-100 select-all">
              {payload.message}
            </pre>
          </div>

          {pdfBundle && invoiceReceipt && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.07] px-3.5 py-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {shareFormat === 'pdf' ? (
                    <FileText className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <ImageIcon className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                  <span className="font-mono-num text-xs font-bold text-slate-900 dark:text-white truncate">
                    {activeFilename}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <div
                    role="group"
                    aria-label="Choose invoice share format"
                    className="inline-flex items-center rounded-lg border border-emerald-500/25 bg-white/85 dark:bg-slate-900 p-0.5 gap-0.5"
                  >
                    {(['png', 'jpg', 'pdf'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setShareFormat(fmt)}
                        className={`rounded-md px-2 py-1 text-[10px] font-bold uppercase transition-colors ${
                          shareFormat === fmt
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={handleDownloadInvoiceFile}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-white/85 dark:bg-slate-800/90 hover:bg-emerald-50 dark:hover:bg-slate-700 px-2.5 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 transition-colors whitespace-nowrap"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    {isPhotoFormat ? `Download Photo (${formatUpper})` : 'Download PDF'}
                  </button>
                </div>
              </div>
              {fileNotice && (
                <p
                  role="status"
                  className="flex items-start gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200"
                >
                  <Paperclip className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>{fileNotice}</span>
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  Copy Message
                </>
              )}
            </button>

            {pdfBundle && invoiceReceipt && canNativeFileShare ? (
              <>
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-4 py-2.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300 transition-colors whitespace-nowrap"
                >
                  <MessageCircle className="h-4 w-4" />
                  Text Only
                  <ExternalLink className="h-3.5 w-3.5 opacity-85" />
                </a>
                <button
                  type="button"
                  onClick={handleNativeFileShare}
                  disabled={sharingFile}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors whitespace-nowrap"
                >
                  <Share2 className="h-4 w-4" />
                  {sharingFile
                    ? 'Preparing...'
                    : isPhotoFormat
                      ? 'Share as Photo'
                      : 'Share PDF on WhatsApp'}
                </button>
              </>
            ) : pdfBundle && invoiceReceipt ? (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleDownloadInvoiceFile}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors whitespace-nowrap"
              >
                <Share2 className="h-4 w-4" />
                {isPhotoFormat ? 'Share as Photo' : 'Download PDF & Open WhatsApp'}
                <ExternalLink className="h-3.5 w-3.5 opacity-85" />
              </a>
            ) : (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors whitespace-nowrap"
              >
                <MessageCircle className="h-4 w-4" />
                Open in WhatsApp
                <ExternalLink className="h-3.5 w-3.5 opacity-85" />
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
