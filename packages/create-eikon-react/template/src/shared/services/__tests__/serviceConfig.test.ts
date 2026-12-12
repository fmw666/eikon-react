// @eikon:feature(supabase) file
/**
 * @file serviceConfig.test.ts
 * @description Pins how `serviceConfig.useMock` is derived from the env.
 * Missing Supabase env (or `VITE_USE_MOCK=true`) must select the Mock
 * backend; a complete Supabase env must select the real one. The whole
 * file is stripped with `--no-supabase`, where `useMock` is a constant.
 */

// =================================================================================================
// Imports
// =================================================================================================

// --- Third-party Libraries ---
import { afterEach, describe, expect, it, vi } from 'vitest';

// =================================================================================================
// Helpers
// =================================================================================================

async function loadUseMock(env: Record<string, string>): Promise<boolean> {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const { serviceConfig } = await import('../config/serviceConfig');
  return serviceConfig.useMock;
}

// =================================================================================================
// Tests
// =================================================================================================

describe('serviceConfig.useMock', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is true when the Supabase env vars are missing', async () => {
    expect(
      await loadUseMock({ VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' })
    ).toBe(true);
  });

  it('is true when only one Supabase env var is set', async () => {
    expect(
      await loadUseMock({
        VITE_SUPABASE_URL: 'https://example.supabase.co',
        VITE_SUPABASE_ANON_KEY: '',
      })
    ).toBe(true);
  });

  it('is false when the Supabase env is complete', async () => {
    expect(
      await loadUseMock({
        VITE_USE_MOCK: '',
        VITE_SUPABASE_URL: 'https://example.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'anon-key',
      })
    ).toBe(false);
  });

  it('is true when VITE_USE_MOCK=true even with a complete Supabase env', async () => {
    expect(
      await loadUseMock({
        VITE_USE_MOCK: 'true',
        VITE_SUPABASE_URL: 'https://example.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'anon-key',
      })
    ).toBe(true);
  });
});
