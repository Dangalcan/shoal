interface JobCompletions {
  succeeded?: number | null;
  completions?: number | null;
  parallelism?: number | null;
}

/**
 * Text shown for a Job's succeeded and expected pod counts, as `kubectl get
 * jobs` prints it: `succeeded / completions`, and for a work queue (no
 * `completions`) one success out of the pods allowed to run at once.
 */
export function formatJobCompletions({
  succeeded,
  completions,
  parallelism,
}: JobCompletions): string {
  const succeededCount = succeeded ?? 0;

  if (completions != null) {
    return `${succeededCount} / ${completions}`;
  }

  return parallelism != null && parallelism > 1
    ? `${succeededCount} / 1 of ${parallelism}`
    : `${succeededCount} / 1`;
}
