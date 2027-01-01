import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';

vi.mock('child_process', () => {
  const spawn = vi.fn();
  return { spawn, default: { spawn } };
});

import { spawn } from 'child_process';
import { watchResources } from '../services/kubernetes/resource-watch';

function fakeKubectl() {
  const child = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(),
  });
  vi.mocked(spawn).mockReturnValue(child as never);
  return child;
}

const callbacks = () => ({ onObject: vi.fn(), onProblem: vi.fn() });

beforeEach(() => vi.mocked(spawn).mockReset());

describe('watchResources', () => {
  it('runs kubectl without a window and stops it', () => {
    const child = fakeKubectl();
    const stop = watchResources('widgets.example.com', callbacks());

    expect(spawn).toHaveBeenCalledWith(
      'kubectl',
      ['get', 'widgets.example.com', '--watch', '-o', 'json'],
      expect.objectContaining({ windowsHide: true })
    );
    expect(child.kill).not.toHaveBeenCalled();
    stop();
    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['shop', ['-n', 'shop']],
    ['all', ['-A']],
    [undefined, []],
  ])('watches the namespace %j', (namespace, args) => {
    fakeKubectl();
    watchResources('pods', callbacks(), namespace);

    expect(vi.mocked(spawn).mock.calls[0]![1]).toEqual([
      ...['get', 'pods'],
      ...args,
      ...['--watch', '-o', 'json'],
    ]);
  });

  it.each(['--kubeconfig=/evil', 'Shop', 'a b', ''])(
    'refuses %j as a namespace',
    (namespace) => {
      expect(() => watchResources('pods', callbacks(), namespace)).toThrow(
        'Invalid namespace'
      );
      expect(spawn).not.toHaveBeenCalled();
    }
  );

  it.each(['--kubeconfig', '-f/etc/passwd', 'pods --raw', 'pods;ls', ''])(
    'refuses %j as a type',
    (type) => {
      expect(() => watchResources(type, callbacks())).toThrow(
        'Invalid resource type'
      );
      expect(spawn).not.toHaveBeenCalled();
    }
  );

  it('gives an object whole when a character of it is cut in two', () => {
    const child = fakeKubectl();
    const on = callbacks();
    watchResources('configmaps', on);
    const pod = { data: { motto: 'señal } 日本' } };
    for (const byte of Buffer.from(JSON.stringify(pod))) {
      child.stdout.emit('data', Buffer.from([byte]));
    }
    expect(on.onObject.mock.calls).toEqual([[pod]]);
    expect(on.onProblem).not.toHaveBeenCalled();
  });

  it('goes on after an object the plugin could not handle', () => {
    const child = fakeKubectl();
    const on = callbacks();
    on.onObject.mockImplementationOnce(() => {
      throw new Error('no such field');
    });
    watchResources('pods', on);
    child.stdout.emit('data', Buffer.from('{"n":1}{"n":2}'));

    expect(on.onObject).toHaveBeenCalledTimes(2);
    expect(on.onProblem.mock.calls).toEqual([
      ['could not handle an object', 'no such field'],
    ]);
  });

  it('says what kubectl complains of, that it is missing and that it ended', () => {
    const child = fakeKubectl();
    const on = callbacks();
    watchResources('pods', on);
    child.stderr.emit('data', Buffer.from('Unable to connect\n'));
    child.emit('error', new Error('spawn kubectl ENOENT'));
    child.emit('close', 1);

    expect(on.onProblem.mock.calls).toEqual([
      ['said', 'Unable to connect'],
      ['could not start', 'spawn kubectl ENOENT'],
      ['ended', 'exit code 1'],
    ]);
  });

  it('says nothing of the end that was asked for', () => {
    const child = fakeKubectl();
    const on = callbacks();
    watchResources('pods', on)();
    child.emit('close', null);
    expect(on.onProblem).not.toHaveBeenCalled();
  });
});
