import fs from 'node:fs';
import { getUploadsDir } from '@/lib/db';
import { resolveConfinedPath } from '@/lib/security/auth';
import { newId } from '@/lib/security/crypto';

export interface PinRenderInput {
  width: number;
  height: number;
  backgroundColor: string;
  accentColor: string;
  textColor: string;
  fontFamily: string;
  layoutType: string;
  headline: string;
  supportingText: string;
  ctaText: string;
  websiteLabel: string;
  brandName: string;
  kicker?: string;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapTextLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines.length > 0 ? lines : ['Untitled Pin'];
}

/**
 * Deterministically renders a high-resolution, crisp Pinterest pin SVG (default 1000x1500)
 * using real typographic layouts and brand design tokens. Works with zero paid image APIs.
 */
export function buildPinSvgMarkup(input: PinRenderInput): string {
  const w = Math.max(400, Math.min(2400, input.width || 1000));
  const h = Math.max(600, Math.min(3600, input.height || 1500));
  const bg = escapeXml(input.backgroundColor || '#FFFFFF');
  const accent = escapeXml(input.accentColor || '#C81E3A');
  const ink = escapeXml(input.textColor || '#0F172A');
  const font = escapeXml(input.fontFamily || 'Plus Jakarta Sans, system-ui, sans-serif');
  const kicker = escapeXml((input.kicker || 'PINTEREST GUIDE').toUpperCase().slice(0, 32));
  const websiteLabel = escapeXml((input.websiteLabel || 'pinpilot.ai').replace(/^https?:\/\//, '').slice(0, 42));
  const brandName = escapeXml((input.brandName || 'PinPilot Studio').slice(0, 28));
  const ctaText = escapeXml((input.ctaText || 'Read the full guide').slice(0, 36));

  const headlineLines = wrapTextLines(input.headline, 18, 4);
  const subLines = wrapTextLines(input.supportingText || '', 34, 3);

  const headlineSvg = headlineLines
    .map(
      (line, idx) =>
        `<text x="${w / 2}" y="${Math.round(h * 0.42) + idx * 82}" text-anchor="middle" font-family="${font}, system-ui, sans-serif" font-size="68" font-weight="800" fill="${ink}" letter-spacing="-1.5">${escapeXml(line)}</text>`,
    )
    .join('\n  ');

  const subSvg = subLines
    .map(
      (line, idx) =>
        `<text x="${w / 2}" y="${Math.round(h * 0.42) + headlineLines.length * 82 + 46 + idx * 42}" text-anchor="middle" font-family="${font}, system-ui, sans-serif" font-size="30" font-weight="400" fill="${ink}" opacity="0.78">${escapeXml(line)}</text>`,
    )
    .join('\n  ');

  if (input.layoutType === 'full_bleed_band') {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${bg}"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0.35"/>
    </linearGradient>
    <pattern id="grid" width="60" height="60" patternUnits="userSpaceOnUse">
      <path d="M 60 0 L 0 0 0 60" fill="none" stroke="${ink}" stroke-opacity="0.06" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bgGrad)"/>
  <rect width="${w}" height="${h}" fill="url(#grid)"/>
  <rect x="64" y="${Math.round(h * 0.24)}" width="${w - 128}" height="${Math.round(h * 0.56)}" rx="20" fill="${bg}" fill-opacity="0.94" stroke="${accent}" stroke-width="2"/>
  <rect x="${w / 2 - 120}" y="${Math.round(h * 0.29)}" width="240" height="6" rx="3" fill="${accent}"/>
  <text x="${w / 2}" y="${Math.round(h * 0.34)}" text-anchor="middle" font-family="${font}, system-ui, sans-serif" font-size="22" font-weight="700" fill="${accent}" letter-spacing="3">${kicker}</text>
  ${headlineSvg}
  ${subSvg}
  <rect x="${w / 2 - 220}" y="${Math.round(h * 0.71)}" width="440" height="76" rx="12" fill="${accent}"/>
  <text x="${w / 2}" y="${Math.round(h * 0.71) + 48}" text-anchor="middle" font-family="${font}, system-ui, sans-serif" font-size="26" font-weight="700" fill="#FFFFFF">${ctaText}</text>
  <text x="${w / 2}" y="${h - 72}" text-anchor="middle" font-family="${font}, system-ui, sans-serif" font-size="24" font-weight="600" fill="${ink}" opacity="0.85">${websiteLabel}</text>
</svg>`;
  }

  if (input.layoutType === 'minimal_frame') {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="${bg}"/>
  <rect x="52" y="52" width="${w - 104}" height="${h - 104}" fill="none" stroke="${ink}" stroke-opacity="0.18" stroke-width="2"/>
  <rect x="76" y="76" width="${w - 152}" height="${Math.round(h * 0.21)}" fill="${accent}" fill-opacity="0.1"/>
  <text x="${w / 2}" y="210" text-anchor="middle" font-family="${font}, system-ui, sans-serif" font-size="26" font-weight="700" fill="${accent}" letter-spacing="4">${brandName.toUpperCase()}</text>
  <text x="${w / 2}" y="264" text-anchor="middle" font-family="${font}, system-ui, sans-serif" font-size="20" font-weight="600" fill="${ink}" opacity="0.65" letter-spacing="2">${kicker}</text>
  ${headlineSvg}
  ${subSvg}
  <line x1="180" y1="${Math.round(h * 0.76)}" x2="${w - 180}" y2="${Math.round(h * 0.76)}" stroke="${accent}" stroke-width="3"/>
  <text x="${w / 2}" y="${Math.round(h * 0.82)}" text-anchor="middle" font-family="${font}, system-ui, sans-serif" font-size="28" font-weight="700" fill="${accent}">${ctaText}</text>
  <text x="${w / 2}" y="${h - 96}" text-anchor="middle" font-family="${font}, system-ui, sans-serif" font-size="22" font-weight="500" fill="${ink}" opacity="0.65">${websiteLabel}</text>
</svg>`;
  }

  // Default: editorial_split
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="topPanel" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${accent}"/>
      <stop offset="100%" stop-color="#0F172A"/>
    </linearGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="${bg}"/>
  <rect x="0" y="0" width="${w}" height="${Math.round(h * 0.28)}" fill="url(#topPanel)"/>
  <circle cx="${w - 120}" cy="120" r="180" fill="#FFFFFF" fill-opacity="0.06"/>
  <circle cx="110" cy="310" r="140" fill="#FFFFFF" fill-opacity="0.05"/>
  <text x="80" y="130" font-family="${font}, system-ui, sans-serif" font-size="28" font-weight="700" fill="#FFFFFF" letter-spacing="2">${brandName.toUpperCase()}</text>
  <text x="80" y="182" font-family="${font}, system-ui, sans-serif" font-size="22" font-weight="500" fill="#FFFFFF" opacity="0.82" letter-spacing="3">${kicker}</text>
  <rect x="80" y="${Math.round(h * 0.28) - 4}" width="180" height="8" fill="${accent}"/>
  ${headlineSvg}
  ${subSvg}
  <rect x="${w / 2 - 230}" y="${Math.round(h * 0.77)}" width="460" height="82" rx="10" fill="${accent}"/>
  <text x="${w / 2}" y="${Math.round(h * 0.77) + 51}" text-anchor="middle" font-family="${font}, system-ui, sans-serif" font-size="28" font-weight="700" fill="#FFFFFF">${ctaText}</text>
  <line x1="80" y1="${h - 130}" x2="${w - 80}" y2="${h - 130}" stroke="${ink}" stroke-opacity="0.12" stroke-width="2"/>
  <text x="${w / 2}" y="${h - 70}" text-anchor="middle" font-family="${font}, system-ui, sans-serif" font-size="24" font-weight="600" fill="${ink}" opacity="0.72">${websiteLabel}</text>
</svg>`;
}

export function renderAndSavePinTemplateAsset(input: PinRenderInput): {
  filename: string;
  storagePath: string;
  mimeType: string;
  width: number;
  height: number;
} {
  const svg = buildPinSvgMarkup(input);
  const filename = `${newId('pin')}.svg`;
  const uploadsDir = getUploadsDir();
  const safePath = resolveConfinedPath(uploadsDir, filename);
  fs.writeFileSync(safePath, svg, 'utf8');

  return {
    filename,
    storagePath: safePath,
    mimeType: 'image/svg+xml',
    width: input.width || 1000,
    height: input.height || 1500,
  };
}
