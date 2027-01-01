/**
 * The renderer.js the plugin scaffold writes (template-service.ts) runs in a
 * plugin frame: this renders it with the real React, ReactDOM and K8sUI kit
 * the frame provides, against a fake SDK, to keep the template working.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRoot } from 'react-dom/client';
import * as LucideIcons from 'lucide-react';
import { act, screen, waitFor } from '@testing-library/react';
import * as K8sUI from '../../components/ui';

const written = vi.hoisted(() => new Map<string, string>());

vi.mock('fs/promises', () => {
  const m = {
    mkdir: vi.fn(async () => undefined),
    writeFile: vi.fn(async (file: string, content: string) => {
      written.set(file.replace(/\\/g, '/').split('/').pop()!, content);
    }),
  };
  return { ...m, default: m };
});

import { TemplateService } from '../../../electron/services/plugins/template-service';

async function scaffoldRenderer(): Promise<string> {
  await new TemplateService().scaffoldPlugin('/out/demo', {
    id: 'demo',
    name: 'Demo Plugin',
    author: 'a',
    description: 'd',
  });
  return written.get('renderer.js')!;
}

function sdk(pods: unknown) {
  return {
    ready: vi.fn(),
    kubernetes: {
      getCurrentContext: vi.fn(async () => 'kind-dev'),
      getPods: vi.fn(async (..._args: unknown[]) => {
        if (pods instanceof Error) throw pods;
        return pods;
      }),
    },
  };
}

async function run(api: ReturnType<typeof sdk>) {
  const source = await scaffoldRenderer();
  Object.assign(window, {
    k8sPlugin: api,
    React,
    ReactDOM: { createRoot },
    K8sUI,
    LucideIcons,
  });
  await act(async () => {
    new Function(source)();
  });
}

describe('scaffolded plugin renderer', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
  });

  afterEach(() => {
    for (const key of [
      'k8sPlugin',
      'React',
      'ReactDOM',
      'K8sUI',
      'LucideIcons',
    ]) {
      delete (window as unknown as Record<string, unknown>)[key];
    }
  });

  it('renders a native page: header, stats and the pod table', async () => {
    const api = sdk([
      {
        metadata: { name: 'web-0', namespace: 'default' },
        status: { phase: 'Running' },
      },
      { metadata: { name: 'job-1', namespace: 'batch' }, status: {} },
    ]);
    await run(api);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Demo Plugin' })
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('web-0')).toBeInTheDocument());
    expect(screen.getByText('Context: kind-dev')).toBeInTheDocument();
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    expect(screen.getByText('Running', { selector: 'td' })).toBeInTheDocument();
    expect(api.ready).toHaveBeenCalledOnce();

    await act(async () => {
      screen.getByRole('button', { name: 'Refresh' }).click();
    });
    expect(api.kubernetes.getPods.mock.calls).toEqual([
      ['kind-dev', undefined],
      ['kind-dev', { fresh: true }],
    ]);
  });

  it('shows the empty state, and an error with Retry', async () => {
    const api = sdk('not a list');
    await run(api);
    await waitFor(() =>
      expect(screen.getByText('No pods')).toBeInTheDocument()
    );

    api.kubernetes.getPods.mockRejectedValueOnce(new Error('forbidden'));
    await act(async () => {
      screen.getByRole('button', { name: 'Refresh' }).click();
    });
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('forbidden')
    );
  });
});
