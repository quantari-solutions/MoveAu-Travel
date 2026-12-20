import { describe, expect, it } from 'vitest';
import { ConfigError, credentialPresence, loadConfig, paidApiAllowed } from '../src';

describe('loadConfig', () => {
  it('defaults to demo mode with every paid integration off', () => {
    const config = loadConfig({});
    expect(config.DATA_MODE).toBe('demo');
    expect(config.ENABLE_PAID_APIS).toBe(false);
    expect(config.ENABLE_SATELLITE_TASKING).toBe(false);
    expect(config.MONTHLY_API_BUDGET_AUD).toBe(0);
    expect(config.TFNSW_API_KEY).toBeNull();
  });

  it('treats blank secrets as absent', () => expect(loadConfig({ TFNSW_API_KEY: '   ' }).TFNSW_API_KEY).toBeNull());

  it('refuses demo data in production', () => {
    expect(() => loadConfig({ APP_ENV: 'production', ADMIN_API_TOKEN: 'x'.repeat(32) })).toThrow(ConfigError);
  });

  it('requires an admin token in production', () => {
    expect(() => loadConfig({ APP_ENV: 'production', DATA_MODE: 'live' })).toThrow(/ADMIN_API_TOKEN/);
  });

  it('rejects malformed budgets and limits', () => {
    expect(() => loadConfig({ MONTHLY_API_BUDGET_AUD: '-5' })).toThrow(ConfigError);
    expect(() => loadConfig({ TFNSW_DAILY_REQUEST_LIMIT: 'lots' })).toThrow(ConfigError);
  });
});

describe('paidApiAllowed', () => {
  it('needs the provider flag, the global switch and a budget', () => {
    expect(paidApiAllowed(loadConfig({}), true).allowed).toBe(false);
    expect(paidApiAllowed(loadConfig({ ENABLE_PAID_APIS: 'true' }), true).reason).toMatch(/budget/);
    expect(paidApiAllowed(loadConfig({ ENABLE_PAID_APIS: 'true', MONTHLY_API_BUDGET_AUD: '50' }), true).allowed).toBe(true);
    expect(paidApiAllowed(loadConfig({ ENABLE_PAID_APIS: 'true', MONTHLY_API_BUDGET_AUD: '50' }), false).allowed).toBe(false);
  });
});

describe('credentialPresence', () => {
  it('reports presence only, never values', () => {
    const presence = credentialPresence(loadConfig({ TFNSW_API_KEY: 'secret-value' }), ['TFNSW_API_KEY', 'TOMTOM_API_KEY']);
    expect(presence).toEqual({ TFNSW_API_KEY: true, TOMTOM_API_KEY: false });
    expect(JSON.stringify(presence)).not.toContain('secret-value');
  });
});
