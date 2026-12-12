/**
 * @file build-inputs.ts
 * @description Request normalization for every endpoint that takes the
 * playground parameter tuple: the `/api/build` JSON body and the
 * `/api/files-tree` / `/api/file-content` query strings. Each value is
 * validated against `src/lib/params-schema.ts` (the single source of
 * truth for accepted values) so an unknown value is rejected at the edge
 * with a 400 instead of flowing into the build hash / strip pipeline.
 *
 * Why it matters: `ui` is part of the build hash, so without this
 * validation every distinct junk `ui` string minted a fresh cache key and
 * a full template copy on disk before `applyUiSnapshot` finally threw.
 */

import {
  coerceValue,
  defaultState,
  getParam,
} from '../src/lib/params-schema';

import { type BuildInputs } from './hash';

type Axis = keyof BuildInputs;

const AXES: readonly Axis[] = [
  'platform',
  'supabase',
  'pm',
  'design',
  'layout',
  'ui',
  'toastPosition',
];

const SCHEMA_DEFAULTS = defaultState();

/**
 * Schema defaults, used for pre-warming and for filling in missing keys
 * on incoming requests. Derived from `params-schema.ts` so the server
 * cannot drift from what the shell considers the default combo.
 */
export const DEFAULT_INPUTS: BuildInputs = {
  platform: String(SCHEMA_DEFAULTS.platform),
  supabase: SCHEMA_DEFAULTS.supabase === true,
  pm: String(SCHEMA_DEFAULTS.pm),
  design: String(SCHEMA_DEFAULTS.design),
  layout: String(SCHEMA_DEFAULTS.layout),
  ui: String(SCHEMA_DEFAULTS.ui),
  toastPosition: String(SCHEMA_DEFAULTS.toastPosition),
};

/** A client-side input error; `sendServerError` maps it to a 400. */
export class InvalidInputError extends Error {
  readonly statusCode = 400;
}

export type BuildRequestBody = Partial<Record<Axis, unknown>>;

function readAxis<A extends Axis>(axis: A, raw: unknown): BuildInputs[A] {
  if (raw === undefined || raw === null || raw === '') {
    return DEFAULT_INPUTS[axis];
  }
  const def = getParam(axis);
  const value = def ? coerceValue(def, raw) : undefined;
  if (value === undefined) {
    throw new InvalidInputError(`invalid value for "${axis}"`);
  }
  return value as BuildInputs[A];
}

/**
 * Coerce a loosely-typed parameter record (JSON body or query string)
 * into a fully-populated `BuildInputs`. Missing axes fall back to
 * `DEFAULT_INPUTS`; present-but-unknown values throw `InvalidInputError`.
 */
export function normalizeInputs(body: unknown): BuildInputs {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new InvalidInputError('request body must be a JSON object');
  }
  const record = body as BuildRequestBody;
  const out = {} as Record<Axis, unknown>;
  for (const axis of AXES) out[axis] = readAxis(axis, record[axis]);
  return out as unknown as BuildInputs;
}

/** Same as {@link normalizeInputs}, reading the tuple from a URL query. */
export function normalizeQueryInputs(url: URL): BuildInputs {
  const body: BuildRequestBody = {};
  for (const axis of AXES) body[axis] = url.searchParams.get(axis);
  return normalizeInputs(body);
}
