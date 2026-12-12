# Prohibition catalog (`PR-NNN`)

A single, `grep`-verifiable index of the project's hard "don't" rules. Each
entry has (a) a `❌` marker, (b) a backticked code pattern you can `rg` for, and
(c) a stable `PR-NNN` id so a regressing pull request can name the rule it broke.

This file is the *index*; the rules live (and are explained in context) inside
[`packages/template-react/.agent/rules/`](../packages/template-react/.agent/rules/).
Only the import-boundary rows (PR-001…PR-004, PR-012) have executable fences —
`packages/template-react/__tests__/structure/boundary-imports.test.ts` (Rules
1–6) plus `eslint.config.js`'s `import/no-restricted-paths` zones (PR-001…PR-003).
The library bans (PR-010/011/020/021/022) and the preview-site rows (PR-PV-*)
are grep-only: nothing fails CI if they regress, so run the patterns.

> **Why both prose rules and this catalog?** An AI agent that loads the `.agent`
> rules learns the *why*; an agent (or a CI grep) that only has this table can
> still self-check a diff mechanically. The prose and the catalog must agree —
> when you add a `❌` line to a rule file, add its `PR-NNN` row here too.

## How to check a working tree

Ripgrep (`rg`) with `-P` (PCRE2, needed for the look-ahead patterns):

```bash
rg -P "from ['\"]@/features/[^/'\"]+/(?!(?:index|routes)['\"])" packages/template-react/src   # PR-001
rg "from ['\"](redux|@reduxjs/toolkit|mobx|mobx-react|jotai|recoil)['\"]" packages/template-react/src # PR-010
rg "from ['\"]framer-motion['\"]" packages/template-react/src                              # PR-020
```

A clean tree returns **zero** matches for every pattern below.

## Catalog

| ID | Source rule | Pattern (`rg`) | Why it's forbidden |
| --- | --- | --- | --- |
| PR-001 | [00-architecture](../packages/template-react/.agent/rules/00-architecture.md) | `from ['"]@/features/[^/'"]+/(?!(?:index\|routes)['"])` | Cross-feature imports must go through the feature barrel, not a deep path. |
| PR-002 | [00-architecture](../packages/template-react/.agent/rules/00-architecture.md) | `from ['"]@/features/` *(inside `src/shared/`)* | `shared/` is leaf-level; it must not depend on `features/`. |
| PR-003 | [00-architecture](../packages/template-react/.agent/rules/00-architecture.md) | `from ['"]@/features/[^/'"]+/(?!(?:index\|routes)['"])` *(inside `src/app/`)* | The app shell consumes features only via their barrel or `routes`. |
| PR-004 | [00-architecture](../packages/template-react/.agent/rules/00-architecture.md) | `import\s+(?:[^'"]*from\s+)?['"]@/styles/` *(outside `src/main.tsx`)* | `styles/` is a side-effect import owned by the entrypoint alone. |
| PR-010 | [40-state-management](../packages/template-react/.agent/rules/40-state-management.md) | `from ['"](redux\|@reduxjs/toolkit\|mobx\|mobx-react\|jotai\|recoil)['"]` | No fourth state library — `useState` / Zustand / TanStack Query cover every case. |
| PR-011 | [40-state-management](../packages/template-react/.agent/rules/40-state-management.md) | `from ['"](axios\|got\|ky\|superagent)['"]` | Server data flows through `fetch` + TanStack Query / the service layer. |
| PR-012 | [40-state-management](../packages/template-react/.agent/rules/40-state-management.md) | `from ['"][^'"]*/store/` *(inside `features/*/components`, `features/*/pages` of data-layer features)* | Components see only the `selectors/` barrel + service facade, never the store. Enforced by `boundary-imports.test.ts` Rule 6. |
| PR-020 | [50-ui-axis](../packages/template-react/.agent/rules/50-ui-axis.md) | `from ['"]framer-motion['"]` | Use `motion` (the `motion/react` entrypoint) only. |
| PR-021 | [50-ui-axis](../packages/template-react/.agent/rules/50-ui-axis.md) | `from ['"](react-spring\|@react-spring/[^'"]+\|gsap)['"]` | A single animation library — `motion`. |
| PR-022 | [50-ui-axis](../packages/template-react/.agent/rules/50-ui-axis.md) | `from ['"](react-hot-toast\|react-toastify\|notistack)['"]` | Toasts go through `@/shared/ui/toaster` (Sonner). |

### preview-site (`PR-PV-NNN`)

Source: [packages/preview-site/.agent/rules/00-structure.md](../packages/preview-site/.agent/rules/00-structure.md).
Patterns are relative to `packages/preview-site/`.

| ID | Pattern (`rg`) | Why it's forbidden |
| --- | --- | --- |
| PR-PV-001 | `from ['"](?:\.\./)*server/` *(inside `src/`)* | Browser code must not import the Node strip/build engine. |
| PR-PV-002 | `from ['"]\.\./(?:shell\|landing)/` *(inside `src/lib/`)* | `lib` is leaf-level and must not depend on a UI module. |
| PR-PV-003 | `from ['"][^'"]*landing/` *(inside `src/shell/`)* | The playground shell must not reach back into the landing site. Current exceptions: `src/shell/main.tsx` (mounts `LandingPage`) and `src/shell/ParamsPanel.tsx` (`@/landing/theme/i18n`). |
| PR-PV-004 | `^\s*import\s.*(?:PlaygroundPage\|ChangelogPage)` *(in `src/landing/nav/route-loaders.ts`)* | Route bundles load only through `() => import(...)`. |
| PR-PV-005 | `^\s*import\s.*(?:PlaygroundPage\|ChangelogPage)` *(in `src/landing/nav/Nav.tsx`)* | The Nav references loaders only through `ROUTE_PREFETCH`. |

## Adding a rule

1. Add the `❌ PR-NNN: …` line to the relevant `.agent/rules/*.md` file (next
   free id; ids are never reused).
2. Add a row here.
3. Where practical, back it with an executable fence — extend an existing
   `__tests__/structure/*` scan or an `import/no-restricted-paths` zone — so the
   rule is enforced, not just documented.
