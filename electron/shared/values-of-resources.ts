/**
 * The kinds that hold values of up to 1 MiB in each object. Their tables show
 * how many keys an object has and never a value, so a list for a table can do
 * without them. Pure module, shared by the main process and the renderer.
 */
const KINDS_WITH_VALUES: ReadonlySet<string> = new Set([
  'secrets',
  'configmap', // the tab
  'configmaps',
]);

export const holdsValues = (resourceType: string): boolean =>
  KINDS_WITH_VALUES.has(resourceType);
