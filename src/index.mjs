import { propertyName } from './ast.mjs';
import { definition, importedName } from './scope.mjs';

function envFix(sourceCode, runtime) {
  const access = runtime.parent;
  const locals = runtime.object;
  if (
    access.type !== 'MemberExpression' ||
    access.object !== runtime ||
    propertyName(access) !== 'env' ||
    locals.object?.type !== 'Identifier' ||
    [locals, runtime, access].some((member) => member.optional || member.computed) ||
    sourceCode.getCommentsInside(access).length
  ) {
    return;
  }
  let read = access;
  while (read.parent.type === 'MemberExpression' && read.parent.object === read) {
    read = read.parent;
    if (read.optional || read.computed) {
      return;
    }
  }
  const parent = read.parent;
  if (
    !(parent.type === 'VariableDeclarator' && parent.init === read) &&
    !(parent.type === 'CallExpression' && parent.arguments.includes(read)) &&
    !(parent.type === 'ArrowFunctionExpression' && parent.body === read) &&
    parent.type !== 'ReturnStatement'
  ) {
    return;
  }
  const binding = definition(sourceCode, runtime, locals.object.name);
  const wrapper = binding?.node.parent;
  if (
    binding?.type !== 'Parameter' ||
    binding.node.params[0] !== binding.name ||
    wrapper?.type !== 'CallExpression' ||
    wrapper.arguments[0] !== binding.node ||
    importedName(definition(sourceCode, wrapper, wrapper.callee.name), 'astro:middleware') !==
      'defineMiddleware'
  ) {
    return;
  }
  const declaration = sourceCode.ast.body.find(
    (item) =>
      item.type === 'ImportDeclaration' &&
      item.source.value === 'cloudflare:workers' &&
      item.importKind !== 'type' &&
      item.specifiers.some((spec) => spec.imported?.name === 'env' && spec.importKind !== 'type'),
  );
  const env = declaration?.specifiers.find(
    (spec) => spec.imported?.name === 'env' && spec.importKind !== 'type',
  );
  if (env && definition(sourceCode, access, env.local.name)?.node === env) {
    return (fixer) => fixer.replaceText(access, env.local.name);
  }
}

export const rule = {
  meta: { fixable: 'code' },
  create(context) {
    return {
      MemberExpression(node) {
        if (
          propertyName(node) === 'runtime' &&
          (propertyName(node.object) === 'locals' || node.object.name === 'locals')
        ) {
          context.report({
            node,
            message: 'Read env from cloudflare:workers instead of Astro locals.runtime.',
            fix: envFix(context.sourceCode, node),
          });
        }
      },
    };
  },
};

export default {
  meta: { name: 'oxlint-no-astro-locals-runtime' },
  rules: {
    'no-astro-locals-runtime': rule,
  },
};
