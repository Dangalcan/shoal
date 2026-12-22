/**
 * Tool environment
 *
 * A tool Shoal runs gets the app's environment, which is what most of them
 * need: kubectl reads KUBECONFIG, docker reads DOCKER_HOST. Some tools read
 * more than they should from it. `nomad job run -output`, up to Nomad 1.9,
 * copies VAULT_TOKEN and CONSUL_HTTP_TOKEN into the job it prints, and every
 * version takes values for the variables of a job file from NOMAD_VAR_*.
 *
 * For those, `minimalToolEnv` keeps only what a program needs to start and
 * to find its way around: where programs are, where the user's home and the
 * temporary folder are, and the locale.
 */

const KEPT = new Set([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'WINDIR',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'LANG',
  'LC_ALL',
]);

/**
 * `env` without anything a tool could take for configuration or credentials.
 * Names are compared without case, as Windows does (`Path`).
 */
export function minimalToolEnv(
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const minimal: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && KEPT.has(name.toUpperCase())) {
      minimal[name] = value;
    }
  }
  return minimal;
}
