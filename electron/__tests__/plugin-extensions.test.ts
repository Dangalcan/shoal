import { afterEach, describe, expect, it } from 'vitest';
import {
  clearPluginExtensions,
  getAllPluginExtensions,
  getPluginExtensions,
  savePluginExtensions,
} from '../services/plugins/plugin-extensions';

afterEach(() => {
  clearPluginExtensions('a');
  clearPluginExtensions('b');
});

const item = { id: 'i', label: 'Item', route: '/item' };

describe('plugin extensions', () => {
  it('keeps those of each plugin until it stops', () => {
    savePluginExtensions('a', { sidebar: [item] });
    savePluginExtensions('b', {});
    expect(getPluginExtensions('a')).toEqual({ sidebar: [item] });
    expect([...getAllPluginExtensions().keys()]).toEqual(['a', 'b']);

    clearPluginExtensions('a');
    expect(getPluginExtensions('a')).toEqual({});
    expect([...getAllPluginExtensions().keys()]).toEqual(['b']);
  });

  it('does not change with the object it was given or the one it gave', () => {
    const extensions = { sidebar: [{ ...item }] };
    savePluginExtensions('a', extensions);
    extensions.sidebar[0]!.label = 'Changed';
    getPluginExtensions('a').sidebar!.push(item);
    expect(getPluginExtensions('a')).toEqual({ sidebar: [item] });
  });

  it('leaves out what cannot reach the window', () => {
    // A function in what a plugin registers: structuredClone would throw.
    savePluginExtensions('a', {
      sidebar: [{ ...item, onClick: () => undefined } as never],
    });
    expect(getPluginExtensions('a')).toEqual({ sidebar: [item] });
  });
});
