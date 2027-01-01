/**
 * The KUBECONFIG that Shoal was started with, which is the one of the system.
 * A path chosen in Settings takes its place in this process, and leaving that
 * field empty goes back to it.
 */

let systemKubeconfig: string | undefined;

/** To call before the path of Settings is applied. */
export function rememberSystemKubeconfig(): void {
  systemKubeconfig = process.env.KUBECONFIG;
}

export function restoreSystemKubeconfig(): void {
  if (systemKubeconfig === undefined) delete process.env.KUBECONFIG;
  else process.env.KUBECONFIG = systemKubeconfig;
}
