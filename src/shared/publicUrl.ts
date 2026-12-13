export function isAiStudioDevHost(hostOrUrl?: string | null): boolean {
  if (!hostOrUrl) return false;
  const raw = hostOrUrl.trim();
  if (!raw) return false;
  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return /^ais-dev-/i.test(parsed.hostname);
  } catch {
    return /^ais-dev-/i.test(raw);
  }
}

export function isLocalHost(hostOrUrl?: string | null): boolean {
  if (!hostOrUrl) return false;
  const raw = hostOrUrl.trim();
  if (!raw) return false;
  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function normalizeOrigin(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function toPublicOrigin(raw?: string | null): string {
  const origin = normalizeOrigin(raw);
  if (!origin) return '';
  try {
    const parsed = new URL(origin);
    if (/^ais-dev-/i.test(parsed.hostname)) {
      parsed.hostname = parsed.hostname.replace(/^ais-dev-/i, 'ais-pre-');
    }
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return origin;
  }
}

export interface ResolvePublicOriginOptions {
  configuredPortalUrl?: string | null;
  envPublicUrl?: string | null;
  serverPublicUrl?: string | null;
  currentOrigin?: string | null;
}

export function resolvePublicPortalOrigin(opts: ResolvePublicOriginOptions): string {
  const configured = toPublicOrigin(opts.configuredPortalUrl);
  if (configured) return configured;

  const envPub = toPublicOrigin(opts.envPublicUrl);
  if (envPub) return envPub;

  const currentNorm = normalizeOrigin(opts.currentOrigin);
  if (currentNorm && !isAiStudioDevHost(currentNorm) && !isLocalHost(currentNorm)) {
    return currentNorm;
  }

  const serverNorm = normalizeOrigin(opts.serverPublicUrl);
  if (serverNorm && !isAiStudioDevHost(serverNorm) && !isLocalHost(serverNorm)) {
    return serverNorm;
  }

  if (currentNorm && isAiStudioDevHost(currentNorm)) {
    return toPublicOrigin(currentNorm);
  }

  const serverConverted = toPublicOrigin(opts.serverPublicUrl);
  if (serverConverted) return serverConverted;

  return toPublicOrigin(currentNorm) || currentNorm || '';
}

export function buildPublicPortalUrl(
  pathOrUrl: string,
  opts: ResolvePublicOriginOptions
): string {
  const raw = (pathOrUrl ?? '').trim();
  if (!raw) return '';
  const publicOrigin = resolvePublicPortalOrigin(opts);

  if (raw.startsWith('/')) {
    return publicOrigin ? `${publicOrigin}${raw}` : raw;
  }

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return raw;
    if (isAiStudioDevHost(parsed.origin)) {
      const targetOrigin =
        resolvePublicPortalOrigin({ ...opts, currentOrigin: parsed.origin }) ||
        toPublicOrigin(parsed.origin);
      return targetOrigin ? `${targetOrigin}${parsed.pathname}${parsed.search}${parsed.hash}` : raw;
    }
    return parsed.toString();
  } catch {
    return raw;
  }
}
