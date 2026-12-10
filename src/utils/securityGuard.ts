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
    const key = e.key.toUpperCase();
    const ctrlOrMeta = e.ctrlKey || e.metaKey;
    const isF12 = e.key === 'F12';
    const isDevShortcut =
      ctrlOrMeta &&
      e.shiftKey &&
      (key === 'I' || key === 'J' || key === 'C' || key === 'K');
    const isMacDevShortcut =
      e.metaKey && e.altKey && (key === 'I' || key === 'J' || key === 'C' || key === 'U');
    const isViewSource = ctrlOrMeta && !e.shiftKey && key === 'U';

    if (isF12 || isDevShortcut || isMacDevShortcut || isViewSource) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
}
