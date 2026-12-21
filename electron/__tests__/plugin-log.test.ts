import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { inspect } from 'util';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import log from '../logger';
import {
  LOG_WINDOW_MS,
  MAX_MESSAGE_LENGTH,
  MAX_MESSAGES_PER_WINDOW,
  pluginLog,
} from '../services/plugins/plugin-log';

const times = (count: number, action: (i: number) => void): void => {
  for (let i = 0; i < count; i++) action(i);
};

describe('pluginLog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    // Closes every window, so no test starts with another's count.
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it('writes each level to its own', () => {
    const plugin = pluginLog('p');
    plugin.info('[Plugin:p] INFO:', 'a');
    plugin.warn('[Plugin:p] WARN:', 'b');
    plugin.error('[Plugin:p] ERROR:', 'c');
    plugin.debug('[Plugin:p] DEBUG:', 'd');
    expect(log.info).toHaveBeenCalledWith('[Plugin:p] INFO: a');
    expect(log.warn).toHaveBeenCalledWith('[Plugin:p] WARN: b');
    expect(log.error).toHaveBeenCalledWith('[Plugin:p] ERROR: c');
    expect(log.debug).toHaveBeenCalledWith('[Plugin:p] DEBUG: d');
  });

  it('drops what goes over the limit and reports how much, once', () => {
    const plugin = pluginLog('p');
    times(5_000, (i) => plugin.info('[Plugin:p] INFO:', `line ${i}`));
    expect(log.info).toHaveBeenCalledTimes(MAX_MESSAGES_PER_WINDOW);
    expect(log.warn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(LOG_WINDOW_MS);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      '[Plugin:p] WARN: 4900 messages dropped in 10 s (the limit is 100)'
    );

    // A new window, a new allowance, and nothing more to report.
    plugin.info('[Plugin:p] INFO:', 'again');
    expect(log.info).toHaveBeenLastCalledWith('[Plugin:p] INFO: again');
    vi.advanceTimersByTime(LOG_WINDOW_MS * 3);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('counts the levels together and each plugin on its own', () => {
    const noisy = pluginLog('noisy');
    times(MAX_MESSAGES_PER_WINDOW, () => noisy.info('x'));
    noisy.error('[Plugin:noisy] ERROR:', 'too late');
    expect(log.error).not.toHaveBeenCalled();

    pluginLog('quiet').error('[Plugin:quiet] ERROR:', 'heard');
    expect(log.error).toHaveBeenCalledWith('[Plugin:quiet] ERROR: heard');
  });

  it('gives a restarted plugin no new allowance', () => {
    times(MAX_MESSAGES_PER_WINDOW, () => pluginLog('p').info('x'));
    pluginLog('p').info('after the restart');
    expect(log.info).not.toHaveBeenCalledWith('after the restart');
  });

  it('keeps debug messages out of the count', () => {
    const plugin = pluginLog('p');
    times(MAX_MESSAGES_PER_WINDOW + 1, () => plugin.debug('x'));
    plugin.info('still heard');
    expect(log.info).toHaveBeenCalledWith('still heard');

    // What was dropped was only meant for whoever reads debug messages.
    vi.clearAllMocks();
    vi.advanceTimersByTime(LOG_WINDOW_MS);
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.debug).toHaveBeenCalledWith(
      expect.stringContaining('1 messages dropped')
    );
  });

  it('cuts a long message', () => {
    pluginLog('p').info('[Plugin:p] INFO:', 'x'.repeat(50_000));
    const [text] = vi.mocked(log.info).mock.calls[0] as [string];
    expect(text.length).toBeLessThan(MAX_MESSAGE_LENGTH + 50);
    expect(text).toMatch(/x\.\.\. \(50017 chars\)$/);
  });

  it('prints arguments the way the log always has', () => {
    const plugin = pluginLog('p');
    plugin.info('[Plugin:p] INFO:', '%d pods in %s', 3, 'default');
    expect(log.info).toHaveBeenLastCalledWith(
      '[Plugin:p] INFO: 3 pods in default'
    );
    plugin.info('[Plugin:p] INFO:', 'Settings:', { a: { b: [1] } });
    expect(log.info).toHaveBeenLastCalledWith(
      '[Plugin:p] INFO: Settings: { a: { b: [ 1 ] } }'
    );
    plugin.info('[Plugin:p] INFO:', { a: 1 });
    expect(log.info).toHaveBeenLastCalledWith('[Plugin:p] INFO: { a: 1 }');
  });

  it('survives an object that throws while it is printed', () => {
    pluginLog('p').info('[Plugin:p] INFO:', {
      [inspect.custom]: () => {
        throw new Error('no');
      },
    });
    expect(log.info).toHaveBeenCalledWith(
      '[Plugin:p] INFO: (a message that could not be printed)'
    );
  });
});
