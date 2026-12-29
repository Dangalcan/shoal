import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  chooseConfigFile,
  chosenConfigFile,
} from '../services/cluster/chosen-config-file';

const TEXT = 'kind: Cluster\napiVersion: kind.x-k8s.io/v1alpha4\n';

/** With real files, which the user can change at any moment. */
describe('the configuration file the user chose', () => {
  let folder: string;
  let file: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-config-'));
    file = path.join(folder, 'shop.yaml');
    fs.writeFileSync(file, TEXT);
  });

  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it('is known to the window by a token, and has no path there', async () => {
    const known = await chooseConfigFile('kind', file);
    expect(known).toEqual({
      token: expect.any(String),
      name: 'shop.yaml',
      controlPlanes: 1,
      workers: 0,
      warnings: [],
    });
    await expect(chosenConfigFile('kind', known.token)).resolves.toMatchObject({
      text: TEXT,
      folder,
    });
    // It can be used again after a creation that failed.
    await expect(chosenConfigFile('kind', known.token)).resolves.toBeDefined();
  });

  it('is the last one, and only for its tool', async () => {
    const { token: first } = await chooseConfigFile('kind', file);
    const { token } = await chooseConfigFile('kind', file);
    const again = 'Choose the configuration file again';
    await expect(chosenConfigFile('kind', first)).rejects.toThrow(again);
    await expect(chosenConfigFile('k3d', token)).rejects.toThrow(again);
    await expect(
      chosenConfigFile('kind', { toString: () => token } as unknown as string)
    ).rejects.toThrow(again);
  });

  it('is not used if it is not what it was', async () => {
    const { token } = await chooseConfigFile('kind', file);
    fs.appendFileSync(file, 'nodes: []\n');
    await expect(chosenConfigFile('kind', token)).rejects.toThrow(
      'shop.yaml has changed since you chose it. Choose it again'
    );
    fs.rmSync(file);
    await expect(chosenConfigFile('kind', token)).rejects.toThrow(
      'The file is not there any more'
    );
  });

  it('has to be a file of a sensible size', async () => {
    await expect(chooseConfigFile('kind', folder)).rejects.toThrow(
      'This is not a file'
    );
    fs.writeFileSync(file, `#${'x'.repeat(1024 * 1024)}`);
    await expect(chooseConfigFile('kind', file)).rejects.toThrow(
      'The file is too large (max 1 MiB)'
    );
  });

  it('says that it cannot be read, and not where it is', async () => {
    vi.spyOn(fs.promises, 'readFile').mockRejectedValueOnce(
      new Error(`EBUSY: resource busy or locked, open '${file}'`)
    );
    await expect(chooseConfigFile('kind', file)).rejects.toThrow(
      /^The file cannot be read\. [^/\\]+$/
    );
  });

  it('leaves the one there was when it cannot be used', async () => {
    const { token } = await chooseConfigFile('kind', file);
    const other = path.join(folder, 'pod.yaml');
    fs.writeFileSync(other, 'kind: Pod\napiVersion: v1\n');
    await expect(chooseConfigFile('kind', other)).rejects.toThrow(
      'It is not a configuration file of kind'
    );
    await expect(chosenConfigFile('kind', token)).resolves.toBeDefined();
  });
});
