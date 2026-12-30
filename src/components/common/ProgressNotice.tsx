import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

/** What Shoal is doing, for something that takes from seconds to minutes. */
export function ProgressNotice({
  title,
  step,
  hint,
}: {
  title: string;
  step: string;
  hint?: ReactNode;
}) {
  return (
    <div className="creation-progress" role="status">
      <Loader2 size={20} className="creation-progress__icon" />
      <div>
        <p className="creation-progress__title">{title}</p>
        <p className="creation-progress__step">{step}</p>
        {hint && <p className="creation-progress__hint">{hint}</p>}
      </div>
    </div>
  );
}
