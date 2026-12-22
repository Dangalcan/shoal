import { describe, it, expect } from 'vitest';
import path from 'path';
import { convertNomadJobs } from '../../services/migration/nomad/convert-nomad';
import { FIXTURES_DIR, FIXTURE_JOBS, fromFile, fromServer } from './fixtures';

/**
 * The real jobs, converted. `<name>.expected.yaml` is what the manifests
 * should be (one document per manifest, so `kubectl apply --dry-run=server
 * -f` takes the file as it is) and `<name>.warnings.json` what the user is
 * told. Both are written when missing and compared afterwards: review a
 * change to them as you would review the manifests of a user.
 */

function convert(json: unknown, fileName: string) {
  return convertNomadJobs([{ fileName, json }]);
}

describe.each(FIXTURE_JOBS)('the %s job', (name) => {
  it('converts the same from its file and from a server', () => {
    const file = convert(fromFile(name), name);
    const server = convert(fromServer(name), name);

    expect(file.failures).toEqual([]);
    expect(server.manifests).toEqual(file.manifests);
    expect(server.warnings).toEqual(file.warnings);
  });

  it('gives the expected manifests and warnings', async () => {
    const { manifests, warnings } = convert(fromFile(name), name);
    const yaml = manifests
      .map((manifest) => `# ${manifest.fileName}\n${manifest.content}`)
      .join('---\n');

    await expect(yaml).toMatchFileSnapshot(
      path.join(FIXTURES_DIR, `${name}.expected.yaml`)
    );
    await expect(`${JSON.stringify(warnings, null, 2)}\n`).toMatchFileSnapshot(
      path.join(FIXTURES_DIR, `${name}.warnings.json`)
    );
  });

  it('names a manifest that exists in every warning that names one', () => {
    const { manifests, warnings } = convert(fromFile(name), name);
    const files = new Set(manifests.map((manifest) => manifest.fileName));

    for (const warning of warnings) {
      if (warning.manifest) expect(files).toContain(warning.manifest);
    }
  });
});
