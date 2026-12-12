import { describe, expect, it } from 'vitest';

import {
  DEFAULT_INPUTS,
  InvalidInputError,
  normalizeInputs,
  normalizeQueryInputs,
} from '../build-inputs';
import { defaultState } from '../../src/lib/params-schema';

describe('normalizeInputs', () => {
  it('fills every missing axis from the schema defaults', () => {
    expect(normalizeInputs({})).toEqual(DEFAULT_INPUTS);
    const schema = defaultState();
    expect(DEFAULT_INPUTS.ui).toBe(schema.ui);
    expect(DEFAULT_INPUTS.supabase).toBe(schema.supabase);
  });

  it('accepts known enum values and boolean spellings', () => {
    const out = normalizeInputs({ ui: 'shadcn', supabase: 'true', pm: 'bun' });
    expect(out.ui).toBe('shadcn');
    expect(out.supabase).toBe(true);
    expect(out.pm).toBe('bun');
  });

  it.each([
    [{ ui: 'not-a-ui' }],
    [{ design: 'x"><script>' }],
    [{ supabase: 'maybe' }],
    [{ ui: 42 }],
  ])('rejects unknown values with a 400 (%j)', (body) => {
    expect(() => normalizeInputs(body)).toThrow(InvalidInputError);
    try {
      normalizeInputs(body);
    } catch (e) {
      expect((e as InvalidInputError).statusCode).toBe(400);
    }
  });

  it.each([[null], [[]], ['ui'], [7]])('rejects a non-object body (%j)', (body) => {
    expect(() => normalizeInputs(body)).toThrow(InvalidInputError);
  });
});

describe('normalizeQueryInputs', () => {
  it('reads the tuple from a query string', () => {
    const url = new URL(
      'http://x/api/files-tree?platform=mobile&supabase=true&ui=custom&layout=bottom-tabs'
    );
    expect(normalizeQueryInputs(url)).toEqual({
      ...DEFAULT_INPUTS,
      platform: 'mobile',
      supabase: true,
      ui: 'custom',
      layout: 'bottom-tabs',
    });
  });

  it('rejects an unknown query value', () => {
    const url = new URL('http://x/api/files-tree?ui=../../etc');
    expect(() => normalizeQueryInputs(url)).toThrow(InvalidInputError);
  });
});
