import assert from 'node:assert/strict';
import test from 'node:test';
import { dependencyLayers } from '../../codemap/static/dependency-layers.mjs';

const edge = (source, target) => ({ source, target });

test('lays out each imported module below all of its importers', () => {
  const paths = ['main.py', 'api.py', 'cli.py', 'settings.py', 'shared.py'];
  const edges = [
    edge('main.py', 'api.py'), edge('main.py', 'cli.py'), edge('main.py', 'shared.py'),
    edge('api.py', 'settings.py'), edge('cli.py', 'settings.py'), edge('settings.py', 'shared.py'),
  ];

  assert.deepEqual(dependencyLayers(paths, edges), [
    ['main.py'], ['api.py', 'cli.py'], ['settings.py'], ['shared.py'],
  ]);
});

test('keeps cycles on the same layer and sorts independently of input order', () => {
  const paths = ['runner.py', 'cycle_a.py', 'cycle_b.py', 'leaf.py', 'isolated.py', 'self.py'];
  const edges = [
    edge('cycle_a.py', 'cycle_b.py'), edge('cycle_b.py', 'cycle_a.py'),
    edge('runner.py', 'cycle_a.py'), edge('cycle_b.py', 'leaf.py'), edge('self.py', 'self.py'),
  ];
  const expected = [
    ['isolated.py', 'runner.py', 'self.py'], ['cycle_a.py', 'cycle_b.py'], ['leaf.py'],
  ];

  assert.deepEqual(dependencyLayers(paths, edges), expected);
  assert.deepEqual(dependencyLayers(paths.toReversed(), edges.toReversed()), expected);
});

test('preserves standalone files and accepts an empty graph', () => {
  assert.deepEqual(dependencyLayers(['b.py', 'a.py'], []), [['a.py', 'b.py']]);
  assert.deepEqual(dependencyLayers([], []), []);
});
