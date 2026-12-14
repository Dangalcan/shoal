interface JobCompletions {
  succeeded?: number;
  completions?: number;
  parallelism?: number;
}

/** Text shown for a Job's succeeded and expected pod counts. */
export function formatJobCompletions({
  succeeded,
  completions,
  parallelism,
}: JobCompletions): string {
  const succeededCount = succeeded ?? 0;

  if (completions !== undefined) {
    return `${succeededCount} / ${completions}`;
  }

  return parallelism !== undefined && parallelism > 1
    ? `${succeededCount} / 1 of ${parallelism}`
    : `${succeededCount} / 1`;
}
