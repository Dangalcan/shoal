import { AlertTriangle, Info, ShieldAlert } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { MigrationWarning } from '../../../types';

type Category = MigrationWarning['category'];

interface CategoryInfo {
  category: Category;
  title: string;
  hint: string;
  icon: LucideIcon;
}

/** In the order they matter: what to read first comes first. */
const CATEGORIES: CategoryInfo[] = [
  {
    category: 'security',
    title: 'Security',
    hint: 'Read these before you apply anything.',
    icon: ShieldAlert,
  },
  {
    category: 'not-converted',
    title: 'Not converted',
    hint: 'Nothing was generated for these: do them by hand.',
    icon: AlertTriangle,
  },
  {
    category: 'approximated',
    title: 'Converted with an assumption',
    hint: 'Check that it holds for you.',
    icon: Info,
  },
];

export interface WarningsPanelProps {
  warnings: MigrationWarning[];
  /** Opens the page that explains every warning. */
  onOpenDocs: () => void;
}

/** What a converter says about its conversion, by how much it matters. */
export function WarningsPanel({ warnings, onOpenDocs }: WarningsPanelProps) {
  if (warnings.length === 0) return null;
  return (
    <div className="migration-page__warning-groups">
      {CATEGORIES.map(({ category, title, hint, icon: Icon }) => {
        const group = warnings.filter(
          (warning) => warning.category === category
        );
        if (group.length === 0) return null;
        return (
          <section
            key={category}
            className={`migration-page__warnings migration-page__warnings--${category}`}
            aria-label={`${title} (${group.length})`}
          >
            <p className="migration-page__warnings-title">
              <Icon size={14} />
              {title} ({group.length})
            </p>
            <p className="migration-page__warnings-text">{hint}</p>
            <ul>
              {group.map((warning, index) => (
                <li key={`${warning.code}-${index}`}>
                  {warning.message}
                  <span className="migration-page__warning-origin">
                    {warning.origin} · <code>{warning.code}</code>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <button
        type="button"
        className="migration-page__link migration-page__warnings-docs"
        onClick={onOpenDocs}
      >
        What every warning means
      </button>
    </div>
  );
}
