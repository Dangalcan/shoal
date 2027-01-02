import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, mainWindow } from '../fixtures/launch';
import { unreachableKubeconfig, writeKubeconfig } from '../fixtures/kubeconfig';
import type { KubeconfigFile } from '../fixtures/kubeconfig';
import { clearToasts } from '../fixtures/toasts';

/**
 * The Migrate page, from both of its sources. No cluster is needed: the
 * import only needs a current context to label the manifests with.
 *
 * Docker Compose: the page either explains that kompose is missing or
 * converts a real compose file with the real kompose, lets the user review
 * it and imports the result into the manifest library. Which of the two runs
 * depends on the machine (the Linux jobs have kompose, the Windows one does
 * not); the other one is skipped.
 *
 * Nomad: a job exported as JSON converts everywhere, with nothing installed.
 * A job file needs the real nomad CLI, which the Linux jobs have; without it
 * the page says what the CLI is for and JSON still works.
 *
 * The native file picker is replaced in the main process by one that answers
 * with the files named here.
 */

const RUN_ID = Date.now().toString(36);
const CONTEXT = 'e2e-migration';
const PROJECT = `e2e-compose-${RUN_ID}`;

const COMPOSE = [
  'services:',
  '  web:',
  '    image: nginx:1.27-alpine',
  '    ports:',
  '      - "8080:80"',
  '  api:',
  '    build: ./api',
  '    image: e2e/api:dev',
  '',
].join('\n');

let userDataDir: string;
let projectDir: string;
let composeFile: string;
let kubeconfig: KubeconfigFile;
let app: ElectronApplication;
let window: Page;

/** The jobs the converter's own tests use, as Nomad 2.1.1 wrote them. */
const NOMAD_FIXTURES = path.join(
  __dirname,
  '../../electron/__tests__/fixtures/nomad'
);
const NOMAD_PROJECT = `e2e-nomad-${RUN_ID}`;

/** Makes the next file picker answer with these files (or cancel). */
async function answerFilePicker(
  picked: string | string[] | null
): Promise<void> {
  await app.evaluate(
    ({ dialog }, files) => {
      dialog.showOpenDialog = async () =>
        files === null
          ? { canceled: true, filePaths: [] }
          : { canceled: false, filePaths: files };
    },
    picked === null || Array.isArray(picked) ? picked : [picked]
  );
}

/** Whether the app finds the nomad CLI on this machine. */
async function nomadFound(): Promise<boolean> {
  return await window.evaluate(async () => {
    const api = (
      window as unknown as {
        electron: {
          getToolStatus: (
            tool: string
          ) => Promise<{ data?: { installed: boolean } }>;
        };
      }
    ).electron;
    return (await api.getToolStatus('nomad')).data?.installed === true;
  });
}

/** Opens the Migrate page afresh, on the Nomad source. */
async function openNomad(): Promise<void> {
  await window.getByRole('link', { name: 'Dashboard' }).click();
  await window.getByRole('link', { name: 'Migrate' }).click();
  await window.getByRole('radio', { name: 'Nomad' }).check();
  await expect(
    window.getByRole('button', { name: 'Select job files' })
  ).toBeVisible();
}

/** Resolves once the kompose check is over: true when kompose was found. */
async function komposeFound(): Promise<boolean> {
  const select = window.getByRole('button', { name: 'Select compose file' });
  const missing = window.locator('.tool-missing');
  await expect(select.or(missing)).toBeVisible({ timeout: 30_000 });
  return select.isVisible();
}

test.beforeAll(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-migration-'));
  projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-compose-'));
  fs.mkdirSync(path.join(projectDir, 'api'));
  fs.writeFileSync(
    path.join(projectDir, 'api', 'Dockerfile'),
    'FROM alpine:3.20\n'
  );
  composeFile = path.join(projectDir, 'docker-compose.yml');
  fs.writeFileSync(composeFile, COMPOSE);
  // Port 1 refuses at once: the dashboard's calls fail without waiting.
  kubeconfig = writeKubeconfig(
    'migration',
    unreachableKubeconfig(CONTEXT, { server: 'https://127.0.0.1:1' })
  );

  app = await launchApp({ userDataDir, env: { KUBECONFIG: kubeconfig.file } });
  window = await mainWindow(app);
  // An import needs the context, which is read after the window opens.
  await expect(
    window.getByRole('button', { name: `Context: ${CONTEXT}` })
  ).toBeVisible();
  await window.getByRole('link', { name: 'Migrate' }).click();
  await expect(
    window.getByRole('heading', { name: 'Migrate to Kubernetes' })
  ).toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
  for (const dir of [userDataDir, projectDir, kubeconfig?.dir]) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('without kompose the page says how to get it @migrate-compose', async () => {
  test.skip(await komposeFound(), 'kompose is installed on this machine');

  const panel = window.locator('.tool-missing');
  await expect(panel.locator('.tool-missing__title')).toHaveText(
    'kompose not found'
  );
  await expect(
    panel.getByRole('button', { name: 'Check again' })
  ).toBeVisible();
  // Checking again on the same machine keeps the explanation up.
  await panel.getByRole('button', { name: 'Check again' }).click();
  await expect(panel).toBeVisible();
  await expect(
    window.getByRole('button', { name: 'Select compose file' })
  ).toHaveCount(0);
});

test('cancelling the file picker leaves the page as it was @migrate-compose', async () => {
  test.skip(!(await komposeFound()), 'kompose is not installed');

  await answerFilePicker(null);
  await window.getByRole('button', { name: 'Select compose file' }).click();
  await expect(
    window.getByRole('button', { name: 'Select compose file' })
  ).toBeEnabled();
  await expect(window.locator('.migration-page__review')).toHaveCount(0);
  await expect(
    window.locator('[data-sonner-toast][data-type="error"]')
  ).toHaveCount(0);
});

test('"Start over" drops a conversion under review @migrate-compose', async () => {
  test.skip(!(await komposeFound()), 'kompose is not installed');

  await answerFilePicker(composeFile);
  await window.getByRole('button', { name: 'Select compose file' }).click();
  const review = window.locator('.migration-page__review');
  await expect(review).toBeVisible({ timeout: 60_000 });

  await window.getByRole('button', { name: 'Start over' }).click();
  await expect(review).toHaveCount(0);
  await expect(
    window.getByRole('button', { name: 'Select compose file' })
  ).toBeEnabled();
});

test('converts a compose file and imports the reviewed manifests @migrate-compose', async () => {
  test.skip(!(await komposeFound()), 'kompose is not installed');

  await answerFilePicker(composeFile);
  await window.getByRole('button', { name: 'Select compose file' }).click();

  // Review: what kompose made of the two services.
  const review = window.locator('.migration-page__review');
  await expect(review).toBeVisible({ timeout: 60_000 });
  await expect(review.locator('.migration-page__review-source')).toContainText(
    composeFile
  );
  const manifests = review.locator('.migration-page__manifest');
  const kinds = await manifests
    .locator('.migration-page__manifest-kind')
    .allInnerTexts();
  expect(kinds).toContain('Deployment');
  expect(kinds).toContain('Service');
  const total = kinds.length;

  // The api service has no ports, so kompose warns that it gets no Service.
  await expect(
    review.locator('.migration-page__warnings--kompose')
  ).toContainText('Service "api" won\'t be created');

  // The api image is built locally: the cluster could not pull it.
  await expect(
    review.locator('.migration-page__warnings', {
      hasText: 'Locally built images',
    })
  ).toContainText('e2e/api:dev');
  await expect(review.locator('.migration-page__hint')).toContainText(CONTEXT);

  // Leave the api Deployment out of the import.
  const api = manifests.filter({
    has: window.locator('.migration-page__manifest-name', {
      hasText: /^api-/,
    }),
  });
  await expect(api.first()).toBeVisible();
  const excluded = await api.count();
  for (let i = 0; i < excluded; i++) {
    await api.first().getByTitle('Exclude from import').click();
  }
  const imported = total - excluded;
  await expect(manifests).toHaveCount(imported);

  await window.locator('#migration-project-name').fill(PROJECT);
  await window
    .getByRole('button', { name: `Import ${imported} manifests` })
    .click();

  await expect(window.locator('.migration-page__done-title')).toHaveText(
    'Migration imported'
  );
  // In a small window the notifications cover the button while they are open,
  // and they stay open if the one of the import comes in under the pointer.
  await clearToasts(window);
  await window.getByRole('button', { name: 'Open Manifests' }).click();

  // The library has a folder named after the project with the manifests,
  // labelled with the context they were imported for.
  await expect(
    window.locator('h1', { hasText: 'Manifest Manager' })
  ).toBeVisible();
  await window.locator('.folder-card', { hasText: PROJECT }).click();
  const cards = window.locator('.manifest-card');
  await expect(cards).toHaveCount(imported);
  await expect(cards.filter({ hasText: `Context: ${CONTEXT}` })).toHaveCount(
    imported
  );
  const titles = await cards.locator('h3').allInnerTexts();
  expect(titles.filter((title) => title.startsWith('api-'))).toEqual([]);
  expect(titles).toContain('web-deployment.yaml');
});

test('a compose file kompose cannot convert is refused with its reason @migrate-compose', async () => {
  await window.getByRole('link', { name: 'Dashboard' }).click();
  await window.getByRole('link', { name: 'Migrate' }).click();
  test.skip(!(await komposeFound()), 'kompose is not installed');
  // kompose warns about the `version:` first and says why it stops last.
  const broken = path.join(projectDir, 'broken-compose.yml');
  fs.writeFileSync(
    broken,
    [
      'version: "3"',
      'services:',
      '  worker:',
      '    image: busybox',
      '    restart: "on-failure:3"',
      '',
    ].join('\n')
  );

  await answerFilePicker(broken);
  await window.getByRole('button', { name: 'Select compose file' }).click();

  const toast = window.locator('[data-sonner-toast][data-type="error"]');
  await expect(toast).toContainText('Conversion failed', { timeout: 60_000 });
  await expect(toast.locator('[data-description]')).toHaveText(
    /^kompose: .*Unknown restart policy on-failure:3 for service worker$/
  );
  await expect(window.locator('.migration-page__review')).toHaveCount(0);
});

test('Nomad jobs exported as JSON are converted, reviewed and imported @migrate-nomad', async () => {
  const notAJob = path.join(projectDir, 'notes.json');
  fs.writeFileSync(notAJob, JSON.stringify({ hello: 'world' }));
  await openNomad();

  await answerFilePicker([path.join(NOMAD_FIXTURES, 'web.json'), notAJob]);
  await window.getByRole('button', { name: 'Select job files' }).click();

  const review = window.locator('.migration-page__review');
  await expect(review).toBeVisible({ timeout: 60_000 });
  await expect(review.locator('.migration-page__review-source')).toContainText(
    'Converted the job web into 6 Kubernetes resources.'
  );
  // The file that is not a job is named, with the reason.
  await expect(
    review.getByRole('region', { name: 'Files left out (1)' })
  ).toContainText('notes.json: This is not a Nomad job: it has no ID');
  // What the user must read first: the credentials that were not copied.
  await expect(
    review.getByRole('region', { name: /^Security \(\d+\)$/ })
  ).toContainText('registry credentials');
  await expect(
    review.getByRole('region', { name: /^Not converted \(\d+\)$/ })
  ).toBeVisible();

  const manifests = review.locator('.migration-page__manifest');
  await expect(manifests).toHaveCount(6);
  const kinds = await manifests
    .locator('.migration-page__manifest-kind')
    .allInnerTexts();
  expect(kinds.sort()).toEqual([
    'ConfigMap',
    'Deployment',
    'PersistentVolumeClaim',
    'Secret',
    'Service',
    'Service',
  ]);
  // The workload says how many of the warnings are about it.
  await expect(
    manifests
      .filter({ hasText: 'web-deployment.yaml' })
      .locator('.migration-page__manifest-warnings')
  ).toContainText('warnings');
  // The registry password of the job is nowhere on the page.
  await manifests.filter({ hasText: 'web-deployment.yaml' }).click();
  await expect(review).not.toContainText('robot');

  await window.locator('#migration-project-name').fill(NOMAD_PROJECT);
  await window.getByRole('button', { name: 'Import 6 manifests' }).click();
  await expect(window.locator('.migration-page__done-title')).toHaveText(
    'Migration imported'
  );
  // In a small window the notifications cover the button while they are open,
  // and they stay open if the one of the import comes in under the pointer.
  await clearToasts(window);
  await window.getByRole('button', { name: 'Open Manifests' }).click();
  await window.locator('.folder-card', { hasText: NOMAD_PROJECT }).click();
  await expect(window.locator('.manifest-card')).toHaveCount(6);
});

test('a conversion takes away what the one before said @migrate-nomad', async () => {
  const notAJob = path.join(projectDir, 'not-a-job.json');
  fs.writeFileSync(notAJob, JSON.stringify({ hello: 'world' }));
  await openNomad();
  const select = window.getByRole('button', { name: 'Select job files' });
  const failure = window
    .locator('[data-sonner-toast][data-type="error"]')
    .filter({ hasText: 'not-a-job.json' });

  await answerFilePicker(notAJob);
  await select.click();
  await expect(failure).toContainText('This is not a Nomad job');

  await answerFilePicker(path.join(NOMAD_FIXTURES, 'web.json'));
  await select.click();
  const review = window.locator('.migration-page__review');
  await expect(review).toBeVisible({ timeout: 60_000 });
  // By itself it stays for 4 seconds.
  await expect(failure).toHaveCount(0, { timeout: 1500 });
  await review.getByRole('button', { name: 'Start over' }).click();
});

test('without the nomad CLI the page says what it is for @migrate-nomad', async () => {
  await openNomad();
  test.skip(await nomadFound(), 'nomad is installed on this machine');

  const notice = window.locator('.tool-missing');
  await expect(notice.locator('.tool-missing__title')).toHaveText(
    'nomad not found'
  );
  await expect(notice).toContainText('jobs exported as JSON');
  // It is a notice, not a wall: JSON needs no CLI.
  await expect(
    window.getByRole('button', { name: 'Select job files' })
  ).toBeEnabled();
});

test('a Nomad job file is converted with the nomad CLI @migrate-nomad', async () => {
  await openNomad();
  test.skip(!(await nomadFound()), 'nomad is not installed');
  await expect(window.locator('.tool-missing')).toHaveCount(0);

  // The job reads conf/app.conf, beside it, with file().
  await answerFilePicker(path.join(NOMAD_FIXTURES, 'web.nomad.hcl'));
  await window.getByRole('button', { name: 'Select job files' }).click();

  const review = window.locator('.migration-page__review');
  await expect(review).toBeVisible({ timeout: 60_000 });
  await expect(review.locator('.migration-page__manifest')).toHaveCount(6);
  await expect(
    review.getByRole('region', { name: /^Security \(\d+\)$/ })
  ).toContainText('web.nomad.hcl reads files of this computer');
  // What file() read went into the ConfigMap.
  await review
    .locator('.migration-page__manifest')
    .filter({ hasText: 'web-server-configmap.yaml' })
    .getByRole('button', { name: /web-server-configmap\.yaml/ })
    .click();
  await expect(
    review.getByLabel('YAML of web-server-configmap.yaml')
  ).toHaveValue(/listen 8080;/);
});

test('a job file with variables is converted with its variable files @migrate-nomad', async () => {
  await openNomad();
  test.skip(!(await nomadFound()), 'nomad is not installed');
  const jobFile = path.join(projectDir, 'shop.nomad.hcl');
  fs.writeFileSync(
    jobFile,
    [
      'variable "image" {',
      '  type = string',
      '}',
      'variable "replicas" {',
      '  type = number',
      '}',
      'job "shop" {',
      '  group "web" {',
      '    count = var.replicas',
      '    task "server" {',
      '      driver = "docker"',
      '      config {',
      '        image = var.image',
      '      }',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n')
  );
  const common = path.join(projectDir, 'common.vars.hcl');
  fs.writeFileSync(common, 'image = "nginx:1.27"\nreplicas = 1\n');
  const prod = path.join(projectDir, 'prod.vars.json');
  fs.writeFileSync(prod, '{ "replicas": 3 }\n');
  const stray = path.join(projectDir, 'stray.vars.hcl');
  fs.writeFileSync(stray, 'datacenter = "dc1"\n');
  const variableFiles = window.getByRole('list', { name: 'Variable files' });
  const selectJobs = window.getByRole('button', { name: 'Select job files' });

  const review = window.locator('.migration-page__review');

  // Without them the job is left out, and the reason names what is missing.
  await answerFilePicker(jobFile);
  await selectJobs.click();
  await expect(
    review.getByRole('region', { name: 'Files left out (1)' })
  ).toContainText(
    'shop.nomad.hcl: The variables "image", "replicas" have no value.',
    { timeout: 60_000 }
  );
  await expect(review.locator('.migration-page__manifest')).toHaveCount(0);
  await review.getByRole('button', { name: 'Start over' }).click();

  // A file that sets what the job does not declare: Nomad's own rule.
  await answerFilePicker([common, stray]);
  await window.getByRole('button', { name: 'Add variable files' }).click();
  await expect(variableFiles.getByRole('listitem')).toHaveText([
    'common.vars.hcl',
    'stray.vars.hcl',
  ]);
  await answerFilePicker(jobFile);
  await selectJobs.click();
  await expect(
    review.getByRole('region', { name: 'Files left out (1)' })
  ).toContainText(
    'A variable file sets "datacenter", which this job does not declare',
    { timeout: 60_000 }
  );
  await review.getByRole('button', { name: 'Start over' }).click();

  // The right ones, in two picks: the second comes after and wins.
  await window.getByRole('button', { name: 'Remove all' }).click();
  await answerFilePicker(common);
  await window.getByRole('button', { name: 'Add variable files' }).click();
  await expect(variableFiles.getByRole('listitem')).toHaveText([
    'common.vars.hcl',
  ]);
  await answerFilePicker(prod);
  await window.getByRole('button', { name: 'Add more' }).click();
  await expect(variableFiles.getByRole('listitem')).toHaveText([
    'common.vars.hcl',
    'prod.vars.json',
  ]);

  await answerFilePicker(jobFile);
  await selectJobs.click();
  await expect(review).toBeVisible({ timeout: 60_000 });
  await expect(review.locator('.migration-page__review-source')).toContainText(
    'with the values of common.vars.hcl, prod.vars.json.'
  );
  await expect(
    review.getByRole('region', { name: /^Security \(\d+\)$/ })
  ).toContainText(
    'shop.nomad.hcl was read with the values of common.vars.hcl, prod.vars.json'
  );
  await review
    .locator('.migration-page__manifest')
    .filter({ hasText: 'shop-deployment.yaml' })
    .getByRole('button', { name: /shop-deployment\.yaml/ })
    .click();
  const yaml = review.getByLabel('YAML of shop-deployment.yaml');
  await expect(yaml).toHaveValue(/image: nginx:1\.27/);
  // 1 in the first file, 3 in the second.
  await expect(yaml).toHaveValue(/replicas: 3/);

  // They stay for the next jobs, until they are removed.
  await window.getByRole('button', { name: 'Start over' }).click();
  await expect(variableFiles.getByRole('listitem')).toHaveCount(2);
  await window.getByRole('button', { name: 'Remove all' }).click();
  await expect(
    window.getByRole('button', { name: 'Add variable files' })
  ).toBeVisible();
});

test('jobs with variable files of their own are converted together @migrate-nomad', async () => {
  await openNomad();
  test.skip(!(await nomadFound()), 'nomad is not installed');
  const write = (name: string, text: string) => {
    const file = path.join(projectDir, name);
    fs.writeFileSync(file, text);
    return file;
  };
  const jobFile = (name: string, variable: string) =>
    write(
      `${name}.nomad.hcl`,
      [
        `variable "${variable}" {`,
        '  type = string',
        '}',
        `job "${name}" {`,
        '  group "main" {',
        '    task "server" {',
        '      driver = "docker"',
        '      config {',
        `        image = var.${variable}`,
        '      }',
        '    }',
        '  }',
        '}',
        '',
      ].join('\n')
    );
  const jobs = [jobFile('front', 'front_image'), jobFile('back', 'back_image')];
  const front = write('front.vars', 'front_image = "nginx:1.27"\n');
  const back = write('back.vars', 'back_image = "redis:7"\n');
  const backLater = write('later.vars', 'back_image = "redis:8"\n');

  // For every job, the file of one is wrong for the other.
  await answerFilePicker(back);
  await window.getByRole('button', { name: 'Add variable files' }).click();
  await answerFilePicker(jobs);
  await window.getByRole('button', { name: 'Select job files' }).click();
  const review = window.locator('.migration-page__review');
  await expect(
    review.getByRole('region', { name: 'Files left out (1)' })
  ).toContainText(
    'front.nomad.hcl: A variable file sets "back_image", which this job does not declare',
    { timeout: 60_000 }
  );

  // Each to its own job, and a later file for one of them.
  await review
    .getByRole('button', { name: 'Remove the variable files of every job' })
    .click();
  for (const [name, file] of [
    ['front', front],
    ['back', back],
    ['back', backLater],
  ]) {
    await answerFilePicker(file);
    await review
      .getByRole('button', { name: `Add variable files to ${name}.nomad.hcl` })
      .click();
    await expect(
      review.getByRole('list', { name: `Variable files of ${name}.nomad.hcl` })
    ).toContainText(path.basename(file));
  }
  await review
    .getByRole('button', { name: 'Convert with these files' })
    .click();

  const manifests = review.locator('.migration-page__manifest');
  await expect(manifests).toHaveCount(2, { timeout: 60_000 });
  await expect(
    review.getByRole('region', { name: /^Files left out/ })
  ).toHaveCount(0);
  for (const [name, image] of [
    ['front', /image: nginx:1\.27/],
    ['back', /image: redis:8/],
  ] as const) {
    await manifests
      .getByRole('button', { name: `${name}-deployment.yaml` })
      .first()
      .click();
    await expect(
      review.getByLabel(`YAML of ${name}-deployment.yaml`)
    ).toHaveValue(image);
  }
  await review.getByRole('button', { name: 'Start over' }).click();
});

test('the values a job file lacks are typed on the page @migrate-nomad', async () => {
  await openNomad();
  test.skip(!(await nomadFound()), 'nomad is not installed');
  const jobFile = path.join(projectDir, 'typed.nomad.hcl');
  fs.writeFileSync(
    jobFile,
    [
      'variable "image" {',
      '  type = string',
      '}',
      'variable "replicas" {',
      '  type = number',
      '}',
      'variable "zones" {',
      '  type = list(string)',
      '}',
      'job "typed" {',
      '  datacenters = var.zones',
      '  group "web" {',
      '    count = var.replicas',
      '    task "server" {',
      '      driver = "docker"',
      '      config {',
      '        image = var.image',
      '      }',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n')
  );
  // One file of its own sets one of the three.
  const zones = path.join(projectDir, 'zones.vars.json');
  fs.writeFileSync(zones, '{ "zones": ["dc1"] }\n');
  await answerFilePicker(zones);
  await window.getByRole('button', { name: 'Add variable files' }).click();
  await expect(
    window.getByRole('list', { name: 'Variable files' }).getByRole('listitem')
  ).toHaveText(['zones.vars.json']);

  await answerFilePicker(jobFile);
  await window.getByRole('button', { name: 'Select job files' }).click();
  const review = window.locator('.migration-page__review');
  const leftOut = review.getByRole('region', { name: 'Files left out (1)' });
  const values = review.getByRole('region', { name: 'Values for variables' });

  // Nothing is converted yet, and the page asks for what no file sets.
  await expect(leftOut).toContainText(
    'typed.nomad.hcl: The variables "image", "replicas" have no value.',
    { timeout: 60_000 }
  );
  await expect(review.locator('.migration-page__review-source')).toHaveText(
    'No job could be converted yet.'
  );
  await expect(values.getByRole('textbox')).toHaveCount(2);
  await expect(review.getByRole('button', { name: /^Import/ })).toHaveCount(0);
  const convertAgain = values.getByRole('button', { name: 'Convert again' });
  await expect(convertAgain).toBeDisabled();

  // A value of the wrong kind: Nomad's reason, and the fields stay.
  await values.getByLabel('image').fill('nginx:1.27');
  await values.getByLabel('replicas').fill('three');
  await convertAgain.click();
  await expect(leftOut).toContainText(
    'The value typed for "replicas" is not what the job expects: a number is required.',
    { timeout: 60_000 }
  );
  await expect(values.getByLabel('image')).toHaveValue('nginx:1.27');

  await values.getByLabel('replicas').fill('2');
  await values.getByLabel('replicas').press('Enter');
  await expect(review.locator('.migration-page__manifest')).toHaveCount(1, {
    timeout: 60_000,
  });
  await expect(values).toHaveCount(0);
  await expect(review.locator('.migration-page__review-source')).toContainText(
    'with the values of zones.vars.json and the values typed for image, replicas.'
  );
  await expect(
    review.getByRole('region', { name: /^Security \(\d+\)$/ })
  ).toContainText(
    'typed.nomad.hcl was read with the values of zones.vars.json and the values typed for "image", "replicas"'
  );
  await review
    .locator('.migration-page__manifest')
    .getByRole('button', { name: /typed-deployment\.yaml/ })
    .click();
  const yaml = review.getByLabel('YAML of typed-deployment.yaml');
  await expect(yaml).toHaveValue(/image: nginx:1\.27/);
  await expect(yaml).toHaveValue(/replicas: 2/);

  // What was typed is gone with the conversion; the variable files stay.
  await review.getByRole('button', { name: 'Start over' }).click();
  await window.getByRole('button', { name: 'Remove all' }).click();
});

test('a job file Nomad does not accept is refused with its reason @migrate-nomad', async () => {
  await openNomad();
  test.skip(!(await nomadFound()), 'nomad is not installed');
  const broken = path.join(projectDir, 'broken.nomad.hcl');
  fs.writeFileSync(broken, 'job "broken" {\n  group "app" {\n');

  await answerFilePicker(broken);
  await window.getByRole('button', { name: 'Select job files' }).click();

  await expect(
    window.locator('[data-sonner-toast][data-type="error"]')
  ).toContainText('broken.nomad.hcl: line');
  await expect(window.locator('.migration-page__review')).toHaveCount(0);
});
