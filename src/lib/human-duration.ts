/**
 * Formats a duration in milliseconds the way `kubectl get` does for the AGE
 * and DURATION columns (kubernetes/apimachinery `HumanDuration`), e.g.
 * `45s`, `5m30s`, `95m`, `5h12m`, `3d4h`, `30d`, `2y`.
 */
export function formatHumanDuration(ms: number): string {
  // A missing or unparseable timestamp gives NaN, which has no kubectl text.
  if (!Number.isFinite(ms)) return '<invalid>';
  const seconds = Math.trunc(ms / 1000);
  // Clocks differ a little, so up to one second in the future reads as now.
  if (seconds < -1) return '<invalid>';
  if (seconds < 0) return '0s';
  if (seconds < 120) return `${seconds}s`;

  const minutes = Math.floor(ms / 60_000);
  if (minutes < 10) {
    const s = Math.floor(ms / 1000) % 60;
    return s === 0 ? `${minutes}m` : `${minutes}m${s}s`;
  }
  if (minutes < 180) return `${minutes}m`;

  const hours = Math.floor(ms / 3_600_000);
  if (hours < 8) {
    const m = Math.floor(ms / 60_000) % 60;
    return m === 0 ? `${hours}h` : `${hours}h${m}m`;
  }
  if (hours < 48) return `${hours}h`;
  if (hours < 24 * 8) {
    const h = hours % 24;
    const days = Math.floor(hours / 24);
    return h === 0 ? `${days}d` : `${days}d${h}h`;
  }
  if (hours < 24 * 365 * 2) return `${Math.floor(hours / 24)}d`;
  if (hours < 24 * 365 * 8) return formatYears(Math.floor(hours / 24));
  return `${Math.floor(hours / 24 / 365)}y`;
}

/** Years and leftover days, dropping the days when they are zero. */
function formatYears(days: number): string {
  const years = Math.floor(days / 365);
  const remDays = days % 365;
  return remDays === 0 ? `${years}y` : `${years}y${remDays}d`;
}
