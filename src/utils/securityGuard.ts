const SENSITIVE_LOCAL_STORAGE_KEYS = [
  'speednet_network_notif_events',
  'speednet_seen_broadcast_ids_v1',
];

export function clearSensitiveLocalCaches(): void {
  try {
    for (const key of SENSITIVE_LOCAL_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

let guardInstalled = false;

export interface SecurityKeyEventLike {
  key?: unknown;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

export function shouldBlockSecurityKeyEvent(e: SecurityKeyEventLike | null | undefined): boolean {
  if (!e || typeof e.key !== 'string') {
    return false;
  }

  const key = e.key.toUpperCase();
  const ctrlOrMeta = Boolean(e.ctrlKey || e.metaKey);
  const isF12 = key === 'F12';
  const isDevShortcut =
    ctrlOrMeta &&
    Boolean(e.shiftKey) &&
    (key === 'I' || key === 'J' || key === 'C' || key === 'K');
  const isMacDevShortcut =
    Boolean(e.metaKey) &&
    Boolean(e.altKey) &&
    (key === 'I' || key === 'J' || key === 'C' || key === 'U');
  const isViewSource = ctrlOrMeta && !e.shiftKey && key === 'U';

  return isF12 || isDevShortcut || isMacDevShortcut || isViewSource;
}

/**
 * Installs client-side DevTools / View-Source inspection deterrents while
 * preserving normal copy/paste inside input fields and textareas.
 */
export function installClientSecurityGuard(): void {
  if (guardInstalled || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  guardInstalled = true;

  document.addEventListener('contextmenu', (e) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }
    e.preventDefault();
  });

  document.addEventListener('keydown', (e) => {
    if (shouldBlockSecurityKeyEvent(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
}
