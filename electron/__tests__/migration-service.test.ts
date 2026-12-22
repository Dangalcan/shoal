import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  MigrationService,
  migrationService,
} from '../services/migration/migration-service';
import { composeConverter } from '../services/migration/compose-converter';
import type { MigrationSourceHandler } from '../services/migration/migration-source';
import type { ComposeConversion } from '../types/migration-types';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const conversion: ComposeConversion = {
  source: 'compose',
  manifests: [
    {
      fileName: 'web-deployment.yaml',
      kind: 'Deployment',
      name: 'web',
      content: 'kind: Deployment',
    },
  ],
  warnings: [],
  locallyBuiltImages: [],
};

describe('MigrationService', () => {
  let compose: MigrationSourceHandler & { convert: ReturnType<typeof vi.fn> };
  let service: MigrationService;

  beforeEach(() => {
    compose = {
      picker: {
        title: 'Pick a file',
        buttonLabel: 'Go',
        filters: [{ name: 'YAML', extensions: ['yml'] }],
        multiple: true,
      },
      convert: vi.fn().mockResolvedValue(conversion),
    };
    service = new MigrationService({ compose });
  });

  it.each([
    ['a source that is not there', 'swarm'],
    ['a key every object inherits', 'toString'],
    ['an empty name', ''],
    ['a number', 42],
    ['nothing', undefined],
    ['an object', { source: 'compose' }],
  ])('does not take %s for a source', (_label, value) => {
    expect(service.isSource(value)).toBe(false);
  });

  it('knows the sources it was given', () => {
    expect(service.isSource('compose')).toBe(true);
  });

  it("hands out a source's file dialog", () => {
    expect(service.picker('compose')).toBe(compose.picker);
  });

  it("converts with the source's converter", async () => {
    const files = ['C:/project/docker-compose.yml'];

    await expect(service.convert('compose', files)).resolves.toBe(conversion);
    expect(compose.convert).toHaveBeenCalledWith(files);
  });

  it('lets the failure of a converter through', async () => {
    compose.convert.mockRejectedValue(new Error('kompose is not installed'));

    await expect(service.convert('compose', [])).rejects.toThrow(
      'kompose is not installed'
    );
  });

  it('ships with Docker Compose', () => {
    expect(migrationService.isSource('compose')).toBe(true);
    expect(migrationService.picker('compose')).toBe(composeConverter.picker);
  });
});
