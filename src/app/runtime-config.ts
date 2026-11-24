import { environment } from '../environments/environment';

export interface RuntimeConfig {
  supabaseUrl: string;
  supabasePublishableKey: string;
}

const PLACEHOLDER_PREFIX = 'REPLACE_WITH_';

let resolvedConfig: RuntimeConfig | null = null;
let configError: string | null = null;

function isConfiguredValue(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !value.trim().startsWith(PLACEHOLDER_PREFIX);
}

export function isForbiddenSecretKey(key: string): boolean {
  const trimmed = key.trim();
  if (trimmed.startsWith('sb_secret_')) return true;
  if (trimmed.startsWith('eyJ')) {
    try {
      const parts = trimmed.split('.');
      if (parts.length === 3) {
        const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (payload?.role === 'service_role') return true;
      }
    } catch {
      // Ignore malformed JWT-like strings
    }
  }
  return false;
}

function isValidSupabaseUrl(url: string, requireHttps: boolean): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:') return true;
    if (!requireHttps && parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function validateRuntimeConfig(
  raw: unknown,
  fallback: RuntimeConfig,
  options: { requireConfig?: boolean; requireHttps?: boolean } = {},
): { config: RuntimeConfig | null; error: string | null } {
  const requireConfig = options.requireConfig ?? false;
  const requireHttps = options.requireHttps ?? false;
  const candidate = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;

  const url = candidate && isConfiguredValue(candidate['supabaseUrl'])
    ? candidate['supabaseUrl'].trim()
    : isConfiguredValue(fallback.supabaseUrl)
      ? fallback.supabaseUrl.trim()
      : '';

  const key = candidate && isConfiguredValue(candidate['supabasePublishableKey'])
    ? candidate['supabasePublishableKey'].trim()
    : isConfiguredValue(fallback.supabasePublishableKey)
      ? fallback.supabasePublishableKey.trim()
      : '';

  if (!url || !key) {
    return {
      config: requireConfig ? null : null,
      error: 'Store runtime configuration is missing. Provide /config/store.config.json with supabaseUrl and supabasePublishableKey.',
    };
  }

  if (isForbiddenSecretKey(key)) {
    return {
      config: null,
      error: 'Forbidden privileged key detected in frontend configuration. Use only a public/publishable key.',
    };
  }

  if (!isValidSupabaseUrl(url, requireHttps)) {
    return {
      config: null,
      error: requireHttps
        ? 'Invalid supabaseUrl in configuration: HTTPS is required in production.'
        : 'Invalid supabaseUrl in configuration.',
    };
  }

  return { config: { supabaseUrl: url, supabasePublishableKey: key }, error: null };
}

/**
 * Loads client-specific Supabase connection settings from `/config/store.config.json`
 * at runtime before Angular bootstraps.
 * In production, missing or invalid config fails closed instead of falling back to a dev DB.
 */
export async function loadRuntimeConfig(): Promise<RuntimeConfig | null> {
  const fallback: RuntimeConfig = {
    supabaseUrl: environment.supabaseUrl,
    supabasePublishableKey: environment.supabasePublishableKey,
  };
  let raw: unknown = null;
  try {
    const response = await fetch('/config/store.config.json', { cache: 'no-store' });
    if (response.ok) {
      raw = await response.json();
    }
  } catch {
    raw = null;
  }

  const result = validateRuntimeConfig(raw, fallback, {
    requireConfig: environment.production,
    requireHttps: environment.production,
  });
  resolvedConfig = result.config;
  configError = result.error;
  return resolvedConfig;
}

export function getRuntimeConfig(): RuntimeConfig {
  if (!resolvedConfig) {
    throw new Error(configError ?? 'Runtime configuration is not initialized.');
  }
  return resolvedConfig;
}

export function getRuntimeConfigError(): string | null {
  return configError;
}
