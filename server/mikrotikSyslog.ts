import crypto from 'crypto';
import dgram from 'dgram';
import type { MikrotikLiveLogItem, MikrotikSyslogTopic } from '../src/types/portal';

export interface ParsedSyslogEvent {
  item: MikrotikLiveLogItem;
  pppoeUser?: string;
  pppoeOnline?: boolean;
  remoteIp?: string;
}

const SYSLOG_SEVERITY_LEVEL: Record<number, MikrotikLiveLogItem['level']> = {
  0: 'critical',
  1: 'critical',
  2: 'critical',
  3: 'error',
  4: 'warning',
  5: 'info',
  6: 'info',
  7: 'info',
};

export function parseMikrotikSyslogPacket(
  rawPacket: string,
  remoteAddress = 'mikrotik'
): ParsedSyslogEvent {
  let body = String(rawPacket || '').trim();
  let level: MikrotikLiveLogItem['level'] = 'info';

  const priMatch = /^<(\d{1,3})>(.*)$/.exec(body);
  if (priMatch) {
    const pri = Number(priMatch[1]);
    const sev = pri % 8;
    level = SYSLOG_SEVERITY_LEVEL[sev] || 'info';
    body = priMatch[2].trim();
  }

  // Strip optional BSD timestamp/host prefix if present before topic tag
  let topic = 'system';
  const topicMatch = /^(?:[A-Z][a-z]{2}\s+\d+\s+\d{2}:\d{2}:\d{2}\s+\S+\s+)?([a-z0-9,._-]+):\s*(.+)$/i.exec(
    body
  );
  if (topicMatch) {
    topic = topicMatch[1].toLowerCase();
    body = topicMatch[2].trim();
  } else if (/pppoe/i.test(body)) {
    topic = 'pppoe,info';
  }

  if (topic.includes('critical') || /down|failed|disconnected/i.test(body)) {
    if (level === 'info') level = 'warning';
  }
  if (topic.includes('error')) level = 'error';

  let pppoeUser: string | undefined;
  let pppoeOnline: boolean | undefined;

  // Typical RouterOS PPPoE syslog messages:
  // "pppoe,ppp,info <pppoe-user1>: authenticated" / "user1 logged in, 10.20.1.5" / "user1 logged out"
  const loginMatch = /\b([a-zA-Z0-9_.-]+)\s+logged\s+in\b/i.exec(body);
  const logoutMatch = /\b([a-zA-Z0-9_.-]+)\s+logged\s+out\b/i.exec(body);
  const ifaceAngleMatch = /<pppoe-([^>]+)>:\s*(connected|authenticated|terminating|disconnected)/i.exec(
    body
  );

  if (loginMatch) {
    pppoeUser = loginMatch[1];
    pppoeOnline = true;
  } else if (logoutMatch) {
    pppoeUser = logoutMatch[1];
    pppoeOnline = false;
  } else if (ifaceAngleMatch) {
    pppoeUser = ifaceAngleMatch[1];
    pppoeOnline = /^(?:connected|authenticated)$/i.test(ifaceAngleMatch[2]);
  }

  return {
    item: {
      id: `sys-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      source: 'syslog',
      level,
      topic,
      message: body.slice(0, 400),
      ...(pppoeUser ? { username: pppoeUser } : {}),
      timestamp: new Date().toISOString(),
    },
    ...(pppoeUser ? { pppoeUser, pppoeOnline } : {}),
    remoteIp: remoteAddress,
  };
}

export function syslogMatchesTopics(
  eventTopic: string,
  allowedTopics: MikrotikSyslogTopic[]
): boolean {
  if (!Array.isArray(allowedTopics) || allowedTopics.length === 0) return true;
  const lower = eventTopic.toLowerCase();
  return allowedTopics.some((t) => lower.includes(t.toLowerCase()));
}

class SyslogReceiverManager {
  private socket: dgram.Socket | null = null;
  private listening = false;
  private boundPort: number | null = null;
  private lastError: string | null = null;

  getStatus() {
    return {
      listening: this.listening,
      port: this.boundPort,
      error: this.lastError,
    };
  }

  stop(): void {
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // ignore
      }
      this.socket = null;
    }
    this.listening = false;
    this.boundPort = null;
  }

  sync(params: {
    enabled: boolean;
    port: number;
    isServerless: boolean;
    onPacket: (parsed: ParsedSyslogEvent) => void;
  }): void {
    if (!params.enabled || params.isServerless) {
      this.stop();
      this.lastError = params.isServerless && params.enabled
        ? 'Serverless ক্লাউডে UDP Syslog সরাসরি লিসেন করা যায় না; লোকাল সার্ভার ব্যবহার করুন।'
        : null;
      return;
    }

    const targetPort = Number(params.port) || 514;
    if (this.socket && this.listening && this.boundPort === targetPort) {
      return;
    }

    this.stop();
    this.lastError = null;
    const sock = dgram.createSocket('udp4');
    this.socket = sock;

    sock.on('error', (err) => {
      this.listening = false;
      this.lastError =
        err instanceof Error
          ? `UDP Syslog পোর্ট ${targetPort} বাইন্ড করা যায়নি: ${err.message}`
          : `UDP Syslog পোর্ট ${targetPort} ত্রুটি।`;
      try {
        sock.close();
      } catch {
        // ignore
      }
      if (this.socket === sock) this.socket = null;
    });

    sock.on('message', (msg, rinfo) => {
      const parsed = parseMikrotikSyslogPacket(msg.toString('utf-8'), rinfo.address);
      params.onPacket(parsed);
    });

    sock.on('listening', () => {
      this.listening = true;
      this.boundPort = targetPort;
      this.lastError = null;
    });

    try {
      sock.bind(targetPort, '0.0.0.0');
    } catch (err) {
      this.listening = false;
      this.lastError =
        err instanceof Error ? `Syslog bind failed: ${err.message}` : 'Syslog bind failed';
    }
  }
}

export const mikrotikSyslogManager = new SyslogReceiverManager();
