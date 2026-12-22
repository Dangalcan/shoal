import fs from 'fs';
import path from 'path';

/**
 * The jobs under electron/__tests__/fixtures/nomad. Each one is there three
 * times: the job file (`<name>.nomad.hcl`), what `nomad job run -output`
 * makes of it (`<name>.json`) and what a server gives back for it with
 * `nomad job inspect` (`<name>.inspect.json`). Nomad 2.1.1 wrote both JSON
 * files; docs/NOMAD_MIGRATION.md says how to make them again.
 */
export const FIXTURES_DIR = path.join(__dirname, '../fixtures/nomad');

/** The fixture jobs, by file name without extension. */
export const FIXTURE_JOBS = fs
  .readdirSync(FIXTURES_DIR)
  .filter((file) => file.endsWith('.nomad.hcl'))
  .map((file) => file.replace(/\.nomad\.hcl$/, ''))
  .sort();

function read(file: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, file), 'utf8'));
}

/** The job as `nomad job run -output` writes it. */
export const fromFile = (name: string): unknown => read(`${name}.json`);

/** The job as a server returns it. */
export const fromServer = (name: string): unknown =>
  read(`${name}.inspect.json`);
