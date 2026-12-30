/**
 * Branch coverage for ComposeConverter: input validation, unusual kompose
 * output (empty documents, List items that are not objects, resources
 * without kind or name), logfmt-style warnings, what is said of a kompose that
 * fails and compose services that are declared without a body.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs/promises';
import { describeExecError, safeExec } from '../utils/safe-exec';
import { ComposeConverter } from '../services/migration/compose-converter';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('../utils/safe-exec', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/safe-exec')>()),
  safeExec: vi.fn(),
}));

vi.mock('fs/promises', () => {
  const stat = vi.fn();
  const readFile = vi.fn();
  return { default: { stat, readFile }, stat, readFile };
});

const COMPOSE_PATH = '/project/docker-compose.yaml';

const DEPLOYMENT = `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
`;

function mockFile(compose = 'services:\n  web:\n    image: nginx\n') {
  vi.mocked(fs.stat).mockResolvedValue({
    isFile: () => true,
    size: 128,
  } as Awaited<ReturnType<typeof fs.stat>>);
  vi.mocked(fs.readFile).mockResolvedValue(Buffer.from(compose));
}

function komposeAnswers(stdout: string, stderr = '') {
  vi.mocked(safeExec).mockResolvedValue({ stdout, stderr });
}

/** Fails as safeExec does when the process ends with an error. */
function komposeFails(
  stderr: string,
  how: Record<string, unknown> = { code: 1 }
) {
  const failure = Object.assign(new Error('Command failed: kompose convert'), {
    ...how,
    stderr,
  });
  vi.mocked(safeExec).mockRejectedValue(
    Object.assign(describeExecError('kompose', failure), { stderr })
  );
}

describe('ComposeConverter (branches)', () => {
  let service: ComposeConverter;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new ComposeConverter();
  });

  describe('compose file validation', () => {
    it.each([
      ['an empty path', ''],
      ['a blank path', '   '],
      ['a non-string path', 42 as unknown as string],
    ])('rejects %s before touching the disk', async (_label, filePath) => {
      await expect(service.convert([filePath])).rejects.toThrow(
        'Compose file path is required'
      );
      expect(fs.stat).not.toHaveBeenCalled();
      expect(safeExec).not.toHaveBeenCalled();
    });

    it('accepts the extension in any case', async () => {
      mockFile();
      komposeAnswers(DEPLOYMENT);

      const result = await service.convert(['/project/COMPOSE.YML']);

      expect(result.manifests).toHaveLength(1);
    });

    it('rejects a path that is a directory', async () => {
      vi.mocked(fs.stat).mockResolvedValue({
        isFile: () => false,
        size: 0,
      } as Awaited<ReturnType<typeof fs.stat>>);

      await expect(service.convert([COMPOSE_PATH])).rejects.toThrow(
        `Not a file: ${COMPOSE_PATH}`
      );
      expect(safeExec).not.toHaveBeenCalled();
    });
  });

  describe('kompose output parsing', () => {
    it('skips empty and scalar YAML documents', async () => {
      mockFile();
      komposeAnswers(`---\n---\njust a string\n---\n42\n---${DEPLOYMENT}`);

      const result = await service.convert([COMPOSE_PATH]);

      expect(result.manifests.map((m) => m.fileName)).toEqual([
        'web-deployment.yaml',
      ]);
    });

    it('drops List items that are not objects', async () => {
      mockFile();
      komposeAnswers(
        [
          'apiVersion: v1',
          'kind: List',
          'items:',
          '  - null',
          '  - plain-text',
          '  - kind: Service',
          '    metadata:',
          '      name: web',
        ].join('\n')
      );

      const result = await service.convert([COMPOSE_PATH]);

      expect(result.manifests).toHaveLength(1);
      expect(result.manifests[0]).toMatchObject({
        kind: 'Service',
        name: 'web',
      });
    });

    it('keeps a List document without an items array as one resource', async () => {
      mockFile();
      komposeAnswers('kind: List\nmetadata:\n  name: odd\n');

      const result = await service.convert([COMPOSE_PATH]);

      expect(result.manifests).toEqual([
        expect.objectContaining({
          kind: 'List',
          name: 'odd',
          fileName: 'odd-list.yaml',
        }),
      ]);
    });

    it('names resources without kind or name by position', async () => {
      mockFile();
      komposeAnswers(
        [
          'apiVersion: v1',
          'data:',
          '  a: b',
          '---',
          'kind: ""',
          'metadata:',
          '  name: ""',
          '---',
          'kind: 7',
          'metadata:',
          '  name: 9',
        ].join('\n')
      );

      const result = await service.convert([COMPOSE_PATH]);

      expect(
        result.manifests.map(({ kind, name, fileName }) => ({
          kind,
          name,
          fileName,
        }))
      ).toEqual([
        {
          kind: 'Resource',
          name: 'resource-1',
          fileName: 'resource-1-resource.yaml',
        },
        {
          kind: 'Resource',
          name: 'resource-2',
          fileName: 'resource-2-resource.yaml',
        },
        {
          kind: 'Resource',
          name: 'resource-3',
          fileName: 'resource-3-resource.yaml',
        },
      ]);
      expect(result.manifests[0].content).toContain('apiVersion: v1');
    });
  });

  describe('kompose warnings', () => {
    it('reads logfmt warnings and errors, quoted or not, without duplicates', async () => {
      mockFile();
      komposeAnswers(
        DEPLOYMENT,
        [
          'time="2026-01-01T00:00:00Z" level=warning msg="Volume mount on the host is not supported"',
          'time="2026-01-01T00:00:00Z" level=error msg=Unsupported key network_mode',
          'time="2026-01-01T00:00:00Z" level=warning msg="Volume mount on the host is not supported"',
          'time="2026-01-01T00:00:00Z" level=warning',
          'time="2026-01-01T00:00:00Z" level=info msg="Kubernetes file created"',
          'ERRO[0001] Could not parse the env file ',
        ].join('\r\n')
      );

      const result = await service.convert([COMPOSE_PATH]);

      expect(result.warnings).toEqual([
        'Volume mount on the host is not supported',
        'Unsupported key network_mode',
        'Could not parse the env file',
      ]);
    });

    describe('of kompose 1.38', () => {
      /**
       * What kompose 1.38.0 writes to a stderr that is not a terminal for a
       * compose file with a `version:`, a service called Web_Front and two
       * services without ports. Only the folder of the file is changed.
       */
      const KOMPOSE_1_38_STDERR = [
        '\u001b[33mWARN\u001b[0m C:\\project\\docker-compose.yaml: the attribute `version` is obsolete, it will be ignored, please remove it to avoid potential confusion ',
        '\u001b[36mINFO\u001b[0m Service name in docker-compose has been changed from "web_front" to "web-front" ',
        "\u001b[33mWARN\u001b[0m Service \"db\" won't be created because 'ports' is not specified ",
        "\u001b[33mWARN\u001b[0m Service \"worker\" won't be created because 'ports' is not specified ",
        '\u001b[33mWARN\u001b[0m Volume mount on the host "C:\\\\project\\\\data" isn\'t supported - ignoring path on the host ',
        '\u001b[33mWARN\u001b[0m Skip file in path /var/run/docker.sock       ',
        '',
      ].join('\n');

      it('reads coloured warnings, leaves out info lines and joins the services without ports', async () => {
        mockFile();
        komposeAnswers(DEPLOYMENT, KOMPOSE_1_38_STDERR);

        const result = await service.convert([COMPOSE_PATH]);

        expect(result.warnings).toEqual([
          'C:\\project\\docker-compose.yaml: the attribute `version` is obsolete, it will be ignored, please remove it to avoid potential confusion',
          'Services "db", "worker" won\'t be created because \'ports\' is not specified',
          'Volume mount on the host "C:\\\\project\\\\data" isn\'t supported - ignoring path on the host',
          'Skip file in path /var/run/docker.sock',
        ]);
      });

      it('keeps the words of kompose for a single service without ports', async () => {
        mockFile();
        komposeAnswers(
          DEPLOYMENT,
          "\u001b[33mWARN\u001b[0m Service \"db\" won't be created because 'ports' is not specified \n"
        );

        const result = await service.convert([COMPOSE_PATH]);

        expect(result.warnings).toEqual([
          "Service \"db\" won't be created because 'ports' is not specified",
        ]);
      });

      it('reads errors that do not stop the conversion', async () => {
        mockFile();
        // kompose 1.38 only has these for images it pushes, which Shoal does
        // not ask for: the text is from its source, the format is the same.
        komposeAnswers(
          DEPLOYMENT,
          "\u001b[31mERRO\u001b[0m Unable to push image 'api' to registry 'docker.io'. Error: denied \n"
        );

        const result = await service.convert([COMPOSE_PATH]);

        expect(result.warnings).toEqual([
          "Unable to push image 'api' to registry 'docker.io'. Error: denied",
        ]);
      });
    });
  });

  describe('a kompose that fails', () => {
    /**
     * What kompose 1.38.0 writes to a stderr that is not a terminal before it
     * exits with 1. Only the folder of the file is changed.
     */
    const VERSION_WARNING =
      '\u001b[33mWARN\u001b[0m C:\\project\\docker-compose.yaml: the attribute `version` is obsolete, it will be ignored, please remove it to avoid potential confusion \n';

    it('gives the reason it stopped, not the warnings before it', async () => {
      mockFile();
      komposeFails(
        VERSION_WARNING +
          "\u001b[33mWARN\u001b[0m Service \"worker\" won't be created because 'ports' is not specified \n" +
          '\u001b[31mFATA\u001b[0m Error transforming Kubernetes objects: k.UpdateController failed: updateTemplate failed: Unknown restart policy on-failure:3 for service worker \n'
      );

      await expect(service.convert([COMPOSE_PATH])).rejects.toThrow(
        /^kompose: Error transforming Kubernetes objects: k\.UpdateController failed: updateTemplate failed: Unknown restart policy on-failure:3 for service worker$/
      );
    });

    it.each([
      [
        'one problem',
        '\u001b[31mFATA\u001b[0m Unable to load files: decoding failed due to the following error(s):\n\n' +
          '\'services[worker].deploy.resources.limits.cpus\' strconv.ParseFloat: parsing "lots": invalid syntax \n',
        'kompose: Unable to load files: decoding failed due to the following error(s): ' +
          '\'services[worker].deploy.resources.limits.cpus\' strconv.ParseFloat: parsing "lots": invalid syntax',
      ],
      [
        'several problems',
        '\u001b[31mFATA\u001b[0m Unable to load files: decoding failed due to the following error(s):\n\n' +
          '\'services[worker].deploy.resources.limits.cpus\' strconv.ParseFloat: parsing "lots": invalid syntax\n' +
          "'services[other].deploy.resources.limits.memory' invalid size: 'much' \n",
        'kompose: Unable to load files: decoding failed due to the following error(s): ' +
          '\'services[worker].deploy.resources.limits.cpus\' strconv.ParseFloat: parsing "lots": invalid syntax; ' +
          "'services[other].deploy.resources.limits.memory' invalid size: 'much'",
      ],
      [
        'an indented problem',
        '\u001b[31mFATA\u001b[0m Unable to load files: yaml: unmarshal errors:\n' +
          '  line 1: cannot unmarshal !!str `just text` into cli.named \n',
        'kompose: Unable to load files: yaml: unmarshal errors: line 1: cannot unmarshal !!str `just text` into cli.named',
      ],
    ])(
      'keeps the lines after the first one: %s',
      async (_label, fatal, message) => {
        mockFile();
        komposeFails(VERSION_WARNING + fatal);

        await expect(service.convert([COMPOSE_PATH])).rejects.toThrow(
          expect.objectContaining({ message })
        );
      }
    );

    it('reads a reason with neither colour nor warnings before it', async () => {
      mockFile();
      komposeFails(
        'FATA[0000] Unable to load files: empty compose file     \r\n'
      );

      await expect(service.convert([COMPOSE_PATH])).rejects.toThrow(
        /^kompose: Unable to load files: empty compose file$/
      );
    });

    it.each([
      [
        'is not installed',
        '',
        { code: 'ENOENT' },
        'kompose is not installed or not on the PATH',
      ],
      [
        'takes too long, after a warning',
        VERSION_WARNING,
        { killed: true, signal: 'SIGTERM' },
        'kompose did not answer in time',
      ],
      [
        // kompose 1.38.0 too, for a command it does not have.
        'fails without a FATA line',
        'unknown command "nope" for "kompose"\n',
        { code: 1 },
        'kompose: unknown command "nope" for "kompose"',
      ],
    ])(
      'keeps the message of safeExec when kompose %s',
      async (_label, stderr, how, message) => {
        mockFile();
        komposeFails(stderr, how);

        await expect(service.convert([COMPOSE_PATH])).rejects.toThrow(
          expect.objectContaining({ message })
        );
      }
    );
  });

  describe('locally built images', () => {
    it('ignores services declared without a body', async () => {
      mockFile(
        'services:\n  empty:\n  scalar: just-text\n  api:\n    build: .\n'
      );
      komposeAnswers(DEPLOYMENT);

      const result = await service.convert([COMPOSE_PATH]);

      expect(result.locallyBuiltImages).toEqual(['api']);
    });

    it('uses the service name when the image is blank', async () => {
      mockFile('services:\n  api:\n    build: .\n    image: ""\n');
      komposeAnswers(DEPLOYMENT);

      const result = await service.convert([COMPOSE_PATH]);

      expect(result.locallyBuiltImages).toEqual(['api']);
    });

    it('names the images as the manifests ask for them', async () => {
      mockFile(
        [
          'services:',
          '  My_App.v2:',
          '    build: .',
          '  worker:',
          '    build: .',
          '    image: shop-worker:${TAG:-latest}',
          '  report:',
          '    build: .',
          '    image: ${REGISTRY:-localhost:5000}/report:1.0',
          '  once:',
          '    build: .',
          '    image: shop-once:${TAG:-latest}',
          '',
        ].join('\n')
      );
      // What kompose 1.38 writes for that file, cut down to what is read.
      komposeAnswers(`
kind: Service
metadata:
  name: my-app-v2
  labels: { io.kompose.service: my-app-v2 }
spec:
  ports: [{ port: 80 }]
---
kind: Deployment
metadata:
  name: my-app-v2
  labels: { io.kompose.service: my-app-v2 }
spec:
  template: { spec: { containers: [{ image: my-app-v2 }] } }
---
kind: StatefulSet
metadata:
  name: worker
  labels: { io.kompose.service: worker }
spec:
  template: { spec: { containers: [{ image: shop-worker:latest }] } }
---
kind: CronJob
metadata:
  name: report
  labels: { io.kompose.service: report }
spec:
  jobTemplate:
    spec:
      template:
        spec: { containers: [{ image: localhost:5000/report:1.0 }] }
---
kind: Pod
metadata:
  name: once
  labels: { io.kompose.service: once }
spec:
  containers: [{ image: shop-once:latest }]
`);

      const result = await service.convert([COMPOSE_PATH]);

      expect(result.locallyBuiltImages).toEqual([
        'my-app-v2',
        'shop-worker:latest',
        'localhost:5000/report:1.0',
        'shop-once:latest',
      ]);
    });

    it('lists once an image that several services build', async () => {
      mockFile(
        'services:\n' +
          '  web:\n    build: .\n    image: shop:dev\n' +
          '  worker:\n    build: .\n    image: shop:dev\n'
      );
      komposeAnswers(DEPLOYMENT);

      const result = await service.convert([COMPOSE_PATH]);

      expect(result.locallyBuiltImages).toEqual(['shop:dev']);
    });

    it('returns no local images when services is not a mapping', async () => {
      mockFile('services: web\n');
      komposeAnswers(DEPLOYMENT);

      const result = await service.convert([COMPOSE_PATH]);

      expect(result.locallyBuiltImages).toEqual([]);
    });

    it('returns no local images when the compose file has no services', async () => {
      mockFile('version: "3"\n');
      komposeAnswers(DEPLOYMENT);

      const result = await service.convert([COMPOSE_PATH]);

      expect(result.locallyBuiltImages).toEqual([]);
    });
  });
});
