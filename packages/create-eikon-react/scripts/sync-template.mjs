// Copy ../template-react/ -> ./template/, normalizing files that npm publish would
// otherwise drop or that would confuse a consumer (renaming .gitignore /
// .env.example to placeholder names; copy-template.ts restores them at scaffold
// time).
//
// IMPORTANT: This script runs from raw `node` BEFORE tsup compiles the CLI, so
// it cannot import the TS source-of-truth at src/skip-list.ts. It uses the
// raw-Node mirror in ./template-copy-skip.mjs instead, which
// `src/__tests__/skip-list-parity.test.ts` keeps equal to
// `TEMPLATE_COPY_SKIP` — when adding/removing an entry, update BOTH.

import { cp, mkdir, rename, rm, stat } from 'node:fs/promises';
import { watch as fsWatch } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { TEMPLATE_COPY_SKIP_MIRROR as EXCLUDE } from './template-copy-skip.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SRC = path.resolve(__dirname, '..', '..', 'template-react');
const DEST = path.resolve(__dirname, '..', 'template');

const argv = process.argv.slice(2);
const WATCH = argv.includes('--watch');

async function syncOnce() {
  try {
    const st = await stat(SRC);
    if (!st.isDirectory()) throw new Error('not a directory');
  } catch {
    console.error(`[sync-template] source not found: ${SRC}`);
    process.exit(1);
  }

  await rm(DEST, { recursive: true, force: true });
  await mkdir(DEST, { recursive: true });

  // `fs.cp` with a filter is the fast path here: it's a single Node-level
  // recursive copy with concurrent IO, whereas the previous hand-rolled
  // version awaited each file in series. The filter sees absolute paths,
  // so we test the basename for exclusion.
  await cp(SRC, DEST, {
    recursive: true,
    filter: (source) => !EXCLUDE.has(path.basename(source)),
  });

  await renameIfExists(path.join(DEST, '.gitignore'), path.join(DEST, '_gitignore'));
  await renameIfExists(
    path.join(DEST, '.env.example'),
    path.join(DEST, '_env.example')
  );

  console.log(`[sync-template] synced ${SRC} -> ${DEST}`);
}

async function renameIfExists(from, to) {
  try {
    await rename(from, to);
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }
}

await syncOnce();

if (WATCH) {
  // Audit close-out (accepted-debt A.23): when invoked with `--watch`,
  // re-sync on every meaningful change to `template-react/`. Without
  // this, `pnpm dev` (which watches the CLI's TS source via tsup)
  // showed stale template content whenever a contributor edited the
  // source-of-truth template — they had to remember to run
  // `pnpm build` to refresh the bundled snapshot.
  //
  // 250ms debounce keeps the resync from firing during a series of
  // saves (IDE auto-save / format-on-save) and dampens the burst when
  // a directory is renamed (Node fires one event per affected file).
  let pending = null;
  const debounce = () => {
    if (pending) clearTimeout(pending);
    pending = setTimeout(() => {
      pending = null;
      syncOnce().catch((err) => {
        console.error('[sync-template] re-sync failed:', err);
      });
    }, 250);
  };

  // `fs.watch` with `recursive: true` is supported on macOS / Windows /
  // Linux 5.4+. Filtering inside the callback rather than at watch
  // time is fine — the cost is negligible compared to the cp itself.
  const watcher = fsWatch(SRC, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const top = filename.split(path.sep)[0] ?? '';
    if (EXCLUDE.has(top)) return;
    debounce();
  });

  console.log(`[sync-template] watching ${SRC} for changes`);

  const shutdown = () => {
    watcher.close();
    if (pending) clearTimeout(pending);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
