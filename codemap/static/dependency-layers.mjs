export function dependencyLayers(paths, edges) {
  const imports = new Map(paths.map((path) => [path, new Set()]));
  for (const { source, target } of edges) {
    if (imports.has(source) && imports.has(target)) imports.get(source).add(target);
  }

  const index = new Map();
  const lowLink = new Map();
  const stack = [];
  const pending = new Set();
  const components = [];
  const componentOf = new Map();

  function visit(path) {
    const current = index.size;
    index.set(path, current);
    lowLink.set(path, current);
    stack.push(path);
    pending.add(path);

    for (const target of imports.get(path)) {
      if (!index.has(target)) {
        visit(target);
        lowLink.set(path, Math.min(lowLink.get(path), lowLink.get(target)));
      } else if (pending.has(target)) {
        lowLink.set(path, Math.min(lowLink.get(path), index.get(target)));
      }
    }

    if (lowLink.get(path) === current) {
      const component = [];
      let member;
      do {
        member = stack.pop();
        pending.delete(member);
        componentOf.set(member, components.length);
        component.push(member);
      } while (member !== path);
      components.push(component.sort());
    }
  }

  for (const path of imports.keys()) {
    if (!index.has(path)) visit(path);
  }

  // Tarjan finishes each component after its dependencies. In reverse order,
  // every importer can contribute to its dependency's depth before it is visited.
  const depths = components.map(() => 0);
  for (let component = components.length - 1; component >= 0; component -= 1) {
    for (const path of components[component]) {
      for (const target of imports.get(path)) {
        const dependency = componentOf.get(target);
        if (component !== dependency) {
          depths[dependency] = Math.max(depths[dependency], depths[component] + 1);
        }
      }
    }
  }

  const layers = [];
  for (const [componentIndex, component] of components.entries()) {
    const depth = depths[componentIndex];
    layers[depth] ??= [];
    layers[depth].push(component);
  }
  return layers.map((layer) => layer.sort(([a], [b]) => (a < b ? -1 : 1)).flat());
}
