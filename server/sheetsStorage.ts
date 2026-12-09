import fs from 'fs';
import path from 'path';
import type { PortalDatabase } from './seedData';
import { parseFlexibleDate } from '../src/utils/billing.js';

function normalizeSheetDate(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  return parseFlexibleDate(raw) || raw;
}

export function normalizeDatabaseDates(database: PortalDatabase): PortalDatabase {
  return {
    ...database,
    customers: (database.customers || []).map((c) => ({
      ...c,
      expDate: normalizeSheetDate(c.expDate),
      lastPaymentDate: c.lastPaymentDate ? normalizeSheetDate(c.lastPaymentDate) : undefined,
      newConnectionUntil: c.newConnectionUntil ? normalizeSheetDate(c.newConnectionUntil) : undefined,
    })),
    receipts: (database.receipts || []).map((r) => ({
      ...r,
      paymentDate: normalizeSheetDate(r.paymentDate),
      previousExpDate: normalizeSheetDate(r.previousExpDate),
      newExpDate: normalizeSheetDate(r.newExpDate),
    })),
  };
}

const ALLOWED_APPS_SCRIPT_HOSTS = new Set([
  'script.google.com',
  'script.googleusercontent.com',
]);

const MAX_REDIRECT_HOPS = 4;

/**
 * Validates that a Google Apps Script Web App URL uses HTTPS, an allowlisted Google Apps Script host,
 * and a valid Web App /macros/.../exec deployment path.
 */
export function validateAppsScriptUrl(rawUrl: string): URL | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_APPS_SCRIPT_HOSTS.has(host)) return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.pathname.includes('/macros/')) return null;
    if (!parsed.pathname.endsWith('/exec')) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Validates redirect targets returned by Google Apps Script Web Apps (which issue a 302 redirect
 * to script.googleusercontent.com/macros/echo?...) against the strict HTTPS host allowlist.
 */
export function validateAppsScriptRedirectUrl(rawUrl: string, base: URL): URL | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 4096) return null;
  try {
    const parsed = new URL(trimmed, base);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_APPS_SCRIPT_HOSTS.has(host)) return null;
    if (parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

function stripOuterQuotes(value: string): string {
  const trimmed = String(value || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function getConfiguredAppsScriptUrl(overrideUrl?: string): URL | null {
  const portalUrl = validateAppsScriptUrl(stripOuterQuotes(overrideUrl || ''));
  if (portalUrl) return portalUrl;
  return validateAppsScriptUrl(stripOuterQuotes(process.env.GOOGLE_APPS_SCRIPT_URL || ''));
}

export function isSheetsDatabaseConfigured(overrideUrl?: string): boolean {
  return getConfiguredAppsScriptUrl(overrideUrl) !== null;
}

export function hasAppsScriptSecretConfigured(): boolean {
  return Boolean(stripOuterQuotes(process.env.GOOGLE_APPS_SCRIPT_SECRET || ''));
}

function getAppsScriptSecret(): string {
  return stripOuterQuotes(process.env.GOOGLE_APPS_SCRIPT_SECRET || '');
}

/**
 * Performs an SSRF-safe POST request to an allowlisted Google Apps Script Web App URL,
 * manually checking every redirect hop against ALLOWED_APPS_SCRIPT_HOSTS.
 */
async function postAppsScriptJson<T>(
  initialUrl: URL,
  payload: Record<string, unknown>,
  timeoutMs: number
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  let currentUrl = initialUrl;
  let method: 'POST' | 'GET' = 'POST';
  const bodyString = JSON.stringify(payload);

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const response = await fetch(currentUrl.toString(), {
      method,
      redirect: 'manual',
      headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      body: method === 'POST' ? bodyString : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location') || '';
      const nextUrl = validateAppsScriptRedirectUrl(location, currentUrl);
      if (!nextUrl) {
        return {
          ok: false,
          error:
            'Google Apps Script redirected to an unverified address (check that Web App access is set to "Anyone").',
        };
      }
      currentUrl = nextUrl;
      // Google Apps Script responds to POST with 302 -> GET on script.googleusercontent.com/macros/echo
      if (response.status === 301 || response.status === 302 || response.status === 303) {
        method = 'GET';
      }
      continue;
    }

    if (!response.ok) {
      return { ok: false, error: `Google Sheets API HTTP ${response.status}` };
    }

    const text = await response.text();
    try {
      const data = JSON.parse(text) as T;
      return { ok: true, data };
    } catch {
      return {
        ok: false,
        error:
          'Google Apps Script did not return JSON. Make sure you deployed Code.gs as a Web App with "Who has access: Anyone".',
      };
    }
  }

  return { ok: false, error: 'Too many redirects from Google Apps Script.' };
}

export interface SheetsFetchResult {
  ok: boolean;
  empty?: boolean;
  database?: PortalDatabase;
  error?: string;
}

/**
 * Fetches the full live portal database from the configured Google Apps Script Web App API.
 */
export async function fetchDatabaseFromSheets(overrideUrl?: string): Promise<SheetsFetchResult> {
  const url = getConfiguredAppsScriptUrl(overrideUrl);
  if (!url) {
    return { ok: false, error: 'Google Apps Script URL is not configured.' };
  }

  try {
    const res = await postAppsScriptJson<{
      ok?: boolean;
      empty?: boolean;
      database?: PortalDatabase;
      error?: string;
    }>(
      url,
      {
        action: 'readAll',
        secret: getAppsScriptSecret(),
      },
      9000
    );

    if (!res.ok) {
      return { ok: false, error: res.error };
    }

    const data = res.data;
    if (!data?.ok) {
      return { ok: false, error: data?.error || 'Google Sheets API rejected read request.' };
    }

    return {
      ok: true,
      empty: Boolean(data.empty),
      database: data.database ? normalizeDatabaseDates(data.database) : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach Google Apps Script API.',
    };
  }
}

/**
 * Pushes the current portal database snapshot to Google Sheets via Google Apps Script Web App API.
 */
export async function pushDatabaseToSheets(
  database: PortalDatabase,
  overrideUrl?: string
): Promise<{ ok: boolean; syncedAt?: string; error?: string }> {
  const url = getConfiguredAppsScriptUrl(overrideUrl);
  if (!url) {
    return { ok: false, error: 'Google Apps Script URL is not configured.' };
  }

  // Strip local-only appsScriptUrl before pushing to spreadsheet payload
  const sanitizedDb: PortalDatabase = {
    adminClaimed: Boolean(database.adminClaimed),
    customers: database.customers,
    receipts: database.receipts,
    employees: database.employees,
    pons: Array.isArray(database.pons) ? database.pons : [],
    areas: Array.isArray(database.areas) ? database.areas : [],
  };

  try {
    const res = await postAppsScriptJson<{
      ok?: boolean;
      syncedAt?: string;
      error?: string;
    }>(
      url,
      {
        action: 'syncAll',
        secret: getAppsScriptSecret(),
        database: sanitizedDb,
      },
      15000
    );

    if (!res.ok) {
      return { ok: false, error: res.error };
    }

    const data = res.data;
    if (!data?.ok) {
      return { ok: false, error: data?.error || 'Google Sheets API rejected write request.' };
    }
    return { ok: true, syncedAt: data.syncedAt };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to sync with Google Apps Script API.',
    };
  }
}

export function readAppsScriptTemplate(): string {
  const templatePath = path.resolve(process.cwd(), 'google-apps-script', 'Code.gs');
  if (fs.existsSync(templatePath)) {
    return fs.readFileSync(templatePath, 'utf-8');
  }
  return '';
}
