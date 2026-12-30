import net from 'node:net';

const BLOCKED_HOSTNAMES = new Set(['localhost', 'metadata.google.internal', 'metadata.aws.internal']);

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
  if (lower.startsWith('fe80:')) return true; // link-local
  if (lower.startsWith('::ffff:')) return isPrivateIpv4(lower.slice(7));
  return false;
}

/**
 * Blocks SSRF attempts to loopback, RFC1918 private networks, link-local,
 * cloud metadata hosts, and non-HTTP(S) schemes on user-configured webhook URLs.
 */
export function isAllowedWebhookUrl(rawUrl: string, options?: { requireHttps?: boolean }): {
  allowed: boolean;
  reason?: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: 'Invalid URL format.' };
  }

  const allowedProtocols = options?.requireHttps ? ['https:'] : ['https:', 'http:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    return {
      allowed: false,
      reason: options?.requireHttps ? 'Webhook URL must use HTTPS.' : 'Webhook URL must use HTTP or HTTPS.',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    return { allowed: false, reason: 'Internal or loopback hostnames are blocked.' };
  }

  const ipVer = net.isIP(host);
  if (ipVer === 4 && isPrivateIpv4(host)) {
    return { allowed: false, reason: 'Private IPv4 webhook targets are blocked.' };
  }
  if (ipVer === 6 && isPrivateIpv6(host)) {
    return { allowed: false, reason: 'Private IPv6 webhook targets are blocked.' };
  }

  return { allowed: true };
}
