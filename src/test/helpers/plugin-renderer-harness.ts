/**
 * Loads a bundled plugin's renderer (plugins/<id>/renderer.js) the way the
 * plugin frame does (frame-runtime.tsx): React, K8sUI, LucideIcons, the SDK
 * and pluginUIRegistry on window, then the script. Instead of mounting one
 * contribution, the registry here keeps everything the plugin registers, so
 * a test can render each piece with Testing Library.
 *
 * The script goes through Vite like any module, so coverage maps it back to
 * the file. Nothing is written inside plugins/<id>/ (plugin.json.sig covers
 * every file there).
 */
import React from 'react';
import type { ComponentType } from 'react';
import * as LucideIcons from 'lucide-react';
import { vi } from 'vitest';
import * as K8sUI from '../../components/ui';

export interface Registered {
  page?: ComponentType<Record<string, unknown>>;
  widgets: Record<string, ComponentType<Record<string, unknown>>>;
  modals: Record<string, ComponentType<Record<string, unknown>>>;
  resourceActions: Record<string, ComponentType<Record<string, unknown>>>;
}

type Contribution = {
  id?: string;
  component?: ComponentType<Record<string, unknown>>;
};

/** A fresh window.k8sPlugin whose calls are all spies. */
export function fakePluginSdk() {
  return {
    kubernetes: {
      getCurrentContext: vi.fn(async (): Promise<string | null> => 'kind-dev'),
      getResources: vi.fn(async (_args: unknown): Promise<unknown> => []),
      getPods: vi.fn(async (_context: unknown): Promise<unknown> => []),
      getPodMetrics: vi.fn(async (_args: unknown): Promise<unknown> => []),
    },
    settings: {
      get: vi.fn(async (): Promise<unknown> => ({})),
      set: vi.fn(async () => undefined),
    },
    ui: {
      showModal: vi.fn(),
      showNotification: vi.fn(),
      closeModal: vi.fn(),
    },
  };
}

export type FakePluginSdk = ReturnType<typeof fakePluginSdk>;

/**
 * Runs plugins/<pluginId>/renderer.js against `sdk` and returns what it
 * registered. Each call loads the script anew.
 */
export async function loadPluginRenderer(
  pluginId: string,
  sdk: FakePluginSdk = fakePluginSdk()
): Promise<Registered> {
  const registered: Registered = {
    widgets: {},
    modals: {},
    resourceActions: {},
  };
  const keep =
    (into: Record<string, Contribution['component']>) => (c: Contribution) => {
      if (c?.id && c.component) into[c.id] = c.component;
    };

  Object.assign(window, {
    React,
    K8sUI,
    LucideIcons,
    k8sPlugin: sdk,
    pluginUIRegistry: {
      registerPage: (p: Contribution) => {
        registered.page = p.component;
      },
      registerWidget: keep(registered.widgets),
      registerModal: keep(registered.modals),
      registerResourceAction: keep(registered.resourceActions),
    },
  });

  vi.resetModules();
  // Root-relative: Vite resolves it against the project root. Not a literal
  // import, so TypeScript does not look for types of a plain script.
  const entry = `/plugins/${pluginId}/renderer.js`;
  await import(/* @vite-ignore */ entry);
  return registered;
}
