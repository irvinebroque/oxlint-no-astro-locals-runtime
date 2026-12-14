# oxlint-no-astro-locals-runtime

An Oxlint JS plugin that disallows legacy Astro `locals.runtime` accesses in favor of importing `env` directly from `cloudflare:workers`, with safe `--fix` support.

## The Problem

Earlier versions of `@astrojs/cloudflare` exposed Cloudflare Worker bindings, `ctx`, and `cf` via `context.locals.runtime` (such as `context.locals.runtime.env.DB`). Modern Cloudflare Workers and Astro's Cloudflare adapter instead expose Worker bindings through the standard `cloudflare:workers` virtual module (`import { env } from 'cloudflare:workers'`).

Continuing to depend on `locals.runtime` causes concrete production and migration failures:

- **Runtime `TypeError` after adapter upgrades:** Newer versions of `@astrojs/cloudflare` remove or stop populating `locals.runtime`, causing middleware and helpers that read `context.locals.runtime.env` to crash at request time.
- **Hidden middleware coupling:** Passing `context.locals.runtime` through helpers ties domain logic to Astro's request context instead of standard Workers module imports, making code harder to reuse across Workers, queues, scheduled handlers, and tests.
- **Incomplete migrations:** Computed property accesses (`ctx['locals']?.['runtime']`) and destructured `{ locals }` references are easy to miss with plain text search during an upgrade.

## Problematic Code

The rule flags any property access to `.runtime` on `locals` or `*.locals`, including computed and optional-chained forms:

```ts
import { defineMiddleware } from 'astro:middleware';

export const onRequest = defineMiddleware((context, next) => {
  // Direct access on context.locals.runtime
  const db = context.locals.runtime.env.DB;

  // Accessing other legacy runtime properties (requires manual migration)
  const country = context.locals.runtime.cf?.country;

  // Computed or optional-chained access
  const runtime = context['locals']?.['runtime'];

  return next();
});

// Destructured locals parameter
export function readBinding({ locals }: APIContext) {
  return locals.runtime.env.KV;
}
```

## Safe Alternatives

Import `env` directly from `cloudflare:workers`:

```ts
import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';

export const onRequest = defineMiddleware((context, next) => {
  context.locals.db = env.DB;
  return next();
});
```

### Autofix (`--fix`)

The rule supports `oxlint --fix` and conservatively rewrites `context.locals.runtime.env` to the locally imported `env` identifier (preserving import aliases and trailing property accesses like `.DB`) **only** when all of the following safety guarantees hold:

- The expression is a non-optional, non-computed read of `<ctx>.locals.runtime.env` (or chained properties off `.env`) with no interior comments.
- The expression appears in a pure read position (`return`, variable initializer, function call argument, or concise arrow body)—assignments such as `ctx.locals.runtime.env.KEY = value` are left for manual review.
- `<ctx>` is the immutable first parameter of a callback passed directly to `defineMiddleware` imported as a value from `astro:middleware`.
- `env` is imported as a value from `cloudflare:workers` and is not shadowed at the access site.

For example, running `oxlint --fix` transforms:

```ts
import { defineMiddleware } from 'astro:middleware';
import { env as bindings } from 'cloudflare:workers';

export const onRequest = defineMiddleware((context) => {
  return context.locals.runtime.env.DB;
});
```

into:

```ts
import { defineMiddleware } from 'astro:middleware';
import { env as bindings } from 'cloudflare:workers';

export const onRequest = defineMiddleware((context) => {
  return bindings.DB;
});
```

## Usage

Install the plugin alongside Oxlint:

```sh
npm install -D oxlint oxlint-no-astro-locals-runtime
```

Configure `.oxlintrc.json`:

```json
{
  "jsPlugins": ["oxlint-no-astro-locals-runtime"],
  "rules": {
    "oxlint-no-astro-locals-runtime/no-astro-locals-runtime": "error"
  }
}
```

Or scope it specifically to middleware and server files using `overrides`:

```json
{
  "jsPlugins": ["oxlint-no-astro-locals-runtime"],
  "overrides": [
    {
      "files": ["src/middleware.ts", "src/lib/middleware/**/*.ts"],
      "rules": {
        "oxlint-no-astro-locals-runtime/no-astro-locals-runtime": "error"
      }
    }
  ]
}
```

### Programmatic usage

```js
import { rule as noAstroLocalsRuntime } from 'oxlint-no-astro-locals-runtime';

export default {
  meta: { name: 'custom' },
  rules: {
    'no-astro-locals-runtime': noAstroLocalsRuntime,
  },
};
```

## Development

```sh
npm install
npm test
```

## License

MIT © Brendan Irvine-Broque — see [LICENSE](LICENSE).
