// src/lib/ops/format.ts — presentation helpers for the operator console.
// Pure functions only: no clock reads, no I/O, no randomness.

const MONEY_WHOLE = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const MONEY_CENTS = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Money always comes from PACKAGES or a stored price_cents. Never invented. */
export function formatMoney(cents: number): string {
  return cents % 100 === 0
    ? MONEY_WHOLE.format(cents / 100)
    : MONEY_CENTS.format(cents / 100);
}

const DATE_TIME = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

const DATE_ONLY = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** Always UTC so the server render and the client render agree exactly. */
export function formatDateTime(value: Date | string | null): string {
  const date = toDate(value);
  return date === null ? "—" : `${DATE_TIME.format(date)} UTC`;
}

export function formatDate(value: Date | string | null): string {
  const date = toDate(value);
  return date === null ? "—" : DATE_ONLY.format(date);
}

export function toDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function toIso(value: Date | string | null | undefined): string | null {
  const date = toDate(value);
  return date === null ? null : date.toISOString();
}

/** "2d 4h", "11h 20m", "6m". Sign is the caller's problem. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(Math.abs(ms) / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

/** numeric(5,2) arrives from postgres.js as a string. Never parse lossily. */
export function numericToNumber(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function pluralize(count: number, one: string, many: string): string {
  return count === 1 ? `${count} ${one}` : `${count} ${many}`;
}

export function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
}

/** Stable, human-readable host for a stored URL. Never throws. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const SLUG_UNSAFE = /[^a-z0-9]+/g;

export function slugify(value: string): string {
  return value.toLowerCase().replace(SLUG_UNSAFE, "-").replace(/^-|-$/g, "");
}
