import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { describeArgs, isSilentChannel } from '../ipc/describe-args';

/** Something the user typed, saved or bought: it must never be shown. */
const MARK = 'S3NTINEL';

const IPC_DIR = path.join(__dirname, '../ipc');

/** Every channel the main process answers, read from its source. */
const CHANNELS = fs
  .readdirSync(IPC_DIR)
  .filter((file) => file.endsWith('.ts'))
  .flatMap((file) => [
    ...fs
      .readFileSync(path.join(IPC_DIR, file), 'utf8')
      .matchAll(/ipcMain\.handle\(\s*'([^']+)'/g),
  ])
  .map((match) => match[1]);

describe('describeArgs', () => {
  it('shows what was asked for', () => {
    expect(
      describeArgs('scale-resource', [
        {
          contextName: 'kind-dev',
          resourceType: 'deployments',
          resourceName: 'web',
          namespace: 'default',
          replicas: 3,
        },
      ])
    ).toBe(
      '{ contextName: "kind-dev", resourceType: "deployments", resourceName: "web", namespace: "default", replicas: 3 }'
    );
    expect(describeArgs('enable-plugin', ['namespace-watcher'])).toBe(
      '"namespace-watcher"'
    );
    // The source of a migration is a name; the token of what was picked is not.
    expect(describeArgs('migration:select-files', ['compose'])).toBe(
      '"compose"'
    );
    expect(describeArgs('migration:convert', ['0b9f-token'])).toBe(
      'string(10)'
    );
    // Its second argument is a token too, so neither is shown.
    expect(
      describeArgs('migration:select-variable-files', ['nomad', '0b9f-token'])
    ).toBe('string(5), string(10)');
    expect(describeArgs('migration:convert', ['0b9f-token', '7c1e-vars'])).toBe(
      'string(10), string(9)'
    );
    // The values typed for variables: how many, not which nor how long.
    expect(
      describeArgs('migration:convert', [
        '0b9f-token',
        undefined,
        [
          { name: 'db_password', value: 'hunter2' },
          { name: 'image', value: 'nginx:1.27' },
        ],
      ])
    ).toBe('string(10), undefined, array(2)');
    expect(describeArgs('move-manifest', [4, null])).toBe('4, null');
    expect(describeArgs('get-clusters', [])).toBe('');
  });

  // The real arguments of the channels that carry something private.
  it.each([
    ['terminal:create', [{ kind: 'local', shell: MARK }]],
    ['terminal:input', [{ sessionId: 'a', data: MARK }]],
    ['save-manifest', [{ name: 'db', content: `kind: Secret\n${MARK}` }]],
    [
      'migration:import',
      [{ projectName: MARK, contextName: 'c', manifests: [{ yaml: MARK }] }],
    ],
    ['migration:convert', [MARK]],
    ['helm:install', [{ releaseName: 'r', chart: MARK, values: MARK }]],
    ['helm:upgrade', [{ releaseName: 'r', values: MARK }]],
    ['helm:repo-add', [{ name: 'r', url: `https://u:${MARK}@charts` }]],
    ['set-plugin-settings', [{ pluginId: 'p', settings: { greeting: MARK } }]],
    ['activate-plugin-license', [{ pluginId: 'p', licenseKey: MARK }]],
    ['execute-plugin-action', [{ pluginId: 'p', actionId: 'a', args: [MARK] }]],
    ['open-external', [`https://example.com/?token=${MARK}`]],
    ['set-kubeconfig-path', [`C:\\Users\\${MARK}\\config`]],
    ['get-checkout-status', [MARK]],
  ])('does not show what %s carries', (channel, args) => {
    expect(describeArgs(channel, args)).not.toContain(MARK);
  });

  it('says what kind of thing it left out, and how big it is', () => {
    expect(
      describeArgs('save-manifest', [
        {
          name: 'db',
          content: 'x'.repeat(1840),
          folder_id: null,
          tags: ['a', 'b'],
          meta: { a: 1 },
          pinned: true,
        },
      ])
    ).toBe(
      '{ name: "db", content: string(1840), folder_id: null, tags: array(2), meta: object(1), pinned: boolean }'
    );
  });

  it('shows nothing of a field it does not know, on any channel', () => {
    expect(CHANNELS.length).toBeGreaterThan(70);
    for (const channel of CHANNELS) {
      const text = describeArgs(channel, [
        { somethingNew: MARK, nested: { namespace: MARK }, list: [MARK] },
        [MARK],
      ]);
      expect(text, channel).not.toContain(MARK);
    }
  });

  it('does not take content for a name', () => {
    // A shown field holds a name: anything else in it is only described.
    const long = MARK + 'x'.repeat(253);
    expect(
      describeArgs('get-pods', [long, { name: long, namespace: { a: MARK } }])
    ).toBe('string(261), { name: string(261), namespace: object(1) }');
  });
});

describe('isSilentChannel', () => {
  it('covers the terminal and the log itself, with names that exist', () => {
    const silent = CHANNELS.filter(isSilentChannel);
    expect(silent.sort()).toEqual([
      'app-logs:read',
      'log-renderer-error',
      'log-shown-error',
      'terminal:ack',
      'terminal:input',
      'terminal:resize',
    ]);
  });
});
