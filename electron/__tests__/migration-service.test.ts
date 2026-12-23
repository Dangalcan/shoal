import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  MigrationService,
  migrationService,
} from '../services/migration/migration-service';
import { composeConverter } from '../services/migration/compose-converter';
import { nomadConverter } from '../services/migration/nomad/nomad-converter';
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
  let nomad: MigrationSourceHandler & { convert: ReturnType<typeof vi.fn> };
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
    nomad = {
      picker: {
        title: 'Pick jobs',
        buttonLabel: 'Go',
        filters: [{ name: 'Jobs', extensions: ['hcl'] }],
        multiple: true,
      },
      convert: vi.fn().mockResolvedValue(conversion),
    };
    service = new MigrationService({ compose, nomad });
  });

  it.each([
    ['a source that is not there', 'swarm'],
    ['a source in another case', 'Nomad'],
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
    expect(service.isSource('nomad')).toBe(true);
  });

  it("hands out a source's file dialog", () => {
    expect(service.picker('compose')).toBe(compose.picker);
  });

  it("converts with the source's converter", async () => {
    const files = ['C:/project/docker-compose.yml'];

    await expect(service.convert('compose', files)).resolves.toBe(conversion);
    expect(compose.convert).toHaveBeenCalledWith(files, {});
    expect(nomad.convert).not.toHaveBeenCalled();
    expect(service.picker('nomad')).toBe(nomad.picker);
  });

  it('hands the variable files of a conversion to its converter', async () => {
    const input = { variableFiles: ['C:/jobs/prod.vars'] };

    await service.convert('nomad', ['C:/jobs/web.nomad.hcl'], input);

    expect(nomad.convert).toHaveBeenCalledWith(
      ['C:/jobs/web.nomad.hcl'],
      input
    );
  });

  it('has a dialog for variable files only where a source takes them', () => {
    const variablesPicker = { ...nomad.picker, title: 'Pick variable files' };
    service = new MigrationService({
      compose,
      nomad: { ...nomad, variablesPicker },
    });

    expect(service.variablesPicker('nomad')).toBe(variablesPicker);
    expect(service.variablesPicker('compose')).toBeNull();
  });

  it('lets the failure of a converter through', async () => {
    compose.convert.mockRejectedValue(new Error('kompose is not installed'));

    await expect(service.convert('compose', [])).rejects.toThrow(
      'kompose is not installed'
    );
  });

  it('ships with Docker Compose and Nomad', () => {
    expect(migrationService.isSource('compose')).toBe(true);
    expect(migrationService.picker('compose')).toBe(composeConverter.picker);
    expect(migrationService.isSource('nomad')).toBe(true);
    expect(migrationService.picker('nomad')).toBe(nomadConverter.picker);
    expect(migrationService.variablesPicker('nomad')).toBe(
      nomadConverter.variablesPicker
    );
    expect(migrationService.variablesPicker('compose')).toBeNull();
  });
});
