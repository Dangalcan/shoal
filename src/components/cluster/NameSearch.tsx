import { SearchInput } from '../ui/Field';
import type { NameSearchState } from '../../features/clusters/useNameSearch';

interface NameSearchProps {
  search: NameSearchState;
  /** How many rows there are without the search. */
  total: number;
}

/** The search box of the resource tables, with how many rows it leaves. */
export function NameSearch({ search, total }: NameSearchProps) {
  const { text, setText, applied, matches } = search;
  const clear = () => setText('');
  return (
    <div className="name-search">
      <span className="name-search__count" aria-live="polite">
        {applied && total > 0 ? `${matches.length} of ${total}` : ''}
      </span>
      <SearchInput
        className="name-search__field"
        value={text}
        onChange={setText}
        onClear={clear}
        onKeyDown={(e) => {
          if (e.key === 'Escape') clear();
        }}
        placeholder="Name or app=web…"
        ariaLabel="Search by name or label"
      />
    </div>
  );
}
