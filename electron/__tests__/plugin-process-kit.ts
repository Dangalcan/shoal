/**
 * Stand-ins for the process a plugin runs in (Electron's utilityProcess, which
 * is not there outside Electron).
 */
import { EventEmitter } from 'events';
import { PluginHostRuntime } from '../services/plugins/host/plugin-host';
import type { MainToHostMessage } from '../services/plugins/host/host-protocol';
import type {
  PluginModuleHandle,
  UtilityProcessLike,
} from '../services/plugins/host/plugin-host-manager';

/** What a hook of `fakeModule` receives: the process makes its own context. */
export const PROCESS_CONTEXT = { pluginId: 'context-of-the-process' };

/** A running plugin with these exports, for tests that start no process. */
export function fakeModule(
  exports: Record<string, unknown>
): PluginModuleHandle {
  return {
    has: (name) => typeof exports[name] === 'function',
    invoke: async (name, { withContext = false, args = [] } = {}) =>
      (exports[name] as (...given: unknown[]) => unknown)(
        ...(withContext ? [PROCESS_CONTEXT] : args)
      ),
    dispose: () => {},
  };
}

/** A process that ends when the test says so. */
export interface TestProcess extends UtilityProcessLike {
  crash(code: number): void;
}

/**
 * A process that runs plugin-host.ts in the test's own: the real code of both
 * sides, and every message copied and delivered later, as between two
 * processes. What ends with a real one and not here are the timers, but nothing
 * they send arrives any more.
 */
export function forkHere(): TestProcess {
  const app = new EventEmitter();
  let alive = true;
  let receive: (message: MainToHostMessage) => void = () => {};
  const deliver = <T>(message: T, to: (copy: T) => void): void => {
    const copy = structuredClone(message);
    queueMicrotask(() => {
      if (alive) to(copy);
    });
  };
  const end = (code: number): void => {
    if (!alive) return;
    alive = false;
    app.emit('exit', code);
  };

  new PluginHostRuntime(
    {
      postMessage: (message) =>
        deliver(message, (copy) => app.emit('message', copy)),
      onMessage: (listener) => {
        receive = listener;
      },
    },
    end
  );
  return {
    postMessage: (message) =>
      deliver(message as MainToHostMessage, (copy) => receive(copy)),
    on: (event: string, listener: (value: never) => void) =>
      app.on(event, listener as (value: unknown) => void),
    kill: () => end(0),
    crash: end,
  };
}
