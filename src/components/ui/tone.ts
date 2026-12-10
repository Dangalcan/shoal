/**
 * The colour roles of the K8sUI kit. Each maps to a design token pair
 * (colour + soft background) in styles/variables.scss, so it follows the
 * theme. `neutral` is the muted grey of secondary UI.
 */
export type Tone =
  'neutral' | 'primary' | 'success' | 'warning' | 'error' | 'info' | 'purple';

/** The class that gives an icon tile or chip its tone. */
export function toneClass(tone: Tone = 'neutral'): string {
  return `ui-tone-${tone}`;
}
