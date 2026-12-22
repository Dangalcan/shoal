import { describe, it, expect } from 'vitest';
import { readNomadJob } from '../../services/migration/nomad/job-reader';
import { WarningCollector } from '../../services/migration/nomad/warnings';
import { FIXTURE_JOBS, fromFile, fromServer } from './fixtures';

function read(input: unknown) {
  const warnings = new WarningCollector();
  const job = readNomadJob(input, warnings);
  return { job, warnings: warnings.list() };
}

describe('readNomadJob on real jobs', () => {
  it('has fixtures to read', () => {
    expect(FIXTURE_JOBS).toEqual(
      expect.arrayContaining(['minimal', 'node-agent', 'report', 'web'])
    );
  });

  // A server fills in defaults, merges the job's blocks into its groups and
  // adds constraints of its own. None of that may change what the user is
  // told (convert-nomad.fixtures.test.ts compares the manifests).
  it.each(FIXTURE_JOBS)(
    'says the same about %s from its file and from a server',
    (name) => {
      expect(read(fromServer(name)).warnings).toEqual(
        read(fromFile(name)).warnings
      );
    }
  );

  it.each(FIXTURE_JOBS)('knows every field of %s', (name) => {
    for (const input of [fromFile(name), fromServer(name)]) {
      const unknown = read(input).warnings.filter(
        (warning) => warning.code === 'nomad.unknown-field'
      );
      expect(unknown).toEqual([]);
    }
  });
});
