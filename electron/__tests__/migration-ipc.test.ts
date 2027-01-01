import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';
import { dialog } from 'electron';
import { registerMigrationIpcHandlers } from '../ipc/migration-ipc';
import { migrationService } from '../services/migration/migration-service';
import { pluginEventBus } from '../services/plugins/plugin-events';
import { manifestDb } from '../database';
import { getHandler } from './ipc-handlers';

vi.mock('../logger', () => ({
  default: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn(),
  },
  dialog: {
    showOpenDialog: vi.fn(),
  },
}));

vi.mock('../services/migration/migration-service', () => ({
  migrationService: {
    isSource: vi.fn(
      (value: unknown) => value === 'compose' || value === 'nomad'
    ),
    picker: vi.fn(),
    variablesPicker: vi.fn(),
    convert: vi.fn(),
  },
}));

vi.mock('../services/plugins/plugin-events', () => ({
  pluginEventBus: {
    getMainWindow: vi.fn(() => ({})),
  },
}));

vi.mock('../database', () => ({
  manifestDb: {
    importFolder: vi.fn(),
    saveManifest: vi.fn(),
  },
}));

const mockEvent = {} as IpcMainInvokeEvent;

const composePicker = {
  title: 'Select Docker Compose File',
  buttonLabel: 'Convert',
  filters: [{ name: 'Docker Compose', extensions: ['yml', 'yaml'] }],
  multiple: false,
};

const validImportArgs = {
  projectName: 'my-shop',
  contextName: 'kind-test',
  manifests: [
    { name: 'web-deployment.yaml', content: 'kind: Deployment' },
    { name: 'web-service.yaml', content: 'kind: Service' },
  ],
};

describe('migration-ipc handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(pluginEventBus.getMainWindow).mockReturnValue({} as never);
    vi.mocked(migrationService.picker).mockReturnValue(composePicker);
    registerMigrationIpcHandlers();
  });

  describe('migration:select-files', () => {
    it("opens the source's dialog and returns what was picked", async () => {
      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: false,
        filePaths: ['C:/project/docker-compose.yml'],
      });

      const result = await getHandler('migration:select-files')(
        mockEvent,
        'compose'
      );

      expect(result).toEqual({
        success: true,
        data: {
          token: expect.any(String),
          source: 'compose',
          filePaths: ['C:/project/docker-compose.yml'],
        },
      });
      expect(migrationService.picker).toHaveBeenCalledWith('compose');
      expect(dialog.showOpenDialog).toHaveBeenCalledWith(expect.anything(), {
        title: 'Select Docker Compose File',
        properties: ['openFile'],
        buttonLabel: 'Convert',
        filters: [
          { name: 'Docker Compose', extensions: ['yml', 'yaml'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
    });

    it('lets several files be picked for a source that takes them', async () => {
      vi.mocked(migrationService.picker).mockReturnValue({
        ...composePicker,
        multiple: true,
      });
      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: false,
        filePaths: ['C:/project/a.yml', 'C:/project/b.yml'],
      });

      const result = await getHandler('migration:select-files')(
        mockEvent,
        'compose'
      );

      expect(result.data).toMatchObject({
        filePaths: ['C:/project/a.yml', 'C:/project/b.yml'],
      });
      expect(dialog.showOpenDialog).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          properties: ['openFile', 'multiSelections'],
        })
      );
    });

    it.each([
      ['the dialog is cancelled', { canceled: true, filePaths: [] }],
      ['nothing was picked', { canceled: false, filePaths: [] }],
    ])('returns null when %s', async (_label, answer) => {
      vi.mocked(dialog.showOpenDialog).mockResolvedValue(answer);

      const result = await getHandler('migration:select-files')(
        mockEvent,
        'compose'
      );

      expect(result).toEqual({ success: true, data: null });
    });

    it('fails when no window is available', async () => {
      vi.mocked(pluginEventBus.getMainWindow).mockReturnValue(null);

      const result = await getHandler('migration:select-files')(
        mockEvent,
        'compose'
      );

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/no window/i);
    });

    it.each([['swarm'], [undefined], [42]])(
      'refuses the source %s without opening a dialog',
      async (source) => {
        const result = await getHandler('migration:select-files')(
          mockEvent,
          source
        );

        expect(result.success).toBe(false);
        expect(result.error).toMatch(/unknown migration source/i);
        expect(dialog.showOpenDialog).not.toHaveBeenCalled();
      }
    );
  });

  describe('migration:convert', () => {
    /** Picks a file through the dialog and returns the token it was given. */
    async function selectFile(
      filePath = 'C:/project/docker-compose.yml'
    ): Promise<string> {
      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: false,
        filePaths: [filePath],
      });
      const result = await getHandler('migration:select-files')(
        mockEvent,
        'compose'
      );
      return (result.data as { token: string }).token;
    }

    const empty = {
      source: 'compose' as const,
      manifests: [],
      warnings: [],
      locallyBuiltImages: [],
    };

    it('converts the selection behind a token from the dialog', async () => {
      const conversion = {
        ...empty,
        manifests: [
          {
            fileName: 'web-deployment.yaml',
            kind: 'Deployment',
            name: 'web',
            content: 'kind: Deployment',
          },
        ],
      };
      vi.mocked(migrationService.convert).mockResolvedValue(conversion);

      const token = await selectFile();
      const result = await getHandler('migration:convert')(mockEvent, token);

      expect(result).toEqual({ success: true, data: conversion });
      expect(migrationService.convert).toHaveBeenCalledWith(
        'compose',
        ['C:/project/docker-compose.yml'],
        {}
      );
    });

    it('never takes a path from the renderer', async () => {
      const result = await getHandler('migration:convert')(
        mockEvent,
        'C:/project/docker-compose.yml'
      );

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/pick the file again/i);
      expect(migrationService.convert).not.toHaveBeenCalled();
    });

    it.each([['   '], [undefined], [{ token: 'x' }]])(
      'rejects the token %s',
      async (token) => {
        const result = await getHandler('migration:convert')(mockEvent, token);

        expect(result.success).toBe(false);
        expect(result.error).toMatch(/token is required/i);
        expect(migrationService.convert).not.toHaveBeenCalled();
      }
    );

    it('keeps the newest selections and forgets the oldest', async () => {
      const first = await selectFile('C:/project/first.yml');
      for (let i = 0; i < 8; i++) {
        await selectFile(`C:/project/later-${i}.yml`);
      }
      vi.mocked(migrationService.convert).mockResolvedValue(empty);

      const expired = await getHandler('migration:convert')(mockEvent, first);
      expect(expired.success).toBe(false);

      const latest = await selectFile('C:/project/latest.yml');
      const result = await getHandler('migration:convert')(mockEvent, latest);
      expect(result.success).toBe(true);
      expect(migrationService.convert).toHaveBeenCalledWith(
        'compose',
        ['C:/project/latest.yml'],
        {}
      );
    });
  });

  describe('variable files', () => {
    const variablesPicker = {
      title: 'Select Nomad Variable Files',
      buttonLabel: 'Use',
      filters: [{ name: 'Variable files', extensions: ['hcl', 'vars'] }],
      multiple: true,
    };

    /** Answers the next dialog with these files and returns what the handler gives. */
    async function pick(
      channel: string,
      source: string,
      filePaths: string[],
      ...rest: unknown[]
    ) {
      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: false,
        filePaths,
      });
      const result = await getHandler(channel)(mockEvent, source, ...rest);
      return result.data as { token: string; filePaths: string[] };
    }

    const pickVariables = (filePaths: string[], addTo?: unknown) =>
      pick('migration:select-variable-files', 'nomad', filePaths, addTo);
    const pickJobs = () =>
      pick('migration:select-files', 'nomad', ['C:/jobs/web.nomad.hcl']);

    beforeEach(() => {
      vi.mocked(migrationService.variablesPicker).mockImplementation(
        (source) => (source === 'nomad' ? variablesPicker : null)
      );
      vi.mocked(migrationService.convert).mockResolvedValue({
        source: 'nomad',
        manifests: [],
        warnings: [],
        jobs: [],
        failures: [],
        variableFiles: [],
        typedVariables: [],
      });
    });

    it('opens the dialog of the source and keeps what was picked by token', async () => {
      const selection = await pickVariables(['C:/jobs/prod.vars']);

      expect(selection).toEqual({
        token: expect.any(String),
        source: 'nomad',
        filePaths: ['C:/jobs/prod.vars'],
      });
      expect(dialog.showOpenDialog).toHaveBeenCalledWith(expect.anything(), {
        title: 'Select Nomad Variable Files',
        properties: ['openFile', 'multiSelections'],
        buttonLabel: 'Use',
        filters: [
          { name: 'Variable files', extensions: ['hcl', 'vars'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
    });

    it('takes the files of one pick by name, whatever order the dialog gives', async () => {
      const selection = await pickVariables([
        'C:/jobs/prod.vars',
        'C:/other/common.vars',
        'C:/jobs/Base.vars',
      ]);

      expect(selection.filePaths).toEqual([
        'C:/jobs/Base.vars',
        'C:/other/common.vars',
        'C:/jobs/prod.vars',
      ]);
    });

    it('puts a later pick after the earlier one, without repeats', async () => {
      const first = await pickVariables(['C:/jobs/prod.vars']);

      const second = await pickVariables(
        ['C:/jobs/prod.vars', 'C:/jobs/common.vars'],
        first.token
      );

      // prod.vars was first and stays first: its place is its precedence.
      expect(second.filePaths).toEqual([
        'C:/jobs/prod.vars',
        'C:/jobs/common.vars',
      ]);
      expect(second.token).not.toBe(first.token);
    });

    it('returns null when the dialog is cancelled, and keeps the earlier pick', async () => {
      const first = await pickVariables(['C:/jobs/prod.vars']);
      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: true,
        filePaths: [],
      });

      const cancelled = await getHandler('migration:select-variable-files')(
        mockEvent,
        'nomad',
        first.token
      );

      expect(cancelled).toEqual({ success: true, data: null });
      const jobs = await pickJobs();
      const result = await getHandler('migration:convert')(
        mockEvent,
        jobs.token,
        first.token
      );
      expect(result.success).toBe(true);
    });

    it('refuses a source that takes no variable files, without a dialog', async () => {
      const result = await getHandler('migration:select-variable-files')(
        mockEvent,
        'compose'
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe('This source takes no variable files');
      expect(dialog.showOpenDialog).not.toHaveBeenCalled();
    });

    it('refuses an unknown source and a pick to add to that it does not know', async () => {
      const unknown = await getHandler('migration:select-variable-files')(
        mockEvent,
        'swarm'
      );
      expect(unknown.error).toMatch(/unknown migration source/i);

      const expired = await getHandler('migration:select-variable-files')(
        mockEvent,
        'nomad',
        'not-a-token'
      );
      expect(expired.error).toBe(
        'Variable file selection expired: pick the files again'
      );
      expect(dialog.showOpenDialog).not.toHaveBeenCalled();
    });

    it('converts the jobs with the variable files behind the second token', async () => {
      const variables = await pickVariables([
        'C:/jobs/common.vars',
        'C:/jobs/prod.vars',
      ]);
      const jobs = await pickJobs();

      const result = await getHandler('migration:convert')(
        mockEvent,
        jobs.token,
        variables.token
      );

      expect(result.success).toBe(true);
      expect(migrationService.convert).toHaveBeenCalledWith(
        'nomad',
        ['C:/jobs/web.nomad.hcl'],
        { variableFiles: ['C:/jobs/common.vars', 'C:/jobs/prod.vars'] }
      );
    });

    it.each([
      [
        'a path instead of a token',
        'C:/jobs/prod.vars',
        /pick the files again/,
      ],
      ['an empty token', '  ', /Invalid variable file selection/],
      [
        'something that is not text',
        { token: 'x' },
        /Invalid variable file selection/,
      ],
    ])('refuses %s for the variable files', async (_what, token, message) => {
      const jobs = await pickJobs();

      const result = await getHandler('migration:convert')(
        mockEvent,
        jobs.token,
        token
      );

      expect(result.success).toBe(false);
      expect(result.error).toMatch(message);
      expect(migrationService.convert).not.toHaveBeenCalled();
    });

    it('gives single job files the variable files of their own, by index', async () => {
      const filePaths = ['C:/jobs/web.nomad.hcl', 'C:/jobs/api.nomad.hcl'];
      const jobs = await pick('migration:select-files', 'nomad', filePaths);
      const first = await pickVariables(['C:/jobs/b.vars']);
      const own = await pickVariables(['C:/jobs/a.vars'], first.token);

      await getHandler('migration:convert')(
        mockEvent,
        jobs.token,
        undefined,
        [],
        [{ file: 1, token: own.token }]
      );

      expect(migrationService.convert).toHaveBeenCalledWith(
        'nomad',
        filePaths,
        {
          ownVariableFiles: new Map([
            ['C:/jobs/api.nomad.hcl', ['C:/jobs/b.vars', 'C:/jobs/a.vars']],
          ]),
        }
      );
    });

    it('remembers the variable files of as many job files as one pick can have', async () => {
      const filePaths = Array.from({ length: 50 }, (_, i) => `C:/j/${i}.hcl`);
      const jobs = await pick('migration:select-files', 'nomad', filePaths);
      const own = [];
      for (let file = 0; file < filePaths.length; file++) {
        let token: string | undefined;
        for (let i = 0; i < 10; i++) {
          ({ token } = await pickVariables([`C:/j/${file}-${i}.vars`], token));
        }
        own.push({ file, token });
      }

      const result = await getHandler('migration:convert')(
        mockEvent,
        jobs.token,
        undefined,
        [],
        own
      );

      expect(result.success).toBe(true);
      const input = vi.mocked(migrationService.convert).mock.calls[0][2];
      expect(input?.ownVariableFiles?.size).toBe(50);
    });

    it.each([
      ['something that is not a list', () => ({ file: 0 })],
      ['an entry that is nothing', () => [null]],
      ['a file without a token', () => [{ file: 0 }]],
      ['a path for the file', (token: string) => [{ file: 'C:/x.hcl', token }]],
      ['a file that was not picked', (token: string) => [{ file: 1, token }]],
      ['a negative index', (token: string) => [{ file: -1, token }]],
      [
        'one file twice',
        (token: string) => [
          { file: 0, token },
          { file: 0, token },
        ],
      ],
      ['a token it does not know', () => [{ file: 0, token: 'C:/x.vars' }]],
    ])('refuses %s for the files of one job', async (_what, sent) => {
      const jobs = await pickJobs();
      const { token } = await pickVariables(['C:/jobs/prod.vars']);

      const result = await getHandler('migration:convert')(
        mockEvent,
        jobs.token,
        undefined,
        [],
        sent(token)
      );

      expect(result.success).toBe(false);
      expect(result.error).toMatch(
        /^(Invalid variable files|Variable file selection expired: .*)$/
      );
      expect(migrationService.convert).not.toHaveBeenCalled();
    });

    it('converts the jobs with the values typed for their variables', async () => {
      const variables = await pickVariables(['C:/jobs/common.vars']);
      const jobs = await pickJobs();
      const typed = [
        { name: 'image', value: 'nginx:1.27' },
        { name: 'db-password_2', value: '' },
      ];

      await getHandler('migration:convert')(
        mockEvent,
        jobs.token,
        variables.token,
        typed
      );
      // With no variable files, and with nothing typed.
      await getHandler('migration:convert')(mockEvent, jobs.token, null, typed);
      await getHandler('migration:convert')(mockEvent, jobs.token, null, []);

      expect(vi.mocked(migrationService.convert).mock.calls).toEqual([
        [
          'nomad',
          ['C:/jobs/web.nomad.hcl'],
          { variableFiles: ['C:/jobs/common.vars'], variableValues: typed },
        ],
        ['nomad', ['C:/jobs/web.nomad.hcl'], { variableValues: typed }],
        ['nomad', ['C:/jobs/web.nomad.hcl'], {}],
      ]);
    });

    it.each([
      [
        'values that are not a list',
        { image: 'nginx' },
        'Invalid variable values',
      ],
      [
        'more values than a job has variables',
        Array.from({ length: 101 }, (_, i) => ({ name: `v${i}`, value: '' })),
        'Invalid variable values',
      ],
      ['an entry that is nothing', [null], 'Invalid variable name'],
      [
        'a name that could be an option',
        [{ name: '-var-file', value: 'x' }],
        'Invalid variable name',
      ],
      [
        'a name with something else than a name in it',
        [{ name: 'image = "x"\nother', value: 'x' }],
        'Invalid variable name',
      ],
      [
        'two values for one variable',
        [
          { name: 'image', value: 'a' },
          { name: 'image', value: 'b' },
        ],
        'Variable "image" has two values',
      ],
      [
        'a value that is not text',
        [{ name: 'replicas', value: 3 }],
        'The value of variable "replicas" is not text',
      ],
      [
        'a value longer than any value is',
        [{ name: 'cert', value: 'x'.repeat(64 * 1024 + 1) }],
        'The value of variable "cert" is too long',
      ],
    ])('refuses %s', async (_what, typed, message) => {
      const jobs = await pickJobs();

      const result = await getHandler('migration:convert')(
        mockEvent,
        jobs.token,
        undefined,
        typed
      );

      expect(result).toMatchObject({ success: false, error: message });
      expect(migrationService.convert).not.toHaveBeenCalled();
    });

    it('takes no variable values for a source that has no variables', async () => {
      const compose = await pick('migration:select-files', 'compose', [
        'C:/project/docker-compose.yml',
      ]);

      const refused = await getHandler('migration:convert')(
        mockEvent,
        compose.token,
        undefined,
        [{ name: 'image', value: 'nginx' }]
      );
      const plain = await getHandler('migration:convert')(
        mockEvent,
        compose.token,
        undefined,
        []
      );

      expect(refused.error).toBe('This source takes no variable values');
      expect(plain.success).toBe(true);
      expect(migrationService.convert).toHaveBeenCalledTimes(1);
    });

    it('does not lend the variable files of one source to another', async () => {
      const variables = await pickVariables(['C:/jobs/prod.vars']);
      vi.mocked(migrationService.picker).mockReturnValue(composePicker);
      const compose = await pick('migration:select-files', 'compose', [
        'C:/project/docker-compose.yml',
      ]);

      const result = await getHandler('migration:convert')(
        mockEvent,
        compose.token,
        variables.token
      );

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/pick the files again/);
      expect(migrationService.convert).not.toHaveBeenCalled();
    });

    it('forgets the oldest picks of variable files too', async () => {
      const first = await pickVariables(['C:/jobs/first.vars']);
      for (let i = 0; i < 512; i++) {
        await pickVariables([`C:/jobs/${i}.vars`]);
      }
      const jobs = await pickJobs();

      const result = await getHandler('migration:convert')(
        mockEvent,
        jobs.token,
        first.token
      );

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/pick the files again/);
    });
  });

  describe('migration:import', () => {
    it('creates a folder and saves every manifest into it', async () => {
      vi.mocked(manifestDb.importFolder).mockReturnValue({
        folderId: 42,
        manifestIds: [7, 8],
      });

      const result = await getHandler('migration:import')(
        mockEvent,
        validImportArgs
      );

      expect(result).toEqual({
        success: true,
        data: { folderId: 42, manifestIds: [7, 8] },
      });
      expect(manifestDb.importFolder).toHaveBeenCalledWith(
        'my-shop',
        expect.arrayContaining([
          {
            name: 'web-deployment.yaml',
            cluster_context: 'kind-test',
            content: 'kind: Deployment',
          },
        ])
      );
    });

    it('rejects an empty project name', async () => {
      const result = await getHandler('migration:import')(mockEvent, {
        ...validImportArgs,
        projectName: '  ',
      });

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/project name/i);
      expect(manifestDb.importFolder).not.toHaveBeenCalled();
    });

    it('rejects an invalid context name', async () => {
      const result = await getHandler('migration:import')(mockEvent, {
        ...validImportArgs,
        contextName: 'bad context;rm',
      });

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/invalid context/i);
      expect(manifestDb.importFolder).not.toHaveBeenCalled();
    });

    it('rejects an empty manifest list', async () => {
      const result = await getHandler('migration:import')(mockEvent, {
        ...validImportArgs,
        manifests: [],
      });

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/at least one manifest/i);
      expect(manifestDb.importFolder).not.toHaveBeenCalled();
    });

    it('rejects a project name over 100 characters', async () => {
      const result = await getHandler('migration:import')(mockEvent, {
        ...validImportArgs,
        projectName: 'x'.repeat(101),
      });

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/at most 100 characters/);
      expect(manifestDb.importFolder).not.toHaveBeenCalled();
    });

    it('rejects a manifest entry that is not an object', async () => {
      const result = await getHandler('migration:import')(mockEvent, {
        ...validImportArgs,
        manifests: [null],
      });

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/Invalid manifest entry/);
    });

    it('rejects a manifest without a name, or with a name over 200 characters', async () => {
      const unnamed = await getHandler('migration:import')(mockEvent, {
        ...validImportArgs,
        manifests: [{ name: ' ', content: 'kind: Pod' }],
      });
      expect(unnamed.success).toBe(false);
      expect(unnamed.error).toMatch(/Manifest name is required/);

      const long = await getHandler('migration:import')(mockEvent, {
        ...validImportArgs,
        manifests: [{ name: 'n'.repeat(201), content: 'kind: Pod' }],
      });
      expect(long.success).toBe(false);
      expect(long.error).toMatch(/at most 200 characters/);
      expect(manifestDb.importFolder).not.toHaveBeenCalled();
    });

    it('rejects a manifest over 1 MiB', async () => {
      const result = await getHandler('migration:import')(mockEvent, {
        ...validImportArgs,
        manifests: [{ name: 'big.yaml', content: 'x'.repeat(1024 * 1024 + 1) }],
      });

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/too large/);
      expect(manifestDb.importFolder).not.toHaveBeenCalled();
    });

    it('rejects a manifest without content', async () => {
      const result = await getHandler('migration:import')(mockEvent, {
        ...validImportArgs,
        manifests: [{ name: 'web-deployment.yaml', content: '' }],
      });

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/no content/i);
      expect(manifestDb.importFolder).not.toHaveBeenCalled();
    });
  });
});
