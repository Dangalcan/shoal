import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  UNSUPPORTED,
  UNSUPPORTED_HINTS,
} from '../../services/migration/nomad/nomad-fields';
import { NOMAD_WARNINGS } from '../../services/migration/nomad/warnings';

/**
 * docs/NOMAD_MIGRATION.md is where a user looks a warning up. It has to say
 * what the code says: a code added to the catalogue, or a summary reworded
 * there, fails here until the page follows.
 */
const DOC = fs.readFileSync(
  path.join(__dirname, '../../../docs/NOMAD_MIGRATION.md'),
  'utf8'
);

describe('docs/NOMAD_MIGRATION.md', () => {
  it.each(Object.entries(NOMAD_WARNINGS))(
    'explains %s with the words of the catalogue',
    (code, spec) => {
      expect(DOC).toContain(`| \`${code}\``);
      expect(DOC).toContain(spec.summary);
    }
  );

  it('explains no code the converter does not have', () => {
    const documented = [...DOC.matchAll(/`(nomad\.[a-z-]+)`/g)].map(
      (match) => match[1]
    );

    expect(documented.length).toBeGreaterThan(0);
    for (const code of documented)
      expect(NOMAD_WARNINGS).toHaveProperty([code]);
  });

  it('lists every feature that is reported as not converted', () => {
    const features = new Set(
      Object.values(UNSUPPORTED).flatMap((table) => Object.values(table))
    );
    for (const feature of [...features, ...Object.keys(UNSUPPORTED_HINTS)]) {
      expect(DOC).toContain(`\`${feature}\``);
    }
  });

  it('gives the same advice as the warnings', () => {
    for (const hint of Object.values(UNSUPPORTED_HINTS)) {
      expect(DOC).toContain(hint);
    }
  });
});
