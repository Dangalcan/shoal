/**
 * Start From Path
 *
 * On Windows the PATH is not the only place where a program is looked for. Here it
 * is, so the folder a tool starts in has no say in which program runs.
 */

/** Windows reads it when it looks for a program, and the other systems do not. */
const PATH_ONLY = 'NoDefaultCurrentDirectoryInExePath';

/**
 * Starts a program that Windows finds on the PATH, and nowhere else.
 *
 * The variable has to be in the environment of Shoal, and only while the
 * process starts: a terminal of Shoal inherits it, and there the user expects
 * what Windows does.
 */
export function startFromPath<Child>(start: () => Child): Child {
  const before = process.env[PATH_ONLY];
  process.env[PATH_ONLY] = '1';
  try {
    return start();
  } finally {
    if (before === undefined) delete process.env[PATH_ONLY];
    else process.env[PATH_ONLY] = before;
  }
}

/** `env` for a tool that starts others, such as `docker`, in the same way. */
export function pathOnlyEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, [PATH_ONLY]: '1' };
}
