// src/lib/ops/settings.ts — white-label brand settings, stored in the singleton
// `preflight.settings` row. These values are read by the report renderer; this
// module owns validation and defaults so a bad colour can never reach a report.
import "server-only";

import { eq } from "drizzle-orm";

import type { JsonValue } from "@/contracts/scanner";
import { db } from "@/db/client";
import { settings } from "@/db/schema";
import { checkTargetUrl, trimmedString } from "@/lib/ops/url";

export interface BrandSettings {
  readonly name: string;
  readonly tagline: string;
  readonly primaryColor: string;
  readonly accentColor: string;
  readonly logoUrl: string | null;
  readonly footerNote: string;
}

export interface WhitelabelSettings {
  readonly enabled: boolean;
  readonly reportHeading: string;
  readonly hidePreflightMark: boolean;
  readonly contactEmail: string | null;
}

export interface OpsSettings {
  readonly brand: BrandSettings;
  readonly whitelabel: WhitelabelSettings;
  readonly updatedAtIso: string | null;
}

export const DEFAULT_BRAND: BrandSettings = {
  name: "Preflight",
  tagline: "The 48-hour launch service for AI-built websites",
  primaryColor: "#1B4DFF",
  accentColor: "#06B6A4",
  logoUrl: null,
  footerNote:
    "Every finding on this report links to the evidence behind it. Anything we could not verify is marked unknown.",
};

export const DEFAULT_WHITELABEL: WhitelabelSettings = {
  enabled: false,
  reportHeading: "Launch readiness report",
  hidePreflightMark: false,
  contactEmail: null,
};

const HEX = /^#[0-9a-fA-F]{6}$/;

function readObject(value: JsonValue | null | undefined): Record<string, JsonValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, JsonValue>)
    : {};
}

function readString(source: Record<string, JsonValue>, key: string, fallback: string): string {
  const value = source[key];
  return typeof value === "string" && value.trim().length > 0 ? value : fallback;
}

function readBoolean(source: Record<string, JsonValue>, key: string, fallback: boolean): boolean {
  const value = source[key];
  return typeof value === "boolean" ? value : fallback;
}

function readColor(source: Record<string, JsonValue>, key: string, fallback: string): string {
  const value = source[key];
  return typeof value === "string" && HEX.test(value) ? value.toUpperCase() : fallback;
}

export async function getSettings(): Promise<OpsSettings> {
  const rows = await db.select().from(settings).where(eq(settings.id, true)).limit(1);
  const row = rows[0];
  const brand = readObject(row?.brand);
  const whitelabel = readObject(row?.whitelabel);

  return {
    brand: {
      name: readString(brand, "name", DEFAULT_BRAND.name),
      tagline: readString(brand, "tagline", DEFAULT_BRAND.tagline),
      primaryColor: readColor(brand, "primaryColor", DEFAULT_BRAND.primaryColor),
      accentColor: readColor(brand, "accentColor", DEFAULT_BRAND.accentColor),
      logoUrl:
        typeof brand["logoUrl"] === "string" && brand["logoUrl"].length > 0
          ? brand["logoUrl"]
          : null,
      footerNote: readString(brand, "footerNote", DEFAULT_BRAND.footerNote),
    },
    whitelabel: {
      enabled: readBoolean(whitelabel, "enabled", DEFAULT_WHITELABEL.enabled),
      reportHeading: readString(
        whitelabel,
        "reportHeading",
        DEFAULT_WHITELABEL.reportHeading,
      ),
      hidePreflightMark: readBoolean(
        whitelabel,
        "hidePreflightMark",
        DEFAULT_WHITELABEL.hidePreflightMark,
      ),
      contactEmail:
        typeof whitelabel["contactEmail"] === "string" &&
        whitelabel["contactEmail"].length > 0
          ? whitelabel["contactEmail"]
          : null,
    },
    updatedAtIso: row === undefined ? null : row.updatedAt.toISOString(),
  };
}

export interface SettingsResult {
  readonly ok: boolean;
  readonly message: string;
  readonly errors: readonly { readonly field: string; readonly message: string }[];
  readonly settings?: OpsSettings;
}

export async function saveSettings(
  body: Record<string, unknown>,
  now = new Date(),
): Promise<SettingsResult> {
  const errors: { field: string; message: string }[] = [];

  const name = trimmedString(body["name"], 60) ?? DEFAULT_BRAND.name;
  const tagline = trimmedString(body["tagline"], 140) ?? DEFAULT_BRAND.tagline;
  const footerNote = trimmedString(body["footerNote"], 400) ?? DEFAULT_BRAND.footerNote;
  const reportHeading =
    trimmedString(body["reportHeading"], 80) ?? DEFAULT_WHITELABEL.reportHeading;

  const primaryRaw = typeof body["primaryColor"] === "string" ? body["primaryColor"] : "";
  const accentRaw = typeof body["accentColor"] === "string" ? body["accentColor"] : "";
  if (!HEX.test(primaryRaw)) {
    errors.push({ field: "primaryColor", message: "Use a 6-digit hex colour, e.g. #1B4DFF." });
  }
  if (!HEX.test(accentRaw)) {
    errors.push({ field: "accentColor", message: "Use a 6-digit hex colour, e.g. #06B6A4." });
  }

  let logoUrl: string | null = null;
  const logoRaw = typeof body["logoUrl"] === "string" ? body["logoUrl"].trim() : "";
  if (logoRaw !== "") {
    const checked = checkTargetUrl(logoRaw);
    if (!checked.ok) {
      errors.push({ field: "logoUrl", message: `That logo URL is not usable: ${checked.reason}` });
    } else {
      logoUrl = checked.url;
    }
  }

  const contactRaw = typeof body["contactEmail"] === "string" ? body["contactEmail"].trim() : "";
  const contactEmail = contactRaw === "" ? null : contactRaw;
  if (contactEmail !== null && contactEmail.length > 254) {
    errors.push({ field: "contactEmail", message: "That contact address is too long." });
  }

  if (errors.length > 0) {
    return { ok: false, message: "Nothing was saved.", errors };
  }

  const brand: JsonValue = {
    name,
    tagline,
    primaryColor: primaryRaw.toUpperCase(),
    accentColor: accentRaw.toUpperCase(),
    logoUrl: logoUrl ?? "",
    footerNote,
  };
  const whitelabel: JsonValue = {
    enabled: body["enabled"] === true,
    reportHeading,
    hidePreflightMark: body["hidePreflightMark"] === true,
    contactEmail: contactEmail ?? "",
  };

  // Idempotent by construction: the settings row is a singleton keyed on `true`.
  await db
    .insert(settings)
    .values({ id: true, brand, whitelabel, updatedAt: now })
    .onConflictDoUpdate({
      target: settings.id,
      set: { brand, whitelabel, updatedAt: now },
    });

  return {
    ok: true,
    message: "Brand settings saved. New reports use them from now on.",
    errors: [],
    settings: await getSettings(),
  };
}
