// src/components/report/badge-svg.ts
//
// The Launch Ready badge, as a self-contained SVG.
//
// The badge is published on someone else's site, so its semantics are carried
// in the image itself: what was verified, against which ruleset version, and on
// what date. A badge with no date is a claim with no expiry, and this product
// does not make those.
//
// There is exactly one passing variant and it is only ever produced for a scan
// that satisfies BADGE_REQUIREMENTS. Everything else renders the neutral
// "not verified" variant.

const WIDTH = 300;
const HEIGHT = 46;
const LEFT = 92;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

export interface BadgeSvgOptions {
  readonly verified: boolean;
  readonly score: number | null;
  readonly coverage: number | null;
  readonly rulesetSemver: string;
  readonly verifiedOn: string | null;
  readonly host: string;
}

export function renderBadgeSvg(options: BadgeSvgOptions): string {
  const fill = options.verified ? "#0e8a6a" : "#8a93a6";
  const headline = options.verified
    ? `Launch Ready ${options.score ?? "—"}/100`
    : "Not verified";
  const sub = options.verified
    ? `ruleset ${truncate(options.rulesetSemver, 12)} · ${options.verifiedOn ?? "date unknown"} · ${options.coverage ?? "—"}% coverage`
    : `${truncate(options.host, 24)} has not met the badge requirements`;

  const label = options.verified
    ? `Preflight: Launch Ready, ${options.score ?? "no"} out of 100 for ${options.host}, ruleset ${options.rulesetSemver}, verified ${options.verifiedOn ?? "date unknown"}.`
    : `Preflight: not verified. ${options.host} has not met the Launch Ready badge requirements.`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(label)}">
  <title>${escapeXml(label)}</title>
  <defs>
    <clipPath id="pf-badge-clip"><rect width="${WIDTH}" height="${HEIGHT}" rx="6"/></clipPath>
  </defs>
  <g clip-path="url(#pf-badge-clip)">
    <rect width="${LEFT}" height="${HEIGHT}" fill="#0b1220"/>
    <rect x="${LEFT}" width="${WIDTH - LEFT}" height="${HEIGHT}" fill="${fill}"/>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="none" stroke="rgba(11,18,32,0.25)" stroke-width="1" rx="6"/>
  </g>
  <g font-family="Inter, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif" text-rendering="geometricPrecision">
    <text x="${LEFT / 2}" y="21" fill="#ffffff" font-size="13" font-weight="700" text-anchor="middle">Preflight</text>
    <text x="${LEFT / 2}" y="35" fill="#8a93a6" font-size="8.5" text-anchor="middle">launch audit</text>
    <text x="${LEFT + 12}" y="20" fill="#ffffff" font-size="13" font-weight="600">${escapeXml(truncate(headline, 26))}</text>
    <text x="${LEFT + 12}" y="34" fill="rgba(255,255,255,0.88)" font-size="8.5">${escapeXml(truncate(sub, 46))}</text>
  </g>
</svg>
`;
}
