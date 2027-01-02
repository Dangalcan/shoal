import { readList } from '../../../electron/shared/list-text';
import type { ListAnswer } from '../../../electron/types/k8s-resource';
import type { K8sResource } from '../../types/k8s-types';
import { mapResult, type Result } from '../../types/result';

/** The objects of a list that the main process answered, which may be text. */
export const listOf = <T = K8sResource>(
  answer: Result<ListAnswer>
): Result<T[]> =>
  mapResult(answer, (list) =>
    typeof list === 'string' ? readList<T>(list) : (list as T[])
  );
