import http from 'http';
import https from 'https';
import net from 'net';
import type { OltVendor, OltWebProtocol, OnuLinkStatus, VsolOnuRecord } from '../src/types/portal';
import { normalizeMacAddress, parseNullableNumber, parseVsolOltOnuPayload } from '../src/utils/network.js';

export interface OltWebOriginCandidate {
  scheme: 'http' | 'https';
  port: number;
  origin: string;
}

export function normalizeOltWebProtocol(raw: unknown): OltWebProtocol {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'http') return 'http';
  if (s === 'https') return 'https';
  return 'both';
}

function normalizeValidPort(raw: unknown): number | null {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
  return n;
}

export function formatOriginForHostPort(host: string, scheme: 'http' | 'https', port: number): string {
  const cleanHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  const isDefault = (scheme === 'http' && port === 80) || (scheme === 'https' && port === 443);
  return `${scheme}://${cleanHost}${isDefault ? '' : `:${port}`}`;
}

export function buildOltWebOriginCandidates(params: {
  host: string;
  webProtocol?: OltWebProtocol;
  httpPort?: number;
  httpsPort?: number | null;
}): OltWebOriginCandidate[] {
  const host = String(params.host || '').trim();
  if (!host) return [];

  const proto = normalizeOltWebProtocol(params.webProtocol);
  const parsedHttp = normalizeValidPort(params.httpPort);
  const parsedHttps = normalizeValidPort(params.httpsPort);
  const out: OltWebOriginCandidate[] = [];
  const seen = new Set<string>();

  const pushCandidate = (scheme: 'http' | 'https', port: number) => {
    const origin = formatOriginForHostPort(host, scheme, port);
    if (seen.has(origin)) return;
    seen.add(origin);
    out.push({ scheme, port, origin });
  };

  if (proto === 'http') {
    pushCandidate('http', parsedHttp ?? 80);
    return out;
  }

  if (proto === 'https') {
    const targetHttps = parsedHttps ?? (parsedHttp && parsedHttp !== 80 ? parsedHttp : 443);
    pushCandidate('https', targetHttps);
    return out;
  }

  // proto === 'both': support explicit HTTP + HTTPS ports AND dual-protocol probing when a custom single port is given
  const httpPort = parsedHttp ?? 80;
  if (parsedHttps) {
    // Try explicit HTTPS and HTTP
    pushCandidate('https', parsedHttps);
    pushCandidate('http', httpPort);
  } else if (httpPort === 443) {
    pushCandidate('https', 443);
    pushCandidate('http', 80);
  } else if (httpPort === 80) {
    pushCandidate('http', 80);
    pushCandidate('https', 443);
  } else {
    // Custom port entered without separate HTTPS port: try HTTP & HTTPS on that port, plus standard HTTPS 443
    pushCandidate('http', httpPort);
    pushCandidate('https', httpPort);
  }

  return out;
}

export function probeTcpPort(host: string, port: number, timeoutMs = 1800): Promise<boolean> {
  return probeTcpPortDetailed(host, port, timeoutMs).then((r) => r.open);
}

export function probeTcpPortDetailed(
  host: string,
  port: number,
  timeoutMs = 2000
): Promise<{ open: boolean; reason?: 'refused' | 'timeout' | 'error'; message?: string }> {
  return new Promise((resolve) => {
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      resolve({ open: false, reason: 'error', message: 'Invalid host or port' });
      return;
    }
    let settled = false;
    const sock = net.createConnection({ host, port });
    const finish = (res: { open: boolean; reason?: 'refused' | 'timeout' | 'error'; message?: string }) => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      resolve(res);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish({ open: true }));
    sock.once('timeout', () => finish({ open: false, reason: 'timeout', message: 'Connection timed out' }));
    sock.once('error', (err: NodeJS.ErrnoException) => {
      finish({
        open: false,
        reason: err.code === 'ECONNREFUSED' ? 'refused' : err.code === 'ETIMEDOUT' ? 'timeout' : 'error',
        message: err.message,
      });
    });
  });
}

/**
 * Strips Telnet IAC (0xFF) negotiation sequences at the raw byte buffer level
 * BEFORE decoding to UTF-8/ASCII so 0xFF never turns into U+FFFD replacement glyphs.
 */
export function stripTelnetIacBytes(
  buf: Buffer,
  onNegotiateReply?: (reply: Buffer) => void
): string {
  const cleanBytes: number[] = [];
  const replies: number[] = [];
  let i = 0;

  while (i < buf.length) {
    const byte = buf[i];
    if (byte === 0xff && i + 1 < buf.length) {
      const cmd = buf[i + 1];
      if (cmd === 0xff) {
        cleanBytes.push(0xff);
        i += 2;
        continue;
      }
      if (cmd === 0xfa) {
        // Subnegotiation IAC SB ... IAC SE (0xFF 0xF0)
        i += 2;
        while (i < buf.length) {
          if (buf[i] === 0xff && buf[i + 1] === 0xf0) {
            i += 2;
            break;
          }
          i += 1;
        }
        continue;
      }
      if (cmd >= 0xfb && cmd <= 0xfe && i + 2 < buf.length) {
        const opt = buf[i + 2];
        if (onNegotiateReply) {
          // Politely decline options so strict OLT Telnet daemons advance directly to Login prompt
          if (cmd === 0xfd) replies.push(0xff, 0xfc, opt); // DO -> WONT
          else if (cmd === 0xfb) replies.push(0xff, 0xfe, opt); // WILL -> DONT
        }
        i += 3;
        continue;
      }
      i += 2;
      continue;
    }

    if (byte !== 0x00) {
      cleanBytes.push(byte);
    }
    i += 1;
  }

  if (replies.length > 0 && onNegotiateReply) {
    try {
      onNegotiateReply(Buffer.from(replies));
    } catch {
      // ignore write error on closing socket
    }
  }

  return Buffer.from(cleanBytes)
    .toString('utf8')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}

async function peekPortServiceBanner(
  host: string,
  port: number,
  timeoutMs = 1500
): Promise<{ isTelnetCli: boolean; preview: string }> {
  return new Promise((resolve) => {
    let settled = false;
    let acc = '';
    const sock = net.createConnection({ host, port });

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      const trimmed = acc.replace(/\s+/g, ' ').trim().slice(0, 180);
      const isTelnetCli =
        /(?:user\s*access\s*verification|epon\s*olt|gpon\s*olt|olt\s*platform|bdcom|vsol|hsgq|c-?data|login\s*:|username\s*:|password\s*:)/i.test(
          trimmed
        );
      resolve({ isTelnetCli, preview: trimmed });
    };

    const timer = setTimeout(finish, timeoutMs);
    sock.on('data', (chunk) => {
      acc += stripTelnetIacBytes(chunk, (reply) => sock.write(reply));
      if (/(?:login|username|password)\s*:|[>#]\s*$/i.test(acc) || acc.length > 350) {
        finish();
      }
    });
    sock.on('error', finish);
    sock.on('end', finish);
  });
}

function getVendorWebCandidatePaths(vendor: OltVendor, customPath?: string): string[] {
  const candidates: string[] = [];
  if (customPath && customPath.trim()) {
    candidates.push(customPath.trim().startsWith('/') ? customPath.trim() : `/${customPath.trim()}`);
  }
  if (vendor === 'VSOL') {
    candidates.push(
      '/action/onuinfo.html',
      '/action/onuauthinfo.html',
      '/onuConfigOnuList.asp',
      '/onutable.html',
      '/api/v1/onu/list',
      '/api/olt/onus'
    );
  } else if (vendor === 'HSGQ') {
    candidates.push(
      '/onutable',
      '/onu_allow_list',
      '/gponont_mgmt?form=ont_list',
      '/api/onu/list',
      '/api/olt/onus'
    );
  } else if (vendor === 'C-Data') {
    candidates.push(
      '/api/onu/list',
      '/api/ont/info',
      '/cgi-bin/onu_list',
      '/onu_list.html',
      '/api/olt/onus'
    );
  } else {
    // BDCOM
    candidates.push(
      '/onu_list.asp',
      '/epon_onu_list.asp',
      '/api/onu/list',
      '/api/olt/onus'
    );
  }
  return Array.from(new Set(candidates));
}

function getVendorWebLoginCandidates(
  vendor: OltVendor,
  username: string,
  password: string
): Array<{ path: string; body: string; contentType: string }> {
  const u = encodeURIComponent(username);
  const p = encodeURIComponent(password);
  const formUrlEncoded = 'application/x-www-form-urlencoded';

  if (vendor === 'VSOL') {
    return [
      { path: '/action/login.html', body: `user=${u}&pass=${p}`, contentType: formUrlEncoded },
      { path: '/goform/webLogin', body: `username=${u}&password=${p}`, contentType: formUrlEncoded },
      { path: '/boafrm/formLogin', body: `username=${u}&password=${p}`, contentType: formUrlEncoded },
    ];
  }
  if (vendor === 'HSGQ') {
    return [
      {
        path: '/userlogin?form=login',
        body: JSON.stringify({ method: 'set', param: { name: username, key: password } }),
        contentType: 'application/json',
      },
      { path: '/action/login.html', body: `user=${u}&pass=${p}`, contentType: formUrlEncoded },
    ];
  }
  if (vendor === 'C-Data') {
    return [
      { path: '/api/login', body: JSON.stringify({ username, password }), contentType: 'application/json' },
      { path: '/cgi-bin/login.cgi', body: `username=${u}&password=${p}`, contentType: formUrlEncoded },
    ];
  }
  return [
    { path: '/goform/webLogin', body: `username=${u}&password=${p}`, contentType: formUrlEncoded },
    { path: '/login.asp', body: `username=${u}&password=${p}`, contentType: formUrlEncoded },
  ];
}

interface OltHttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/**
 * Low-level HTTP/HTTPS request for validated OLT appliance hosts.
 * Uses scoped `rejectUnauthorized: false` strictly on the single OLT request
 * because hardware OLTs typically run self-signed HTTPS management certs.
 */
export function requestOltHttpOrHttps(params: {
  urlString: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  allowSelfSignedTls?: boolean;
}): Promise<OltHttpResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(params.urlString);
    const isHttps = parsed.protocol === 'https:';
    const lib = isHttps ? https : http;
    const timeoutMs = params.timeoutMs ?? 3200;

    const reqOptions: https.RequestOptions = {
      protocol: parsed.protocol,
      hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
      port: parsed.port ? Number(parsed.port) : isHttps ? 443 : 80,
      path: `${parsed.pathname}${parsed.search}`,
      method: params.method || 'GET',
      headers: params.headers || {},
      timeout: timeoutMs,
      ...(isHttps
        ? {
            rejectUnauthorized: params.allowSelfSignedTls === false,
          }
        : {}),
    };

    const req = lib.request(reqOptions, (res) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      const maxBytes = 2 * 1024 * 1024;
      res.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes <= maxBytes) {
          chunks.push(chunk);
        }
      });
      res.on('end', () => {
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });

    req.on('timeout', () => {
      const err = new Error(`Request timed out (${timeoutMs}ms)`) as NodeJS.ErrnoException;
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', (err) => reject(err));
    if (params.body !== undefined) {
      req.write(params.body);
    }
    req.end();
  });
}

function extractCookiesFromHeaders(headers: http.IncomingHttpHeaders): string {
  const raw = headers['set-cookie'];
  if (!raw) return '';
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .map((entry) => entry.split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

function looksLikeLoginHtml(html: string): boolean {
  const lower = html.toLowerCase();
  return (
    (lower.includes('<form') || lower.includes('type="password"') || lower.includes("type='password'")) &&
    (lower.includes('login') || lower.includes('password') || lower.includes('user'))
  );
}

export async function pollOltViaWebHttpFallback(params: {
  host: string;
  httpPort?: number;
  httpsPort?: number | null;
  webProtocol?: OltWebProtocol;
  vendor: OltVendor;
  username: string;
  password: string;
  customPath?: string;
}): Promise<
  | { ok: true; onus: VsolOnuRecord[]; matchedUrl: string }
  | {
      ok: false;
      reachable: boolean;
      error: string;
      detectedTelnetPort?: number;
      detectedTelnetBanner?: string;
    }
> {
  const candidates = buildOltWebOriginCandidates({
    host: params.host,
    webProtocol: params.webProtocol,
    httpPort: params.httpPort,
    httpsPort: params.httpsPort,
  });

  if (candidates.length === 0) {
    return { ok: false, reachable: false, error: 'OLT IP/Host সেট করা নেই।' };
  }

  const baseHeaders: Record<string, string> = {
    Accept: 'application/json, text/html, */*;q=0.8',
  };
  if (params.username || params.password) {
    baseHeaders.Authorization = `Basic ${Buffer.from(`${params.username}:${params.password}`).toString('base64')}`;
  }

  const paths = getVendorWebCandidatePaths(params.vendor, params.customPath);
  const rootAndPaths = Array.from(new Set([...paths, '/']));

  const tcpStatusByPort = new Map<number, { open: boolean; reason?: string }>();
  const originNotes: string[] = [];
  let anyReachable = false;
  let detectedTelnetPort: number | undefined;
  let detectedTelnetBanner: string | undefined;

  for (const cand of candidates) {
    let tcpInfo = tcpStatusByPort.get(cand.port);
    if (!tcpInfo) {
      const probe = await probeTcpPortDetailed(params.host, cand.port, 2000);
      tcpInfo = { open: probe.open, reason: probe.reason };
      tcpStatusByPort.set(cand.port, tcpInfo);
    }

    if (!tcpInfo.open) {
      const label = cand.scheme.toUpperCase();
      originNotes.push(
        tcpInfo.reason === 'refused'
          ? `${label} :${cand.port} Refused`
          : `${label} :${cand.port} Timeout/Closed`
      );
      continue;
    }

    let cookieHeader = '';
    let triedFormLogin = false;
    let originHttpStatus = 0;
    let originGotHttpResponse = false;
    let sawAuthFailure = false;
    let sawLoginPage = false;

    const tryLoginCookies = async (): Promise<boolean> => {
      if (triedFormLogin || (!params.username && !params.password)) return false;
      triedFormLogin = true;
      for (const loginCand of getVendorWebLoginCandidates(params.vendor, params.username, params.password)) {
        try {
          const loginRes = await requestOltHttpOrHttps({
            urlString: `${cand.origin}${loginCand.path}`,
            method: 'POST',
            headers: {
              ...baseHeaders,
              'Content-Type': loginCand.contentType,
              'Content-Length': String(Buffer.byteLength(loginCand.body)),
            },
            body: loginCand.body,
            timeoutMs: 2800,
          });
          const c = extractCookiesFromHeaders(loginRes.headers);
          if (c) {
            cookieHeader = c;
            return true;
          }
        } catch {
          // continue trying next login endpoint
        }
      }
      return false;
    };

    for (const p of rootAndPaths) {
      const targetUrl = `${cand.origin}${p}`;
      try {
        const reqHeaders = {
          ...baseHeaders,
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        };
        let res = await requestOltHttpOrHttps({
          urlString: targetUrl,
          method: 'GET',
          headers: reqHeaders,
          timeoutMs: 2600,
        });

        originGotHttpResponse = true;
        anyReachable = true;
        originHttpStatus = res.status;

        // Follow single same-host redirect without leaving origin host (SSRF-safe)
        if (res.status >= 300 && res.status < 400 && res.headers.location) {
          const loc = Array.isArray(res.headers.location)
            ? res.headers.location[0]
            : res.headers.location;
          try {
            const nextUrl = new URL(loc, cand.origin);
            if (nextUrl.hostname === params.host) {
              res = await requestOltHttpOrHttps({
                urlString: nextUrl.toString(),
                method: 'GET',
                headers: reqHeaders,
                timeoutMs: 2600,
              });
              originHttpStatus = res.status;
            }
          } catch {
            // ignore bad redirect URL
          }
        }

        if (res.status === 401 || res.status === 403) {
          sawAuthFailure = true;
          if (await tryLoginCookies()) {
            const retryRes = await requestOltHttpOrHttps({
              urlString: targetUrl,
              method: 'GET',
              headers: { ...baseHeaders, Cookie: cookieHeader },
              timeoutMs: 2600,
            });
            res = retryRes;
            originHttpStatus = res.status;
          }
        }

        if (res.status >= 200 && res.status < 300 && res.body && res.body.trim().length >= 10) {
          let parsed = parseVsolOltOnuPayload(res.body);
          if (parsed.length > 0) {
            return { ok: true, onus: parsed, matchedUrl: `${cand.origin}${p}` };
          }
          if (looksLikeLoginHtml(res.body)) {
            sawLoginPage = true;
            if (await tryLoginCookies()) {
              const retryRes = await requestOltHttpOrHttps({
                urlString: targetUrl,
                method: 'GET',
                headers: { ...baseHeaders, Cookie: cookieHeader },
                timeoutMs: 2600,
              });
              parsed = parseVsolOltOnuPayload(retryRes.body);
              if (parsed.length > 0) {
                return { ok: true, onus: parsed, matchedUrl: `${cand.origin}${p}` };
              }
            }
          }
        }
      } catch (err) {
        const errObj = err as NodeJS.ErrnoException;
        const code = String(errObj?.code || '');
        const msg = String(errObj?.message || '');

        if (code === 'HPE_INVALID_CONSTANT' || /expected http/i.test(msg)) {
          // Port spoke non-HTTP banner (often Telnet CLI forwarded to custom port!)
          const peek = await peekPortServiceBanner(params.host, cand.port, 1600);
          if (peek.isTelnetCli) {
            detectedTelnetPort = cand.port;
            detectedTelnetBanner = peek.preview;
            originNotes.push(
              `Port :${cand.port} HTTP নয় — Telnet/OLT CLI সার্ভিস পাওয়া গেছে`
            );
          } else {
            originNotes.push(`HTTP :${cand.port} নন-HTTP রেসপন্স দিয়েছে`);
          }
          break;
        }

        if (code.includes('ERR_SSL') || /wrong version number|ssl|tls/i.test(msg)) {
          originNotes.push(`HTTPS :${cand.port} TLS হ্যান্ডশেক মেলেনি (সম্ভবত HTTP/Telnet পোর্ট)`);
          break;
        }
      }
    }

    if (originGotHttpResponse) {
      if (sawAuthFailure) {
        originNotes.push(`${cand.scheme.toUpperCase()} :${cand.port} লগইন অনুমোদিত নয় (${originHttpStatus})`);
      } else if (sawLoginPage) {
        originNotes.push(`${cand.scheme.toUpperCase()} :${cand.port} ওয়েব লগইন পেজ চালু আছে, তবে ONU টেবিল এক্সট্রাক্ট হয়নি`);
      } else {
        originNotes.push(
          `${cand.scheme.toUpperCase()} :${cand.port} চালু আছে (Status ${originHttpStatus || 'OK'}), সরাসরি ONU পাথ মেলেনি`
        );
      }
    }
  }

  return {
    ok: false,
    reachable: anyReachable || Boolean(detectedTelnetPort),
    ...(detectedTelnetPort ? { detectedTelnetPort } : {}),
    ...(detectedTelnetBanner ? { detectedTelnetBanner } : {}),
    error:
      originNotes.length > 0
        ? Array.from(new Set(originNotes)).join(' · ')
        : `HTTP/HTTPS পোর্ট রিচেবল নয়।`,
  };
}

/**
 * Parses common BDCOM, VSOL, C-Data, and HSGQ Telnet CLI output tables containing
 * PON port, ONU ID, MAC/SN, link status, optical dBm, and distance.
 * Supports merging separate auth-info lines and opm-diag optical/distance lines.
 */
export function parseTelnetOnuOutput(rawOutput: string, vendor: OltVendor): VsolOnuRecord[] {
  const lines = String(rawOutput || '').split(/\r?\n/);
  const rows: VsolOnuRecord[] = [];
  const byPortKey = new Map<string, VsolOnuRecord>();
  const seenKeys = new Set<string>();
  const nowIso = new Date().toISOString();

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || /^[-=]+$/.test(trimmed)) continue;

    // Extract PON/ONU identifier e.g. EPON0/1:1, GPON0/2:12, 0/1:3, PON1/1#4
    const portMatch =
      /\b((?:E?GPON|EPON|GPON|PON)\s*\d+\/\d+(?::\d+|\/\d+|\s+#?\d+)?)\b/i.exec(trimmed) ||
      /\b(\d+\/\d+:\d+)\b/.exec(trimmed);
    const macMatch =
      /\b([0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}|(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2})\b/i.exec(
        trimmed
      );
    const snMatch = !macMatch ? /\b([A-Z]{4}[0-9A-F]{8})\b/.exec(trimmed) : null;

    if (!portMatch && !macMatch && !snMatch) continue;

    const rawPort = portMatch ? portMatch[1].replace(/\s+/g, '') : `${vendor === 'BDCOM' ? 'EPON' : 'PON'}0/1`;
    let ponPort = rawPort;
    let onuId = String(rows.length + 1);
    const colonParts = /^(.+)[:#](\d+)$/.exec(rawPort);
    if (colonParts) {
      ponPort = colonParts[1];
      onuId = colonParts[2];
    } else if (/^\d+\/\d+$/.test(rawPort)) {
      ponPort = `${vendor === 'BDCOM' || vendor === 'VSOL' ? 'EPON' : 'PON'}${rawPort}`;
    } else if (/^(\d+\/\d+):(\d+)$/.test(rawPort)) {
      const m = /^(\d+\/\d+):(\d+)$/.exec(rawPort)!;
      ponPort = `${vendor === 'BDCOM' || vendor === 'VSOL' ? 'EPON' : 'PON'}${m[1]}`;
      onuId = m[2];
    }
    if (/^\d+\/\d+$/i.test(ponPort)) {
      ponPort = `${vendor === 'BDCOM' || vendor === 'VSOL' ? 'EPON' : 'PON'}${ponPort}`;
    }

    const dbmMatches = Array.from(trimmed.matchAll(/(-\d{1,2}(?:\.\d{1,2})?)\s*(?:dBm)?/gi))
      .map((m) => parseNullableNumber(m[1]))
      .filter((v): v is number => v !== null && v >= -45 && v <= 8);
    const validDbm = dbmMatches[0] ?? null;

    const distMatch = /\b(\d+(?:\.\d+)?)\s*(km|m)\b/i.exec(trimmed);
    let distanceMeters: number | null = distMatch ? parseNullableNumber(distMatch[1]) : null;
    if (distanceMeters !== null && distMatch && distMatch[2].toLowerCase() === 'km') {
      distanceMeters = Math.round(distanceMeters * 1000);
    }

    const portKey = `${ponPort.toUpperCase()}:${onuId}`;

    // Secondary diagnostic line (e.g. `show onu opm-diag all` with port + dBm/distance but no MAC)
    if (!macMatch && !snMatch) {
      const existing = colonParts ? byPortKey.get(portKey) : undefined;
      if (existing) {
        if (validDbm !== null && existing.onuRxDbm === null) {
          existing.onuRxDbm = validDbm;
        }
        if (dbmMatches.length > 1 && existing.oltRxDbm === null) {
          existing.oltRxDbm = dbmMatches[1];
        }
        if (distanceMeters !== null && existing.distanceMeters === null) {
          existing.distanceMeters = distanceMeters;
        }
      }
      continue;
    }

    const macOrSn = macMatch
      ? normalizeMacAddress(macMatch[1])
      : String(snMatch?.[1] || `ONU-${rows.length + 1}`).toUpperCase();
    const dedupKey = `${portKey}:${macOrSn}`;
    if (seenKeys.has(dedupKey)) {
      const existing = byPortKey.get(portKey);
      if (existing) {
        if (validDbm !== null && existing.onuRxDbm === null) existing.onuRxDbm = validDbm;
        if (distanceMeters !== null && existing.distanceMeters === null) existing.distanceMeters = distanceMeters;
      }
      continue;
    }
    seenKeys.add(dedupKey);

    let status: OnuLinkStatus = 'Online';
    if (/\blos\b|no\s*signal/i.test(trimmed)) status = 'LOS';
    else if (/dying|power[\s_-]*off|pff/i.test(trimmed)) status = 'DyingGasp';
    else if (/\b(?:offline|down|inactive|dereg|auth\s*fail)\b/i.test(trimmed)) status = 'Offline';

    const record: VsolOnuRecord = {
      id: `onu-tel-${ponPort}-${onuId}-${macOrSn}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
      ponPort,
      onuId,
      macOrSn,
      status,
      onuRxDbm: status === 'Online' || validDbm !== null ? validDbm : null,
      oltRxDbm: dbmMatches.length > 1 ? dbmMatches[1] : null,
      distanceMeters,
      powerStatus:
        status === 'Online'
          ? 'Power On'
          : status === 'DyingGasp'
            ? 'Power Off (DyingGasp)'
            : status === 'LOS'
              ? 'LOS (No Optical)'
              : 'Offline',
      lastUpdatedAt: nowIso,
    };

    rows.push(record);
    if (colonParts && !byPortKey.has(portKey)) {
      byPortKey.set(portKey, record);
    }
  }

  return rows;
}

function getVendorTelnetCommands(vendor: OltVendor): string[] {
  if (vendor === 'BDCOM') {
    return ['enable', 'terminal length 0', 'show epon onu-information', 'show epon optical-transceiver-diagnosis', 'quit'];
  }
  if (vendor === 'VSOL') {
    return [
      'enable',
      'configure terminal',
      'show onu auth-info all',
      'show onu opm-diag all',
      'show onu status all',
      'exit',
      'exit',
    ];
  }
  if (vendor === 'C-Data') {
    return ['enable', 'config', 'display ont info 0 all', 'quit'];
  }
  // HSGQ
  return ['enable', 'show onu info all', 'exit'];
}

export async function pollOltViaTelnetFallback(params: {
  host: string;
  port?: number;
  vendor: OltVendor;
  username: string;
  password: string;
}): Promise<{ ok: true; onus: VsolOnuRecord[]; portUsed: number } | { ok: false; reachable: boolean; error: string }> {
  const port = Number(params.port) || 23;
  const user = params.username.trim();
  if (!user) {
    return { ok: false, reachable: false, error: `Telnet :${port} ইউজারনেম দেওয়া নেই।` };
  }

  return new Promise((resolve) => {
    let settled = false;
    let connected = false;
    let userSent = false;
    let passAttempts = 0;
    let authed = false;
    let cmdIdx = 0;
    let acc = '';
    let recentTail = '';
    const cmds = getVendorTelnetCommands(params.vendor);
    const sock = net.createConnection({ host: params.host, port });

    const finish = (
      res: { ok: true; onus: VsolOnuRecord[]; portUsed: number } | { ok: false; reachable: boolean; error: string }
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(overallTimer);
      clearTimeout(idleTimer);
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      resolve(res);
    };

    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleCompleteCheck = (delayMs = 950) => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        const parsed = parseTelnetOnuOutput(acc, params.vendor);
        if (parsed.length > 0) {
          finish({ ok: true, onus: parsed, portUsed: port });
        } else if (authed && cmdIdx >= cmds.length) {
          finish({
            ok: false,
            reachable: true,
            error: `Telnet :${port} লগইন সফল হয়েছে, কিন্তু CLI আউটপুটে ONU টেবিল পাওয়া যায়নি।`,
          });
        }
      }, delayMs);
    };

    const overallTimer = setTimeout(() => {
      const parsed = parseTelnetOnuOutput(acc, params.vendor);
      if (parsed.length > 0) {
        finish({ ok: true, onus: parsed, portUsed: port });
      } else if (/(?:bad\s*username|bad\s*password|login\s*failed|authentication\s*failed|invalid\s*password)/i.test(acc)) {
        finish({
          ok: false,
          reachable: true,
          error: `Telnet :${port} লগইন ব্যর্থ — Web/Telnet ইউজারনেম বা পাসওয়ার্ড সঠিক নয়।`,
        });
      } else {
        finish({
          ok: false,
          reachable: connected,
          error: connected
            ? authed
              ? `Telnet :${port} সংযুক্ত হয়েছে, কিন্তু CLI থেকে ONU তালিকা পাওয়া যায়নি।`
              : `Telnet :${port} সংযুক্ত হয়েছে, কিন্তু লগইন প্রম্পট সম্পন্ন হয়নি।`
            : `Telnet Port :${port} টাইমআউট হয়েছে।`,
        });
      }
    }, 10500);

    const sendNextCommand = () => {
      if (settled || cmdIdx >= cmds.length) {
        scheduleCompleteCheck(700);
        return;
      }
      const nextCmd = cmds[cmdIdx];
      cmdIdx += 1;
      sock.write(`${nextCmd}\r\n`);
      scheduleCompleteCheck(1400);
    };

    sock.on('connect', () => {
      connected = true;
    });

    sock.on('error', (err) => {
      finish({
        ok: false,
        reachable: connected,
        error: `Telnet :${port} সংযোগ ব্যর্থ: ${err.message}`,
      });
    });

    sock.on('data', (chunk) => {
      const cleaned = stripTelnetIacBytes(chunk, (reply) => sock.write(reply));
      acc += cleaned;
      recentTail = (recentTail + cleaned).slice(-400);

      if (/(?:--more--|----\s*more\s*----|press\s+any\s+key)/i.test(recentTail)) {
        recentTail = '';
        sock.write(' ');
        scheduleCompleteCheck(1100);
        return;
      }

      if (
        !authed &&
        userSent &&
        passAttempts > 0 &&
        /(?:bad\s*username|bad\s*password|login\s*failed|authentication\s*failed)/i.test(recentTail)
      ) {
        finish({
          ok: false,
          reachable: true,
          error: `Telnet :${port} লগইন ব্যর্থ — Web/Telnet ইউজারনেম বা পাসওয়ার্ড সঠিক নয়।`,
        });
        return;
      }

      if (!userSent && /(?:username|login|user)\s*:/i.test(recentTail)) {
        userSent = true;
        recentTail = '';
        sock.write(`${user}\r\n`);
        return;
      }

      if (passAttempts < 2 && /password\s*:/i.test(recentTail)) {
        passAttempts += 1;
        recentTail = '';
        sock.write(`${params.password || ''}\r\n`);
        return;
      }

      // Advance CLI state machine once a real prompt (e.g. `epon-olt>` or `epon-olt#`) appears
      const hasPrompt = /(?:^|\r?\n)[^\r\n]{1,40}[>#]\s*$/.test(recentTail);
      if (hasPrompt) {
        authed = true;
        recentTail = '';
        if (cmdIdx < cmds.length) {
          sendNextCommand();
        } else {
          scheduleCompleteCheck(450);
        }
      } else if (authed && cmdIdx > 0) {
        scheduleCompleteCheck(1400);
      }
    });
  });
}
