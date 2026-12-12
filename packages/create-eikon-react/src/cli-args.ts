/**
 * @file cli-args.ts
 * @description argv parsing for the `create-eikon-react` CLI. Owns the
 * `ParsedArgs` shape, the flag grammar (boolean flags + `--pm` +
 * `--<axis>` variant flags), and the "unknown flag → did you mean"
 * suggestion path. Kept as an internal sibling of `index.ts`; the entry
 * file imports `parseArgs` + `ParsedArgs` and is otherwise unchanged.
 *
 * The variant axes are mirrored here as a string-literal union; the
 * canonical value tables (`VARIANT_CHOICES` / `PLATFORM_OVERRIDES`) stay
 * inline in `index.ts` because the CLI ↔ schema parity test parses them
 * textually from that file.
 */

import kleur from 'kleur';

export type VariantAxis = 'platform' | 'design' | 'layout' | 'ui' | 'toastPosition';
export type PlatformValue = 'web' | 'desktop' | 'mobile';

export const VARIANT_FLAG_ALIASES: Record<VariantAxis, readonly string[]> = {
  platform: ['platform'],
  design: ['design'],
  layout: ['layout'],
  ui: ['ui'],
  toastPosition: ['toastPosition', 'toast-position'],
};

const VARIANT_AXES = Object.keys(VARIANT_FLAG_ALIASES) as VariantAxis[];

const PACKAGE_MANAGERS = ['pnpm', 'npm', 'bun'] as const;
type PackageManagerFlag = (typeof PACKAGE_MANAGERS)[number];

function isPackageManager(v: string | undefined): v is PackageManagerFlag {
  return (PACKAGE_MANAGERS as readonly string[]).includes(v ?? '');
}

export interface ParsedArgs {
  name?: string;
  yes: boolean;
  /** `--help` / `-h`: print usage and exit (handled by the entry file). */
  help?: boolean;
  supabase?: boolean;
  install?: boolean;
  git?: boolean;
  pm?: PackageManagerFlag;
  variants?: Partial<Record<VariantAxis, string>>;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = { yes: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '-y' || a === '--yes') out.yes = true;
    else if (a === '-h' || a === '--help') out.help = true;
    else if (a === '--supabase') out.supabase = true;
    else if (a === '--no-supabase') out.supabase = false;
    else if (a === '--install') out.install = true;
    else if (a === '--no-install') out.install = false;
    else if (a === '--git') out.git = true;
    else if (a === '--no-git') out.git = false;
    else if (a === '--pm' || a.startsWith('--pm=')) {
      // An unsupported value used to be dropped silently (and `--pm yarn`
      // still swallowed `yarn`), so the user got pnpm without being told.
      const v = a === '--pm' ? argv[++i] : a.slice('--pm='.length);
      if (!isPackageManager(v)) {
        failUsage(
          `Invalid --pm value: ${v === undefined ? '(missing)' : v}. ` +
            `Expected one of: ${PACKAGE_MANAGERS.join(', ')}.`
        );
      }
      out.pm = v;
    } else if (a.startsWith('-')) {
      const consumed = tryParseVariant(a, argv, i, out);
      if (consumed === 0) reportUnknownFlag(a);
      // Skip the value token only when one was actually consumed; otherwise
      // `--design --layout sidebar` skipped `--layout` and made `sidebar`
      // the project name.
      i += consumed - 1;
    } else if (out.name === undefined) {
      out.name = a;
    } else {
      // e.g. `create-eikon-react my app` — the second word used to be
      // dropped silently and the project scaffolded as `my`.
      failUsage(
        `Unexpected extra argument: ${a}. ` +
          `The project name is a single argument (got "${out.name}" already).`
      );
    }
  }
  return out;
}

/**
 * Usage text for `--help`. Variant value lists are passed in by the entry
 * file, which owns the canonical `VARIANT_CHOICES` table.
 */
export function formatHelp(
  choices: Readonly<Record<VariantAxis, readonly string[]>>
): string {
  const variantLines = VARIANT_AXES.map((axis) => {
    const flag = `--${VARIANT_FLAG_ALIASES[axis].at(-1)!} <value>`;
    return `  ${flag.padEnd(28)}${choices[axis].join(', ')}`;
  });
  return [
    'Usage: create-eikon-react [project-name | .] [options]',
    '',
    'Options:',
    `  ${'-y, --yes'.padEnd(28)}Accept defaults for every unanswered prompt`,
    `  ${'--supabase, --no-supabase'.padEnd(28)}Include the Supabase client scaffold (default: off)`,
    `  ${`--pm <${PACKAGE_MANAGERS.join('|')}>`.padEnd(28)}Package manager (default: pnpm)`,
    `  ${'--install, --no-install'.padEnd(28)}Install dependencies after scaffolding (default: on)`,
    `  ${'--git, --no-git'.padEnd(28)}Initialise a git repository (default: on)`,
    `  ${'-h, --help'.padEnd(28)}Show this help`,
    '',
    'Variants:',
    ...variantLines,
  ].join('\n');
}

function failUsage(message: string): never {
  console.error(kleur.red(message));
  console.error(`Run ${kleur.cyan('create-eikon-react --help')} to see all flags.`);
  process.exit(1);
}

/**
 * Every long-form flag the CLI recognises. Used to suggest a "did you
 * mean" candidate when the user typo's a flag name. Variant flags come
 * straight from `VARIANT_FLAG_ALIASES` so a future axis automatically
 * lands in the suggestion set without a second touch-point here.
 */
function knownFlags(): readonly string[] {
  const variantFlags: string[] = [];
  for (const axis of VARIANT_AXES) {
    for (const alias of VARIANT_FLAG_ALIASES[axis]) {
      variantFlags.push(`--${alias}`);
    }
  }
  return [
    '--yes',
    '-y',
    '--help',
    '-h',
    '--supabase',
    '--no-supabase',
    '--install',
    '--no-install',
    '--git',
    '--no-git',
    '--pm',
    ...variantFlags,
  ];
}

/**
 * Print a clear "Unknown flag: --x. Did you mean --y?" and exit non-zero.
 * The previous behaviour silently ignored typos, which meant
 * `create-eikon-react my-app --platfrom=mobile` ran as `web` with no
 * indication anything had gone wrong — the user thought they'd asked
 * for mobile and didn't notice until much later.
 */
function reportUnknownFlag(typed: string): never {
  const flagOnly = typed.split('=')[0]!;
  const candidates = knownFlags();
  let best: { flag: string; dist: number } | null = null;
  for (const cand of candidates) {
    const d = levenshtein(flagOnly, cand);
    if (best === null || d < best.dist) best = { flag: cand, dist: d };
  }
  console.error(kleur.red(`Unknown flag: ${flagOnly}`));
  if (best && best.dist <= Math.max(2, Math.floor(flagOnly.length / 3))) {
    console.error(`Did you mean ${kleur.cyan(best.flag)}?`);
  }
  console.error(`Run ${kleur.cyan('create-eikon-react --help')} to see all flags.`);
  process.exit(1);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j]!;
  }
  return prev[b.length]!;
}

/**
 * Parse one of the variant flags (`--design / --layout / --ui`) in either
 * `--flag value` or `--flag=value` form. Returns how many argv tokens it
 * consumed: 0 when the token is not a variant flag, 1 for `--flag=value`,
 * 2 for `--flag value`.
 *
 * Records the typed value even when it isn't a valid choice, so
 * `resolveVariants` can produce a single, descriptive warning naming the
 * value, the axis, and the chosen default — visible in `--yes` mode
 * where there's no interactive re-prompt to soften the failure. A missing
 * value (end of argv, `--flag=`, or another flag next, e.g. `--ui
 * --design`) is a usage error.
 */
function tryParseVariant(
  token: string,
  argv: string[],
  i: number,
  out: ParsedArgs
): number {
  for (const axis of VARIANT_AXES) {
    for (const alias of VARIANT_FLAG_ALIASES[axis]) {
      const longFlag = `--${alias}`;
      let value: string | undefined;
      let consumed: number;
      if (token === longFlag) {
        value = argv[i + 1];
        consumed = 2;
      } else if (token.startsWith(`${longFlag}=`)) {
        value = token.slice(longFlag.length + 1);
        consumed = 1;
      } else {
        continue;
      }
      if (value === undefined || value === '' || value.startsWith('-')) {
        failUsage(`Missing value for ${longFlag}.`);
      }
      out.variants ??= {};
      out.variants[axis] = value;
      return consumed;
    }
  }
  return 0;
}
