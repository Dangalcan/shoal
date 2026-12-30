import { describe, it, expect } from 'vitest';
import {
  isNewClusterName,
  isPort,
  newClusterNameRule,
  nodeImageOf,
  repeatedPort,
} from '../shared/new-cluster';

const DIGEST = `sha256:${'0123456789abcdef'.repeat(4)}`;

describe('isNewClusterName', () => {
  it.each([
    ['demo', true, true],
    ['demo-2.local', true, true],
    ['7', true, true],
    // kind refuses capitals, and both refuse `_`.
    ['Demo', false, true],
    ['my_demo', false, false],
    ['my demo', false, false],
    ['-demo', false, false],
    ['demo-', false, false],
    ['demo..local', false, false],
    ['demo.-local', false, false],
    ['--help', false, false],
    ['demo\n', false, false],
    ['', false, false],
    ['a'.repeat(32), true, true],
    ['a'.repeat(33), true, false],
    ['a'.repeat(49), true, false],
    ['a'.repeat(50), false, false],
  ])('"%s": kind %s, k3d %s', (name, kind, k3d) => {
    expect(isNewClusterName('kind', name)).toBe(kind);
    expect(isNewClusterName('k3d', name)).toBe(k3d);
  });

  it('has a rule that says it', () => {
    expect(newClusterNameRule('kind')).toMatch(
      /^Lowercase letters.*up to 49 characters/
    );
    expect(newClusterNameRule('k3d')).toMatch(/^Letters.*up to 32 characters/);
  });
});

describe('nodeImageOf', () => {
  it.each([
    ['1.33.4', 'kindest/node:v1.33.4', 'rancher/k3s:v1.33.4-k3s1'],
    ['v1.33.4', 'kindest/node:v1.33.4', 'rancher/k3s:v1.33.4-k3s1'],
    // As k3s calls it, and as its image does.
    ['v1.33.4+k3s2', null, 'rancher/k3s:v1.33.4-k3s2'],
    ['1.33.4-k3s2', null, 'rancher/k3s:v1.33.4-k3s2'],
  ])('%s is %s for kind and %s for k3d', (version, kind, k3d) => {
    expect(nodeImageOf('kind', version)).toBe(kind);
    expect(nodeImageOf('k3d', version)).toBe(k3d);
  });

  it.each([
    'kindest/node:v1.31.0',
    'kindest/node:latest',
    `kindest/node:v1.30.0@${DIGEST}`,
    `kindest/node@${DIGEST}`,
    'localhost:5000/kindest/node:v1.31.0',
  ])('takes the image %s as it is', (image) => {
    expect(nodeImageOf('kind', image)).toBe(image);
  });

  it('does not take an image of the other tool', () => {
    const kind = `kindest/node@${DIGEST}`;
    const k3s = 'mirror.example/rancher/k3s:v1.33.4-k3s1';
    expect(nodeImageOf('k3d', kind)).toBeNull();
    expect(nodeImageOf('kind', k3s)).toBeNull();
    expect(nodeImageOf('k3d', k3s)).toBe(k3s);
    // One with a name of its own can be for either.
    const own = 'my/kindest/node-and-more:v1';
    expect(nodeImageOf('k3d', own)).toBe(own);
  });

  it.each([
    '',
    '1.33',
    'latest',
    '+v1.33',
    'kindest/node',
    'localhost:5000/kindest/node',
    '--image=evil/node:v1',
    '-v1.33.4',
    'kindest/node:v1.31.0 --retain',
    'kindest/node:-x',
    'kindest/node@sha256:123',
  ])('does not take "%s"', (version) => {
    expect(nodeImageOf('kind', version)).toBeNull();
    expect(nodeImageOf('k3d', version)).toBeNull();
  });
});

describe('the ports', () => {
  it.each([
    [1, true],
    [65_535, true],
    [0, false],
    [65_536, false],
    [80.5, false],
    [NaN, false],
    ['80', false],
    [null, false],
  ])('%s: %s', (port, valid) => expect(isPort(port)).toBe(valid));

  it('finds the one of this computer that is there twice', () => {
    const to = (hostPort: number, nodePort: number) => ({ hostPort, nodePort });
    expect(repeatedPort([])).toBeUndefined();
    expect(repeatedPort([to(8080, 30080), to(8081, 30080)])).toBeUndefined();
    expect(repeatedPort([to(8080, 30080), to(8080, 30081)])).toBe(8080);
  });
});
