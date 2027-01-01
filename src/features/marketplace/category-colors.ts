/** The colour of each category of the marketplace. */
export const CATEGORY_COLORS: Record<string, string> = {
  Monitoring: '#0ea5e9',
  Security: '#16a34a',
  DevTools: '#d97706',
  Networking: '#0284c7',
  Logging: '#f59e0b',
  Storage: '#8b5cf6',
  'CI/CD': '#06b6d4',
  Themes: '#ec4899',
};

/** The surface of a category: a little of its colour, with a border. */
export function categoryTint(color: string) {
  return {
    background: `color-mix(in srgb, ${color} 13%, transparent)`,
    border: `1px solid color-mix(in srgb, ${color} 27%, transparent)`,
  };
}

/**
 * The colour of a category for a text on that surface. Alone it had as little
 * as 1.9 of contrast: half of it is the colour of the text of the theme, which
 * is dark in light and light in dark.
 */
export function categoryText(color: string) {
  return `color-mix(in srgb, ${color} 50%, var(--text-primary))`;
}
