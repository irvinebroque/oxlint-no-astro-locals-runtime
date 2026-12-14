// Resolve only the binding at the use site. A parameter can shadow an import.
export function definition(sourceCode, node, name) {
  for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
    const binding = scope.set.get(name);
    if (binding) {
      return binding.defs.length === 1 && !binding.references.some((ref) => ref.isWrite())
        ? binding.defs[0]
        : undefined;
    }
  }
}

export function importedName(binding, module) {
  if (
    binding?.node.type === 'ImportSpecifier' &&
    binding.parent.source.value === module &&
    binding.parent.importKind !== 'type' &&
    binding.node.importKind !== 'type'
  ) {
    return binding.node.imported.name;
  }
}
