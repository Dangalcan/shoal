import { describe, it, expect, afterEach, vi } from 'vitest';
import { frameAssetUrl } from '../../../../features/plugins/sandbox/frame-runtime';

describe('frameAssetUrl', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps plugin files, rebuilt from their path', () => {
    expect(frameAssetUrl('plugin-file://local/C%3A/p1/renderer.js')).toBe(
      'plugin-file://local/C%3A/p1/renderer.js'
    );
    expect(frameAssetUrl('plugin-file://local/home/u/p1/s.css#x')).toBe(
      'plugin-file://local/home/u/p1/s.css'
    );
  });

  it('keeps a file from its own origin (the dev server), with its query', () => {
    const own = window.location.origin;
    expect(frameAssetUrl(`${own}/src/styles/index.scss?t=1`)).toBe(
      `${own}/src/styles/index.scss?t=1`
    );
    expect(frameAssetUrl('/assets/index.css')).toBe(`${own}/assets/index.css`);
  });

  it.each([
    ['a javascript: URL', 'javascript:alert(1)'],
    ['a data: URL', 'data:text/css,body{}'],
    ['a blob: URL', 'blob:http://localhost/1234'],
    ['another plugin-file host', 'plugin-file://elsewhere/p1/x.js'],
    ['a plugin-file URL without host', 'plugin-file:///p1/x.js'],
    ['a file: URL', 'file:///C:/Users/x/.kube/config'],
    ['another origin', 'https://evil.invalid/x.css'],
    ['the same host on another port', 'http://localhost:1/x.css'],
    ['a protocol-relative URL', '//evil.invalid/x.css'],
    ['an unparseable URL', 'http://['],
    ['a number', 42],
    ['nothing', undefined],
  ])('refuses %s', (_label, href) => {
    expect(frameAssetUrl(href)).toBeNull();
  });
});
