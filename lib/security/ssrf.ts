import net from 'node:net';

export interface UrlValidationOptions {
  allowLocalOllama?: boolean;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  '0.0.0.0',
]);

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  // 0.0.0.0/8
  if (a === 0) return true;
  // 10.0.0.0/8
  if (a === 10) return true;
  // 100.64.0.0/10 (Carrier-grade NAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (Loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (Link-local / Cloud metadata)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16
  if (a === 192 && b === 168) return true;
  // 224.0.0.0/4 multicast and 240.0.0.0/4 reserved
  if (a >= 224) return true;
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::' || normalized === '0:0:0:0:0:0:0:1') {
    return true;
  }
  // IPv4-mapped IPv6 (both dotted ::ffff:127.0.0.1 and WHATWG hex ::ffff:7f00:1)
  if (normalized.startsWith('::ffff:')) {
    const rest = normalized.slice(7);
    if (net.isIPv4(rest)) return isPrivateIPv4(rest);
    const hexParts = rest.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo) && hi >= 0 && hi <= 0xffff && lo >= 0 && lo <= 0xffff) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateIPv4(ipv4);
      }
    }
    return true;
  }
  // Unique local fc00::/7
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
    return true;
  }
  // Link-local fe80::/10
  if (
    normalized.startsWith('fe8') ||
    normalized.startsWith('fe9') ||
    normalized.startsWith('fea') ||
    normalized.startsWith('feb')
  ) {
    return true;
  }
  return false;
}

/**
 * Validates that a user-supplied URL is safe for server-side outbound requests.
 * Blocks non-HTTP(S) schemes, cloud metadata endpoints, loopback, and private IP ranges.
 */
export function validateSafeOutboundUrl(
  rawUrl: string,
  options: UrlValidationOptions = {},
): { valid: boolean; url?: URL; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: 'Invalid URL format' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Only http:// and https:// URLs are permitted' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Embedded URL credentials are not permitted' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  // Opt-in local Ollama exception ONLY when explicitly enabled via server env
  const allowOllama =
    options.allowLocalOllama &&
    process.env['ALLOW_LOCAL_OLLAMA'] === 'true' &&
    (host === 'localhost' || host === '127.0.0.1') &&
    parsed.port === '11434';

  if (allowOllama) {
    return { valid: true, url: parsed };
  }

  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    return { valid: false, reason: `Blocked internal or loopback host: ${host}` };
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4 && isPrivateIPv4(host)) {
    return { valid: false, reason: `Blocked private or reserved IPv4 address: ${host}` };
  }
  if (ipVersion === 6 && isPrivateIPv6(host)) {
    return { valid: false, reason: `Blocked private or loopback IPv6 address: ${host}` };
  }

  return { valid: true, url: parsed };
}

export function assertSafeOutboundUrl(
  rawUrl: string,
  options: UrlValidationOptions = {},
): URL {
  const result = validateSafeOutboundUrl(rawUrl, options);
  if (!result.valid || !result.url) {
    throw new Error(result.reason || 'Blocked unsafe outbound URL');
  }
  return result.url;
}
