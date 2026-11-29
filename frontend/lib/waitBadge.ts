/** Shared wait-badge colors and short labels for Discover / salon cards. */
import { t } from './i18n';

export type WaitBadge = 'green' | 'amber' | 'red' | 'grey';

export type WaitInfo = {
  badge?: WaitBadge | string | null;
  label?: string | null;
  wait_min?: number | null;
  wait_min_low?: number | null;
  wait_min_high?: number | null;
  people_ahead?: number | null;
  live_status?: string | null;
  accept_joins?: boolean | null;
  stale?: boolean | null;
  confidence?: string | null;
};

export const WAIT_BADGE_COLORS: Record<WaitBadge, { bg: string; fg: string; border: string }> = {
  green: { bg: '#D5E6D8', fg: '#1E2C26', border: '#A9C7B0' },
  amber: { bg: '#F4E0C8', fg: '#7A4A25', border: '#E0C09A' },
  red: { bg: '#F3D6D2', fg: '#9C4034', border: '#E0AFA8' },
  grey: { bg: '#E8E0D3', fg: '#5E5952', border: '#D5CBBC' },
};

export function asWaitBadge(value: unknown): WaitBadge {
  if (value === 'green' || value === 'amber' || value === 'red' || value === 'grey') return value;
  return 'grey';
}

/** Honest wait minutes: never surface "~0 min wait". */
function displayWaitMin(wait: WaitInfo): number | null {
  if (typeof wait.wait_min !== 'number') return null;
  // Zero (or negative) minutes is dishonest as "~0 min" — use ready / ahead copy.
  if (wait.wait_min <= 0) return null;
  return wait.wait_min;
}

/** Local short wait copy from numbers/status (API `label` stays English). */
export function shortWaitLabel(wait?: WaitInfo | null): string {
  if (!wait) return t('wait.unknown');
  if (wait.live_status === 'closed') return t('wait.closed');
  if (wait.live_status === 'busy') return t('wait.busy');
  if (wait.confidence === 'low' && wait.wait_min_low != null && wait.wait_min_high != null) {
    const low = Number(wait.wait_min_low);
    const high = Number(wait.wait_min_high);
    if (low <= 0 && high <= 0) {
      const ahead = typeof wait.people_ahead === 'number' ? wait.people_ahead : 0;
      if (ahead > 0) return t('wait.aheadOnly', { ahead });
      return t('wait.ready');
    }
    return t('wait.range', { low: wait.wait_min_low, high: wait.wait_min_high });
  }
  const ahead = typeof wait.people_ahead === 'number' ? wait.people_ahead : 0;
  const mins = displayWaitMin(wait);
  if (ahead > 0) return t('wait.aheadOnly', { ahead });
  if (mins != null) return t('wait.min', { n: mins });
  if (typeof wait.wait_min === 'number' && wait.wait_min <= 0) return t('wait.ready');
  return t('wait.unknown');
}

export function floatWaitLabel(wait?: WaitInfo | null, fallbackOpen?: string): string {
  if (!wait) return fallbackOpen || t('discover.explore');
  if (wait.live_status === 'closed') return t('wait.closed');
  if (wait.live_status === 'busy') return t('wait.busy');
  const ahead = typeof wait.people_ahead === 'number' ? wait.people_ahead : 0;
  const mins = displayWaitMin(wait);
  // Prefer people-ahead on Discover floats; skip "~0 min wait".
  if (ahead > 0) return t('wait.aheadOnly', { ahead });
  if (mins != null) return t('wait.min', { n: mins });
  if (typeof wait.wait_min === 'number' && wait.wait_min <= 0) return t('wait.ready');
  return shortWaitLabel(wait);
}

/** Join / busy / closed pill under salon status. */
export function joinWaitPill(wait?: WaitInfo | null): string {
  if (!wait) return t('wait.paused');
  if (wait.accept_joins) {
    const ahead = typeof wait.people_ahead === 'number' ? wait.people_ahead : 0;
    if (ahead > 0) return t('wait.joinLive', { ahead });
    return t('wait.joinLiveReady');
  }
  if (wait.live_status === 'busy') return t('wait.busyLater');
  if (wait.live_status === 'closed') return t('wait.closedLater');
  return t('wait.paused');
}
