import net from 'net';
import type { OltVendor, OnuLinkStatus, VsolOnuRecord } from '../src/types/portal';
import { normalizeMacAddress, parseNullableNumber, parseVsolOltOnuPayload } from '../src/utils/network.js';

export function probeTcpPort(host: string, port: number, timeoutMs = 1800): Promise<boolean> {
  return new Promise((resolve) => {
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      resolve(false);
      return;
    }
    let settled = false;
    const sock = net.createConnection({ host, port });
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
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

export async function pollOltViaWebHttpFallback(params: {
  host: string;
  httpPort: number;
  vendor: OltVendor;
  username: string;
  password: string;
  customPath?: string;
}): Promise<{ ok: true; onus: VsolOnuRecord[]; matchedUrl: string } | { ok: false; reachable: boolean; error: string }> {
  const port = Number(params.httpPort) || 80;
  const scheme = port === 443 ? 'https' : 'http';
  const portSuffix =
    (scheme === 'http' && port !== 80) || (scheme === 'https' && port !== 443) ? `:${port}` : '';
  const origin = `${scheme}://${params.host}${portSuffix}`;

  const headers: Record<string, string> = {
    Accept: 'application/json, text/html, */*;q=0.8',
  };
  if (params.username || params.password) {
    headers.Authorization = `Basic ${Buffer.from(`${params.username}:${params.password}`).toString('base64')}`;
  }

  let anyReachable = false;
  let lastHttpStatus = 0;
  const paths = getVendorWebCandidatePaths(params.vendor, params.customPath);

  for (const p of paths) {
    const targetUrl = `${origin}${p}`;
    try {
      const res = await fetch(targetUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(2200),
      });
      anyReachable = true;
      lastHttpStatus = res.status;

      // Never follow redirects off-host to prevent SSRF; follow relative or same-host only once
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (loc) {
          try {
            const nextUrl = new URL(loc, origin);
            if (nextUrl.hostname === params.host) {
              const r2 = await fetch(nextUrl.toString(), {
                method: 'GET',
                headers,
                redirect: 'error',
                signal: AbortSignal.timeout(2200),
              });
              if (r2.ok) {
                const body2 = await r2.text();
                const parsed2 = parseVsolOltOnuPayload(body2);
                if (parsed2.length > 0) {
                  return { ok: true, onus: parsed2, matchedUrl: nextUrl.pathname };
                }
              }
            }
          } catch {
            // ignore bad redirect
          }
        }
        continue;
      }

      if (!res.ok) continue;
      const text = await res.text();
      if (!text || text.trim().length < 10) continue;
      const parsed = parseVsolOltOnuPayload(text);
      if (parsed.length > 0) {
        return { ok: true, onus: parsed, matchedUrl: p };
      }
    } catch {
      // Try next candidate endpoint
    }
  }

  return {
    ok: false,
    reachable: anyReachable,
    error: anyReachable
      ? `HTTP :${port} চালু আছে (Status ${lastHttpStatus || 'OK'}), তবে সরাসরি স্ট্যান্ডার্ড ONU JSON/HTML পাথ মেলেনি।`
      : `HTTP Port :${port} রিচেবল নয়।`,
  };
}

/**
 * Parses common BDCOM, VSOL, C-Data, and HSGQ Telnet CLI output tables containing
 * PON port, ONU ID, MAC/SN, link status, optical dBm, and distance.
 */
export function parseTelnetOnuOutput(rawOutput: string, vendor: OltVendor): VsolOnuRecord[] {
  const lines = String(rawOutput || '').split(/\r?\n/);
  const rows: VsolOnuRecord[] = [];
  const seen = new Set<string>();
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
    const snMatch = !macMatch ? /\b([A-Z]{4}[0-9A-F]{8}|[0-9A-F]{12,16})\b/.exec(trimmed) : null;

    if (!portMatch && !macMatch && !snMatch) continue;
    if (!macMatch && !snMatch) continue;

    const rawPort = portMatch ? portMatch[1].replace(/\s+/g, '') : `${vendor === 'BDCOM' ? 'EPON' : 'PON'}0/1`;
    let ponPort = rawPort;
    let onuId = String(rows.length + 1);
    const colonParts = /^(.+)[:#](\d+)$/.exec(rawPort);
    if (colonParts) {
      ponPort = colonParts[1];
      onuId = colonParts[2];
    }

    const macOrSn = macMatch
      ? normalizeMacAddress(macMatch[1])
      : String(snMatch?.[1] || `ONU-${rows.length + 1}`).toUpperCase();
    const dedupKey = `${ponPort}:${onuId}:${macOrSn}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    let status: OnuLinkStatus = 'Online';
    if (/\blos\b|no\s*signal/i.test(trimmed)) status = 'LOS';
    else if (/dying|power[\s_-]*off|pff/i.test(trimmed)) status = 'DyingGasp';
    else if (/\b(?:offline|down|inactive|dereg|auth\s*fail)\b/i.test(trimmed)) status = 'Offline';

    const dbmMatch = /(-\d{1,2}(?:\.\d{1,2})?)\s*(?:dBm)?/i.exec(trimmed);
    const dbmVal = dbmMatch ? parseNullableNumber(dbmMatch[1]) : null;
    const validDbm = dbmVal !== null && dbmVal >= -45 && dbmVal <= 8 ? dbmVal : null;

    const distMatch = /\b(\d+(?:\.\d+)?)\s*(km|m)\b/i.exec(trimmed);
    let distanceMeters: number | null = distMatch ? parseNullableNumber(distMatch[1]) : null;
    if (distanceMeters !== null && distMatch && distMatch[2].toLowerCase() === 'km') {
      distanceMeters = Math.round(distanceMeters * 1000);
    }

    rows.push({
      id: `onu-tel-${ponPort}-${onuId}-${macOrSn}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
      ponPort,
      onuId,
      macOrSn,
      status,
      onuRxDbm: status === 'Online' || validDbm !== null ? validDbm : null,
      oltRxDbm: null,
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
    });
  }

  return rows;
}

function getVendorTelnetCommands(vendor: OltVendor): string[] {
  if (vendor === 'BDCOM') {
    return ['enable', 'terminal length 0', 'show epon onu-information', 'show epon optical-transceiver-diagnosis', 'quit'];
  }
  if (vendor === 'VSOL') {
    return ['enable', 'terminal length 0', 'show onu auth-info all', 'show onu opm-diag all', 'exit'];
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
}): Promise<{ ok: true; onus: VsolOnuRecord[] } | { ok: false; reachable: boolean; error: string }> {
  const port = Number(params.port) || 23;
  const user = params.username.trim();
  if (!user) {
    return { ok: false, reachable: false, error: 'Telnet ইউজারনেম দেওয়া নেই।' };
  }

  return new Promise((resolve) => {
    let settled = false;
    let connected = false;
    let userSent = false;
    let passSent = false;
    let cmdsSent = false;
    let acc = '';
    const sock = net.createConnection({ host: params.host, port });

    const finish = (res: { ok: true; onus: VsolOnuRecord[] } | { ok: false; reachable: boolean; error: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      resolve(res);
    };

    const timer = setTimeout(() => {
      const parsed = parseTelnetOnuOutput(acc, params.vendor);
      if (parsed.length > 0) {
        finish({ ok: true, onus: parsed });
      } else {
        finish({
          ok: false,
          reachable: connected,
          error: connected
            ? 'Telnet :23 সংযুক্ত হয়েছে, কিন্তু CLI থেকে ONU তালিকা পাওয়া যায়নি।'
            : `Telnet Port :${port} টাইমআউট হয়েছে।`,
        });
      }
    }, 4200);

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
      // Strip Telnet IAC negotiation bytes minimally
      const cleaned = chunk.toString('utf8').replace(/\xff[\xf0-\xff].?/g, '');
      acc += cleaned;

      if (!userSent && /(?:username|login|user)\s*:/i.test(acc)) {
        userSent = true;
        sock.write(`${user}\r\n`);
        return;
      }
      if (!passSent && /password\s*:/i.test(acc)) {
        passSent = true;
        sock.write(`${params.password || ''}\r\n`);
        return;
      }
      if (!cmdsSent && (/[>#]\s*$/.test(acc) || passSent)) {
        cmdsSent = true;
        const cmds = getVendorTelnetCommands(params.vendor);
        for (let i = 0; i < cmds.length; i += 1) {
          setTimeout(() => {
            if (!settled) sock.write(`${cmds[i]}\r\n`);
          }, 220 * (i + 1));
        }
        setTimeout(() => {
          const parsed = parseTelnetOnuOutput(acc, params.vendor);
          if (parsed.length > 0) {
            finish({ ok: true, onus: parsed });
          } else {
            finish({
              ok: false,
              reachable: true,
              error: 'Telnet লগইন/কমান্ড থেকে কোনো ONU পাওয়া যায়নি।',
            });
          }
        }, 220 * (cmds.length + 2));
      }
    });
  });
}
