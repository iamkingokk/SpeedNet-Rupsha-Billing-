import {
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  RefreshCw,
  UploadCloud,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { api } from '../api/client';
import type { Customer, UploadPreviewRow } from '../types/portal';
import { formatLongDate, formatTaka, getPaymentAgoLabel } from '../utils/billing';
import {
  generateSample29ColumnCSV,
  parseUploadedFileBuffer,
  type ParsedSpreadsheetResult,
} from '../utils/spreadsheet';

interface DataUploadViewProps {
  customers: Customer[];
  referenceDate: string;
  onSyncRows: (
    rows: UploadPreviewRow[]
  ) => Promise<{
    added: number;
    updated: number;
    unchanged: number;
    skipped: number;
    paymentsDetected?: number;
    sheetsSaved?: boolean;
    sheetsWarning?: string;
  }>;
  onOpenAppsScript?: () => void;
}

export function DataUploadView({
  customers,
  referenceDate,
  onSyncRows,
  onOpenAppsScript,
}: DataUploadViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedSpreadsheetResult | null>(null);
  const [autoSaveOnUpload, setAutoSaveOnUpload] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('speednet_upload_autosave');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [alreadyAutoSaved, setAlreadyAutoSaved] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<{
    added: number;
    updated: number;
    unchanged: number;
    skipped: number;
    paymentsDetected: number;
    sheetsWarning?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  function toggleAutoSave(checked: boolean) {
    setAutoSaveOnUpload(checked);
    try {
      localStorage.setItem('speednet_upload_autosave', checked ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
  }

  function handlePreviewPaymentDateChange(rowNumber: number, newDate: string) {
    setParsed((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        rows: prev.rows.map((r) =>
          r.rowNumber === rowNumber
            ? {
                ...r,
                lastPaymentDate: newDate || undefined,
              }
            : r
        ),
      };
    });
  }

  async function processFile(file: File) {
    setError(null);
    setSyncResult(null);
    setAlreadyAutoSaved(false);
    const ext = file.name.toLowerCase();
    if (!ext.endsWith('.csv') && !ext.endsWith('.xlsx') && !ext.endsWith('.xls')) {
      setError('Unsupported format. Please upload a .CSV, .XLSX, or .XLS file.');
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const result = parseUploadedFileBuffer(buffer, customers, referenceDate);
      setFileName(file.name);
      if (result.error) {
        setParsed(null);
        setError(result.error);
        return;
      }

      setParsed(result);

      if (autoSaveOnUpload) {
        const rowsToSync = result.rows.filter((r) => r.action === 'new' || r.action === 'update');
        const localUnchanged = result.rows.filter((r) => r.action === 'unchanged').length;
        const localInvalid = result.rows.filter((r) => r.action === 'invalid').length;

        if (rowsToSync.length === 0) {
          setSyncResult({
            added: 0,
            updated: 0,
            unchanged: localUnchanged,
            skipped: localInvalid,
            paymentsDetected: 0,
          });
          setAlreadyAutoSaved(true);
          return;
        }

        setSyncing(true);
        try {
          const summary = await onSyncRows(rowsToSync);
          setSyncResult({
            added: summary.added,
            updated: summary.updated,
            unchanged: localUnchanged + (summary.unchanged || 0),
            skipped: localInvalid + summary.skipped,
            paymentsDetected: summary.paymentsDetected ?? 0,
            sheetsWarning: summary.sheetsWarning,
          });
          setAlreadyAutoSaved(true);
        } catch (syncErr) {
          setError(syncErr instanceof Error ? syncErr.message : 'Auto-save failed. You can click Confirm & Sync manually.');
        } finally {
          setSyncing(false);
        }
      }
    } catch {
      setParsed(null);
      setError('Could not read the uploaded spreadsheet. Verify the file is not corrupted.');
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      void processFile(file);
    }
    e.target.value = '';
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void processFile(file);
    }
  }

  function handleDownloadSample() {
    const csvContent = generateSample29ColumnCSV();
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'speednet-rupsha-29col-sample.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleDownloadAppsScript() {
    setError(null);
    try {
      const { code, filename } = await api.getAppsScriptTemplate();
      const blob = new Blob([code], { type: 'text/plain;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'Code.gs';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download Google Apps Script file.');
    }
  }

  async function handleConfirmSync() {
    if (!parsed) return;
    const rowsToSync = parsed.rows.filter((r) => r.action === 'new' || r.action === 'update');
    const localUnchanged = parsed.rows.filter((r) => r.action === 'unchanged').length;
    const localInvalid = parsed.rows.filter((r) => r.action === 'invalid').length;

    if (rowsToSync.length === 0) {
      setSyncResult({
        added: 0,
        updated: 0,
        unchanged: localUnchanged,
        skipped: localInvalid,
        paymentsDetected: 0,
      });
      setParsed(null);
      setFileName(null);
      return;
    }

    setSyncing(true);
    setError(null);
    try {
      const summary = await onSyncRows(rowsToSync);
      setSyncResult({
        added: summary.added,
        updated: summary.updated,
        unchanged: localUnchanged + (summary.unchanged || 0),
        skipped: localInvalid + summary.skipped,
        paymentsDetected: summary.paymentsDetected ?? 0,
        sheetsWarning: summary.sheetsWarning,
      });
      setParsed(null);
      setFileName(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync spreadsheet data.');
    } finally {
      setSyncing(false);
    }
  }

  const counts = parsed
    ? {
        newCount: parsed.rows.filter((r) => r.action === 'new').length,
        updateCount: parsed.rows.filter((r) => r.action === 'update').length,
        unchangedCount: parsed.rows.filter((r) => r.action === 'unchanged').length,
        invalidCount: parsed.rows.filter((r) => r.action === 'invalid').length,
        paymentCount: parsed.rows.filter((r) => r.paymentDetected).length,
      }
    : null;

  const actionableCount = counts ? counts.newCount + counts.updateCount : 0;

  return (
    <div className="space-y-6">
      {/* Main Upload Card */}
      <section className="glass-panel rounded-2xl p-6 sm:p-8">
        <div className="flex items-start gap-2.5 sm:gap-3 mb-2">
          <UploadCloud className="h-5 w-5 sm:h-6 sm:w-6 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h2 className="text-base sm:text-xl font-extrabold text-slate-900 dark:text-white truncate">
              <span className="sm:hidden">Upload CSV / Excel & Sync</span>
              <span className="hidden sm:inline">Upload CSV / Excel File & Smart Sync (২৯ কলাম ডাটা সিঙ্ক)</span>
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-4xl leading-relaxed">
              <span className="sm:hidden">
                CSV/Excel আপলোড করলে Username অটোমেটিক PPPoE ID হিসেবে সেভ থাকবে এবং শুধু বিল/মেয়াদ আপডেট হবে।
              </span>
              <span className="hidden sm:inline">
                MikroTik / Radius সফটওয়্যার থেকে এক্সপোর্ট করা CSV বা Excel আপলোড করুন (রো ২ থেকে হেডার)। ফাইলের{' '}
                <strong className="text-slate-800 dark:text-slate-200">Username</strong> কলামটি অটোমেটিক গ্রাহকের{' '}
                <strong className="text-emerald-700 dark:text-emerald-300">PPPoE ID</strong> হিসেবে সেভ হবে। সিস্টেমে থাকা সব ডাটা (PON, Area, TJ, ONU MAC, পেমেন্ট হিস্ট্রি) অটো-সেভ থাকবে — শুধু নতুন গ্রাহক যোগ হবে এবং বিল, ব্যালেন্স, স্ট্যাটাস বা মেয়াদ বদলালে সেই পরিবর্তনগুলোই আপডেট হবে।
              </span>
            </p>
          </div>
        </div>

        {/* Required fields info strip */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4 sm:mb-5">
          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
            <span className="hidden sm:inline">Tracked Fields: </span>
            <span className="font-semibold text-slate-700 dark:text-slate-200">Cust ID</span> ·{' '}
            <span className="font-semibold text-emerald-700 dark:text-emerald-300">Username (PPPoE ID)</span> ·{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">Name</span> ·{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">Mobile</span> ·{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">Package</span> ·{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">Net Bill</span> ·{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">Balance</span> ·{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">Status</span> ·{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">Exp Date</span>
          </p>

          <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-700 dark:text-slate-200 shrink-0">
            <input
              type="checkbox"
              checked={autoSaveOnUpload}
              onChange={(e) => toggleAutoSave(e.target.checked)}
              className="h-4 w-4 rounded accent-emerald-600"
            />
            Auto-save on file upload
          </label>
        </div>

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`rounded-2xl border-2 border-dashed p-6 sm:p-14 text-center transition-colors ${
            dragActive
              ? 'border-emerald-500 bg-emerald-500/10'
              : 'border-slate-300/90 dark:border-slate-700 bg-white/45 dark:bg-slate-900/40'
          }`}
        >
          <div className="mx-auto flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 mb-3 sm:mb-4">
            <FileSpreadsheet className="h-6 w-6 sm:h-7 sm:w-7" />
          </div>

          <p className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
            <span className="sm:hidden">Upload CSV or Excel File</span>
            <span className="hidden sm:inline">Drag & drop your CSV or Excel file here, or click to browse</span>
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1">
            <span className="sm:hidden">.CSV, .XLSX, .XLS · 29 Columns Smart Sync</span>
            <span className="hidden sm:inline">
              Supported Formats: .CSV, .XLSX, .XLS (29 Column Specification · Smart Duplicate Skip & Delta Update)
            </span>
          </p>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            onChange={handleFileChange}
            aria-label="Upload CSV or Excel file"
            className="hidden"
          />

          <div className="mt-5 sm:mt-6 flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 sm:px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-sm transition-colors whitespace-nowrap shrink-0"
            >
              Choose File
            </button>
            <button
              type="button"
              onClick={handleDownloadSample}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/85 dark:bg-slate-800/85 hover:bg-slate-100 dark:hover:bg-slate-700 px-4 sm:px-5 py-2.5 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
              Download Sample CSV
            </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        {syncResult && (
          <div className="mt-4 space-y-2.5">
            <div
              role="status"
              className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3.5 flex items-center gap-3 text-sm text-emerald-800 dark:text-emerald-300"
            >
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              <span>
                Sync Complete —{' '}
                <strong className="font-mono-num">{syncResult.added}</strong> new customers added,{' '}
                <strong className="font-mono-num">{syncResult.updated}</strong> existing updated (changed fields only)
                {syncResult.paymentsDetected > 0
                  ? ` · ${syncResult.paymentsDetected} জন গ্রাহকের পেমেন্ট শনাক্ত হয়েছে`
                  : ''}
                {syncResult.unchanged > 0
                  ? `, ${syncResult.unchanged} duplicate unchanged skipped`
                  : ''}
                {syncResult.skipped > 0 ? `, ${syncResult.skipped} invalid skipped` : ''}.
              </span>
            </div>
            {syncResult.sheetsWarning && (
              <div
                role="alert"
                className="rounded-xl border border-amber-500/40 bg-amber-500/12 px-4 py-3 text-xs sm:text-sm font-semibold text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <span>{syncResult.sheetsWarning}</span>
                {onOpenAppsScript && (
                  <button
                    type="button"
                    onClick={onOpenAppsScript}
                    className="inline-flex items-center justify-center rounded-lg bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 text-xs font-bold whitespace-nowrap shrink-0"
                  >
                    Open Apps Script Setup
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Preview Table before Sync */}
      {parsed && counts && (
        <section className="glass-panel rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/70 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Sync Preview — {fileName}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Header detected at Row {parsed.headerRowIndex} ·{' '}
                {parsed.pppoeColumnInfo ? (
                  <>
                    <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                      PPPoE: Col {parsed.pppoeColumnInfo.colLetter} ({parsed.pppoeColumnInfo.headerName}) ·{' '}
                      {parsed.rows.filter((r) => Boolean(r.pppoeUsername)).length}/{parsed.rows.length}
                    </span>{' '}
                    ·{' '}
                  </>
                ) : (
                  <>
                    <span className="font-bold text-amber-700 dark:text-amber-400">
                      PPPoE Column Not Detected
                    </span>{' '}
                    ·{' '}
                  </>
                )}
                <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                  {counts.newCount} New
                </span>{' '}
                ·{' '}
                <span className="text-sky-700 dark:text-sky-400 font-bold">
                  {counts.updateCount} Updates
                </span>{' '}
                {counts.paymentCount > 0 && (
                  <>
                    ·{' '}
                    <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                      {counts.paymentCount} Payment Detected
                    </span>{' '}
                  </>
                )}
                ·{' '}
                <span className="text-slate-600 dark:text-slate-300 font-semibold">
                  {counts.unchangedCount} Duplicate Unchanged (Will Skip)
                </span>
                {counts.invalidCount > 0 && (
                  <>
                    {' '}
                    ·{' '}
                    <span className="text-rose-600 dark:text-rose-400 font-bold">
                      {counts.invalidCount} Invalid
                    </span>
                  </>
                )}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setParsed(null);
                  setFileName(null);
                  setAlreadyAutoSaved(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
                {alreadyAutoSaved ? 'Close Summary' : 'Cancel'}
              </button>
              {!alreadyAutoSaved && (
                <button
                  type="button"
                  disabled={syncing || actionableCount === 0}
                  onClick={handleConfirmSync}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-4 py-2 text-xs sm:text-sm font-bold text-white shadow-sm"
                >
                  <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                  {syncing
                    ? 'Syncing...'
                    : actionableCount === 0
                      ? 'Nothing to Update (All Duplicates Unchanged)'
                      : `Confirm & Sync (${counts.newCount} New, ${counts.updateCount} Updates)`}
                </button>
              )}
            </div>
          </div>

          {actionableCount === 0 && (
            <div className="px-5 py-3 bg-amber-500/10 border-b border-amber-500/25 text-xs sm:text-sm font-semibold text-amber-800 dark:text-amber-300">
              এই ফাইলের সব কাস্টমারই আগে থেকে সিস্টেমে আছে এবং কারও ব্যালেন্স, স্ট্যাটাস বা অন্য কোনো তথ্য পরিবর্তন হয়নি — তাই কোনো ডুপ্লিকেট আপলোড বা পরিবর্তন করা হবে না।
            </div>
          )}

          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/70 dark:border-slate-800 text-xs font-bold text-slate-500 dark:text-slate-400 bg-slate-900/[0.02] dark:bg-white/[0.02]">
                  <th className="py-3 px-4">Row</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Cust ID</th>
                  <th className="py-3 px-4">PPPoE ID</th>
                  <th className="py-3 px-4">Name</th>
                  <th className="py-3 px-4">Mobile</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Net Bill</th>
                  <th className="py-3 px-4 text-right">Balance</th>
                  <th className="py-3 px-4">Exp Date</th>
                  <th className="py-3 px-4">Detected Changes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/80 text-xs">
                {parsed.rows.slice(0, 100).map((r) => (
                  <tr
                    key={`${r.rowNumber}-${r.custId}`}
                    className={
                      r.action === 'unchanged'
                        ? 'opacity-65 bg-slate-50/40 dark:bg-slate-900/25'
                        : ''
                    }
                  >
                    <td className="py-2.5 px-4 font-mono-num text-slate-500">{r.rowNumber}</td>
                    <td className="py-2.5 px-4 font-bold whitespace-nowrap">
                      <span
                        className={
                          r.action === 'new'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : r.action === 'update'
                              ? 'text-sky-700 dark:text-sky-400'
                              : r.action === 'invalid'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {r.action === 'new'
                          ? 'New'
                          : r.action === 'update'
                            ? 'Update'
                            : r.action === 'invalid'
                              ? r.error || 'Invalid'
                              : 'Duplicate (Skip)'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono-num font-bold text-slate-900 dark:text-white">
                      {r.custId || '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                      {r.pppoeUsername || '—'}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-slate-800 dark:text-slate-200">
                      {r.name || '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono-num text-slate-700 dark:text-slate-300">
                      {r.mobile || '—'}
                    </td>
                    <td className="py-2.5 px-4 font-bold whitespace-nowrap">
                      <span
                        className={
                          r.status === 'Active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : r.status === 'Disabled'
                              ? 'text-slate-500 dark:text-slate-400'
                              : 'text-rose-600 dark:text-rose-400'
                        }
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono-num font-semibold text-slate-900 dark:text-white">
                      {formatTaka(r.netBill)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono-num font-bold ${
                        r.balance < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {r.balance}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap text-slate-700 dark:text-slate-300">
                      {formatLongDate(r.expDate)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 max-w-sm">
                      {r.action === 'update' && r.changes && r.changes.length > 0 ? (
                        <div className="space-y-1.5">
                          <span className="font-semibold text-sky-700 dark:text-sky-300 block">
                            {r.changes
                              .filter(
                                (ch) =>
                                  !ch.startsWith('পেমেন্ট করেছে') &&
                                  !ch.startsWith('আজ পেমেন্ট করেছে') &&
                                  !ch.startsWith('পেমেন্ট তারিখ:')
                              )
                              .join(' · ')}
                          </span>
                          {r.paymentDetected && (() => {
                            const ago = getPaymentAgoLabel(r.lastPaymentDate, referenceDate);
                            return (
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                  {ago ? ago.bengali : 'পেমেন্ট সম্পন্ন'}
                                </span>
                                <input
                                  type="date"
                                  aria-label={`Payment date for ${r.name}`}
                                  value={r.lastPaymentDate || referenceDate}
                                  max={referenceDate}
                                  onChange={(e) =>
                                    handlePreviewPaymentDateChange(r.rowNumber, e.target.value)
                                  }
                                  className="glass-input rounded-lg px-2 py-0.5 text-[11px] font-mono-num text-slate-800 dark:text-slate-100"
                                />
                              </div>
                            );
                          })()}
                        </div>
                      ) : r.action === 'new' ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          নতুন গ্রাহক যোগ হবে
                        </span>
                      ) : r.action === 'unchanged' ? (
                        <span className="text-slate-500 dark:text-slate-400">
                          কোনো পরিবর্তন নেই — স্কিপ হবে
                        </span>
                      ) : (
                        <span className="text-rose-600 dark:text-rose-400">{r.error || 'Invalid'}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Google Sheets Apps Script Always-Connected Database Setup Card */}
      <section className="glass-panel rounded-2xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
            <Database className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate">
              <span className="sm:hidden">Google Sheet · Apps Script API</span>
              <span className="hidden sm:inline">Google Sheet Database · Apps Script API (গুগল শিট ডাটাবেজ)</span>
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl leading-relaxed">
              আপনার Google Sheet-এ Apps Script ওয়েব অ্যাপ ডিপ্লয় করে Secrets-এ{' '}
              <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                GOOGLE_APPS_SCRIPT_URL
              </span>{' '}
              এবং{' '}
              <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                GOOGLE_APPS_SCRIPT_SECRET
              </span>{' '}
              সেট করলে সব গ্রাহক, পেমেন্ট ইনভয়েস ও কর্মচারী ডাটা সবসময় Google Sheet-এর সাথে লাইভ সিঙ্ক থাকবে।
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenAppsScript && (
            <button
              type="button"
              onClick={onOpenAppsScript}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow-sm transition-colors whitespace-nowrap"
            >
              Open Apps Script Page
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDownloadAppsScript()}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-600/35 bg-emerald-500/12 hover:bg-emerald-500/20 px-4 py-2.5 text-xs sm:text-sm font-bold text-emerald-800 dark:text-emerald-300 transition-colors whitespace-nowrap"
          >
            <Download className="h-4 w-4" />
            Download Code.gs
          </button>
        </div>
      </section>
    </div>
  );
}
