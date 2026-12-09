import type { NetworkNotificationEvent } from './networkNotifications';

export type OsNotificationPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export interface NotificationSupportStatus {
  supported: boolean;
  permission: OsNotificationPermission;
  isIOS: boolean;
  isStandalone: boolean;
  needsInstallForIOS: boolean;
}

export function getOsNotificationSupport(): NotificationSupportStatus {
  if (typeof window === 'undefined') {
    return {
      supported: false,
      permission: 'unsupported',
      isIOS: false,
      isStandalone: false,
      needsInstallForIOS: false,
    };
  }

  const ua = window.navigator.userAgent || '';
  const isIOS =
    /iphone|ipad|ipod/i.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  const nav = window.navigator as Navigator & { standalone?: boolean };
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;

  const supported = 'Notification' in window;
  const permission: OsNotificationPermission = supported
    ? (Notification.permission as OsNotificationPermission)
    : 'unsupported';

  return {
    supported,
    permission,
    isIOS,
    isStandalone,
    needsInstallForIOS: isIOS && !isStandalone,
  };
}

export async function requestOsNotificationPermission(): Promise<OsNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    return result as OsNotificationPermission;
  } catch {
    return (Notification.permission as OsNotificationPermission) || 'default';
  }
}

/**
 * Dispatches an OS-level notification on BOTH Windows (Chrome/Edge Action Center)
 * and Mobile (Android Chrome PWA / iOS 16.4+ Home Screen PWA via ServiceWorkerRegistration.showNotification).
 */
export async function showOsNotification(event: NetworkNotificationEvent): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
    body: event.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: event.id,
    renotify: true,
    requireInteraction: event.severity === 'critical',
    vibrate: event.severity === 'critical' ? [220, 90, 220] : [120],
    data: {
      url: '/#oltDashboard',
      eventId: event.id,
      type: event.type,
    },
  };

  // Prefer Service Worker registration.showNotification() — required for Android & iOS PWA,
  // and delivers rich clickable notifications on Windows Desktop too.
  try {
    if ('serviceWorker' in navigator) {
      const reg =
        (await navigator.serviceWorker.getRegistration()) || (await navigator.serviceWorker.ready);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(event.title, options);
        return true;
      }
    }
  } catch {
    // Fall back to direct window Notification constructor below (desktop browsers without active SW)
  }

  try {
    const notif = new Notification(event.title, {
      body: event.body,
      icon: '/pwa-192x192.png',
      tag: event.id,
    });
    notif.onclick = () => {
      window.focus();
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}

/**
 * Plays a lightweight crisp Web Audio alert chime (no external sound files required).
 */
export function playAlertChime(severity: 'critical' | 'warning' | 'success'): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = severity === 'critical' ? 'triangle' : 'sine';
    const now = ctx.currentTime;
    if (severity === 'critical') {
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.setValueAtTime(660, now + 0.14);
    } else if (severity === 'warning') {
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.setValueAtTime(740, now + 0.12);
    } else {
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.setValueAtTime(880, now + 0.11);
    }

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.34);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 500);
  } catch {
    // Ignore autoplay restriction errors
  }
}
