import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');
const pluginPath = join(root, 'src', 'index.mjs');
const oxlintBin =
  process.env.OXLINT_BIN ??
  (existsSync(join(root, 'node_modules/.bin/oxlint'))
    ? join(root, 'node_modules/.bin/oxlint')
    : 'oxlint');

const middlewareHeader =
  "import { defineMiddleware as define } from 'astro:middleware'; import { env as bindings } from 'cloudflare:workers';";

function createWorkspace(t) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'oxlint-no-astro-locals-runtime-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const configPath = join(cwd, '.oxlintrc.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      categories: { correctness: 'off' },
      jsPlugins: [pluginPath],
      rules: {
        'oxlint-no-astro-locals-runtime/no-astro-locals-runtime': 'error',
      },
    }),
  );

  function write(file, source) {
    const fullPath = join(cwd, file);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, source);
  }

  function read(file) {
    return readFileSync(join(cwd, file), 'utf8');
  }

  function lint(files, extraArgs = []) {
    const result = spawnSync(oxlintBin, ['-c', configPath, '-f', 'json', ...extraArgs, ...files], {
      cwd,
      encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.ok([0, 1].includes(result.status), result.stderr || result.stdout);
    const { diagnostics } = JSON.parse(result.stdout);
    assert.equal(result.status, diagnostics.length ? 1 : 0, result.stderr || result.stdout);
    return diagnostics;
  }

  return { write, read, lint };
}

test('flags locals.runtime across direct, destructured, and computed/optional access', (t) => {
  const { write, lint } = createWorkspace(t);
  write(
    'src/middleware.ts',
    `
    import { env } from 'cloudflare:workers';
    context.locals.runtime;
    locals.runtime.env;
    ctx['locals']?.['runtime'];
    env.runtime;
    context.locals.user;
    `,
  );

  const diagnostics = lint(['src/middleware.ts']);
  assert.equal(diagnostics.length, 3);
  for (const diagnostic of diagnostics) {
    assert.equal(diagnostic.code, 'oxlint-no-astro-locals-runtime(no-astro-locals-runtime)');
    assert.equal(
      diagnostic.message,
      'Read env from cloudflare:workers instead of Astro locals.runtime.',
    );
  }
});

test('autofixes unambiguous defineMiddleware env reads with --fix and is idempotent', (t) => {
  const { write, read, lint } = createWorkspace(t);
  const cases = [
    [
      'src/return-alias.ts',
      middlewareHeader + ' define((context) => { return context.locals.runtime.env.CONTENT_DB; });',
      middlewareHeader + ' define((context) => { return bindings.CONTENT_DB; });',
    ],
    [
      'src/var-init.ts',
      "import { defineMiddleware } from 'astro:middleware'; import { env } from 'cloudflare:workers'; defineMiddleware((ctx) => { const kv = ctx.locals.runtime.env.KV; return kv; });",
      "import { defineMiddleware } from 'astro:middleware'; import { env } from 'cloudflare:workers'; defineMiddleware((ctx) => { const kv = env.KV; return kv; });",
    ],
    [
      'src/call-arg.ts',
      "import { defineMiddleware } from 'astro:middleware'; import { env } from 'cloudflare:workers'; defineMiddleware((ctx) => { boot(ctx.locals.runtime.env.DB); });",
      "import { defineMiddleware } from 'astro:middleware'; import { env } from 'cloudflare:workers'; defineMiddleware((ctx) => { boot(env.DB); });",
    ],
    [
      'src/arrow-body.ts',
      "import { defineMiddleware } from 'astro:middleware'; import { env } from 'cloudflare:workers'; defineMiddleware((ctx) => ctx.locals.runtime.env);",
      "import { defineMiddleware } from 'astro:middleware'; import { env } from 'cloudflare:workers'; defineMiddleware((ctx) => env);",
    ],
    [
      'src/type-and-value-import.ts',
      "import { defineMiddleware } from 'astro:middleware'; import type { CfProperties } from 'cloudflare:workers'; import { env } from 'cloudflare:workers'; defineMiddleware((ctx) => ctx.locals.runtime.env.ASSETS);",
      "import { defineMiddleware } from 'astro:middleware'; import type { CfProperties } from 'cloudflare:workers'; import { env } from 'cloudflare:workers'; defineMiddleware((ctx) => env.ASSETS);",
    ],
  ];

  const files = cases.map(([file]) => file);
  for (const [file, before] of cases) {
    write(file, before);
  }

  const initial = lint(files);
  assert.equal(initial.length, cases.length);

  for (let pass = 0; pass < 2; pass++) {
    assert.deepEqual(lint(files, ['--fix']), []);
    for (const [file, , after] of cases) {
      assert.equal(read(file), after, file);
    }
  }
});

test('leaves ambiguous, mutated, shadowed, optional, or non-env accesses for manual review', (t) => {
  const { write, read, lint } = createWorkspace(t);
  const inputs = {
    'src/shadowed.ts':
      middlewareHeader + ' define((ctx) => { const bindings = 0; return ctx.locals.runtime.env; });',
    'src/assign-env.ts': middlewareHeader + ' define((ctx) => { ctx.locals.runtime.env = other; });',
    'src/assign-prop.ts':
      middlewareHeader + ' define((ctx) => { ctx.locals.runtime.env.KEY = other; });',
    'src/reassigned-ctx.ts':
      middlewareHeader + ' define((ctx) => { ctx = other; return ctx.locals.runtime.env; });',
    'src/optional.ts': middlewareHeader + ' define((ctx) => { return ctx.locals.runtime?.env; });',
    'src/computed.ts': middlewareHeader + " define((ctx) => { return ctx.locals.runtime['env']; });",
    'src/non-env.ts': middlewareHeader + ' define((ctx) => { return ctx.locals.runtime.cf; });',
    'src/missing-import.ts':
      "import { defineMiddleware } from 'astro:middleware'; defineMiddleware((ctx) => ctx.locals.runtime.env.DB);",
    'src/type-only-env.ts':
      "import { defineMiddleware } from 'astro:middleware'; import type { env } from 'cloudflare:workers'; defineMiddleware((ctx) => ctx.locals.runtime.env.DB);",
    'src/not-middleware.ts':
      "import { env } from 'cloudflare:workers'; function handle(ctx) { return ctx.locals.runtime.env.DB; }",
    'src/with-comment.ts':
      middlewareHeader + ' define((ctx) => { return ctx.locals.runtime /* keep */ .env.DB; });',
  };

  const files = Object.keys(inputs);
  for (const [file, source] of Object.entries(inputs)) {
    write(file, source);
  }

  const before = lint(files);
  assert.deepEqual(new Set(before.map((d) => d.filename)), new Set(files));

  const afterFix = lint(files, ['--fix']);
  assert.deepEqual(
    new Map(afterFix.map((d) => [d.filename, d.code])),
    new Map(before.map((d) => [d.filename, d.code])),
  );

  for (const [file, source] of Object.entries(inputs)) {
    assert.equal(read(file), source, file);
  }
});

test('allows clean cloudflare:workers env reads and unrelated properties', (t) => {
  const { write, lint } = createWorkspace(t);
  write(
    'src/clean.ts',
    `
    import { defineMiddleware } from 'astro:middleware';
    import { env } from 'cloudflare:workers';

    export const onRequest = defineMiddleware((context, next) => {
      context.locals.db = env.DB;
      return next();
    });
    `,
  );

  assert.deepEqual(lint(['src/clean.ts']), []);
});
