import {
  Check,
  Copy,
  ExternalLink,
  FileDown,
  FileText,
  MessageCircle,
  Paperclip,
  Share2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { PaymentReceipt } from '../types/portal';
import { buildWhatsAppUrl } from '../utils/billing';
import {
  buildInvoicePdfBlob,
  canSharePdfViaWebShare,
  downloadPdfBlob,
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
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);
  const [sharingPdf, setSharingPdf] = useState(false);

  const invoiceReceipt = payload?.invoiceReceipt;

  const pdfBundle = useMemo(() => {
    if (!invoiceReceipt) return null;
    return buildInvoicePdfBlob(invoiceReceipt);
  }, [invoiceReceipt]);

  const canNativeFileShare = useMemo(
    () => (pdfBundle ? canSharePdfViaWebShare(pdfBundle) : false),
    [pdfBundle]
  );

  useEffect(() => {
    setCopied(false);
    setPdfNotice(null);
    setSharingPdf(false);
  }, [payload?.title, payload?.recipientMobile, invoiceReceipt?.invoiceNo]);

  if (!payload) return null;

  const waUrl = buildWhatsAppUrl(payload.recipientMobile, payload.message);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(payload!.message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  function handleDownloadInvoicePdf() {
    if (!pdfBundle) return;
    downloadPdfBlob(pdfBundle.blob, pdfBundle.filename);
    setPdfNotice(
      `PDF ডাউনলোড হয়েছে (${pdfBundle.filename}) — WhatsApp চ্যাটে 📎 (Attach) থেকে ফাইলটি পাঠিয়ে দিন।`
    );
  }

  async function handleNativePdfShare() {
    if (!invoiceReceipt || !pdfBundle) return;
    setSharingPdf(true);
    try {
      const result = await shareInvoicePdfToWhatsApp(invoiceReceipt, pdfBundle);
      if (result.mode === 'native-share') {
        setPdfNotice(`PDF ইনভয়েস (${result.filename}) WhatsApp-এ শেয়ার করা হয়েছে।`);
      } else if (result.mode === 'download-and-whatsapp') {
        setPdfNotice(
          `PDF ডাউনলোড হয়েছে (${result.filename}) — এখন "Open in WhatsApp" বাটনে ক্লিক করে ফাইলটি অ্যাটাচ করুন।`
        );
      }
    } finally {
      setSharingPdf(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="whatsapp-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="glass-panel w-full max-w-xl rounded-2xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200/80 dark:border-slate-700/70">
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

        <div className="p-5 space-y-4">
          <div className="rounded-xl bg-slate-900/[0.04] dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-4 max-h-72 overflow-y-auto">
            <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800 dark:text-slate-100 select-all">
              {payload.message}
            </pre>
          </div>

          {pdfBundle && invoiceReceipt && (
            <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/[0.08] px-3.5 py-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span className="font-mono-num text-xs font-bold text-slate-900 dark:text-white truncate">
                    {pdfBundle.filename}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadInvoicePdf}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-white/85 dark:bg-slate-800/90 hover:bg-indigo-50 dark:hover:bg-slate-700 px-3 py-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-300 transition-colors whitespace-nowrap"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  Download PDF
                </button>
              </div>
              {pdfNotice && (
                <p
                  role="status"
                  className="flex items-start gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300"
                >
                  <Paperclip className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>{pdfNotice}</span>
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
                  onClick={handleNativePdfShare}
                  disabled={sharingPdf}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors whitespace-nowrap"
                >
                  <Share2 className="h-4 w-4" />
                  {sharingPdf ? 'Preparing PDF...' : 'Share PDF on WhatsApp'}
                </button>
              </>
            ) : pdfBundle && invoiceReceipt ? (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleDownloadInvoicePdf}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors whitespace-nowrap"
              >
                <Share2 className="h-4 w-4" />
                Download PDF & Open WhatsApp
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
