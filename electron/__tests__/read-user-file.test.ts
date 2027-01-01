/**
 * Files of the user, with the bytes that programs really write: `>` in the
 * PowerShell of Windows gives UTF-16, and the guide says to export a Nomad job
 * with it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('electron', () => ({ app: { getPath: vi.fn(() => os.tmpdir()) } }));
vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { readUserFile } from '../utils/read-user-file';
import { NomadConverter } from '../services/migration/nomad/nomad-converter';
import {
  chooseConfigFile,
  chosenConfigFile,
} from '../services/cluster/chosen-config-file';

const swapped = (text: string) => Buffer.from(text, 'utf16le').swap16();

const ENCODINGS: [string, (text: string) => Buffer][] = [
  ['UTF-8', (text) => Buffer.from(text)],
  ['UTF-8 with a mark', (text) => Buffer.from(`\uFEFF${text}`)],
  ['UTF-16 of PowerShell', (text) => Buffer.from(`\uFEFF${text}`, 'utf16le')],
  ['UTF-16 the other way round', (text) => swapped(`\uFEFF${text}`)],
];

describe.each(ENCODINGS)('a file in %s', (_name, encode) => {
  let folder: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-text-'));
  });

  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  const write = (name: string, text: string): string => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, encode(text));
    return file;
  };

  it('is read as it was written', async () => {
    const text = 'name: "año 東京"\r\nemoji: 🚢\r\n';
    await expect(readUserFile(write('a.yaml', text))).resolves.toBe(text);
  });

  it('can be a Nomad job', async () => {
    const job = {
      ID: 'web',
      Name: 'web',
      Type: 'service',
      TaskGroups: [
        {
          Name: 'web',
          Count: 1,
          Tasks: [
            { Name: 'web', Driver: 'docker', Config: { image: 'nginx:1.29' } },
          ],
        },
      ],
    };
    const result = await new NomadConverter().convert([
      write('web.json', JSON.stringify(job)),
    ]);
    expect(result.failures ?? []).toEqual([]);
    expect(result.manifests.map(({ content }) => content).join()).toContain(
      'nginx:1.29'
    );
  });

  it('can be the configuration of a cluster', async () => {
    const text = 'kind: Cluster\napiVersion: kind.x-k8s.io/v1alpha4\n';
    const { token } = await chooseConfigFile('kind', write('shop.yaml', text));
    await expect(chosenConfigFile('kind', token)).resolves.toMatchObject({
      text,
    });
  });
});
