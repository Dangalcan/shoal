# Contributing: Styling Guide 🎨

This guide explains the CSS architecture and styling conventions for the Shoal application. The app is styled with **Sass (SCSS)**. **Tailwind CSS** is there for plugins.

---

## Styling Architecture

### 1. SCSS Structure (`styles/`)

The `styles/` directory is organized by functionality:

- `index.scss`: The main entry point that `@use`s all other styles.
- `variables.scss`: Design tokens (CSS variables) and Sass variables.
- `mixins.scss`: Shared Sass mixins (e.g., `scrollbar`, `smooth-transition`), and the native page patterns (`page-title`, `stat-label`, `stat-value`, `icon-tile`, `tab-pill*`, `control-field`, `table-cell`, `empty-dashed`, `page-column`) that the app's pages and the K8sUI kit share. Change a value there and both follow, so plugin pages keep matching the app.
- `components/`: Component-specific styles (e.g., `ui/Button.scss`). `components/common/` has the ones of the components of `src/components/common/`, and `PageError.scss`.
- `layouts/`: The frame around the pages.
- `pages/`: Page-specific layout and styling.
- `animations.scss`: The keyframes that several places use.
- `tailwind.css`: Tailwind and the utility classes for plugins (see below). It is not imported by `index.scss`.

### 2. Tailwind CSS, for plugins

The app does not use the classes of Tailwind: one way of styling is easier to
follow than two. `src/test/styles/app-classes.test.ts` fails when one gets in,
and says where.

Tailwind 4 is set up in `styles/tailwind.css` (there is no
`tailwind.config`). The app takes its base styles from it, and plugin frames get
a copy of this CSS. So `styles/tailwind.css` lists, with `@source inline`, the
**plugin utility contract**: the utilities a plugin may use, and semantic
colours (`text-secondary`, `bg-error/10`, `border-border`, ...) mapped onto the
design tokens. `dark:` follows the app's `data-theme`, not the operating system.
Removing a class from the contract breaks plugins;
`src/test/styles/tailwind-contract.test.ts` regenerates
`docs/plugin-utilities.txt`, so such a change shows in review.

### 3. Cascade layers

The K8sUI kit styles (`styles/components/ui/`) sit in the `components`
cascade layer. Tailwind's own layers come first (`theme`, `base`,
`components`, `utilities`) and the rest of the app's SCSS is unlayered, so
page styles, and the utility classes of a plugin, override the kit without
`!important`. A new
kit component's SCSS goes inside `@layer components { ... }` too.

### 4. One file for each class

All the SCSS is global. A class with rules in two files gets both of them on
every page, and which one wins depends on the order of `styles/index.scss`. So a
class has its rules in one file, with a name that says whose it is
(`.manifests-header`, not `.page-header`). A page that needs a shared component
to look different does it from a class of its own (`.my-page .btn`).
`src/test/styles/scss-structure.test.ts` fails when a class has two owners.

Before you write the styles of something, look for the component that has it:

| For                                                          | Use                                                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| The title and the buttons of a page                          | `PageHeader` of the kit, with `compact` for a bar                                           |
| Nothing to show, or something that loads                     | `EmptyState`, `LoadingState` of the kit                                                     |
| Something that could not be loaded, with a retry             | `ErrorState` of the kit, with the class `page-error` where it fills in for a page or a list |
| A warning over what is on the page, with or without a button | `Notice` of the kit                                                                         |
| A checkbox with its text                                     | `Checkbox` of the kit                                                                       |
| One of a few, with all of them in sight                      | `RadioGroup` of the kit                                                                     |
| An icon that turns                                           | `Loader2` of Lucide with `icon-spin`                                                        |
| The column of a page, with the background up to the edges    | `@include page-column($width)`                                                              |

---

## Design Tokens (CSS Variables)

All core design tokens are defined as CSS variables in `styles/variables.scss`.

### Color System

Tokens are scoped to `:root` (Light) and `[data-theme='dark']` (Dark).

```css
:root {
  --bg-primary: rgb(255 255 255);
  --bg-secondary: rgb(248 250 252);
  --text-primary: rgb(15 23 42);
  --color-primary: rgb(37 99 235);
  --color-success: rgb(22 163 74);
  --color-error: rgb(220 38 38);
}

[data-theme='dark'] {
  --bg-primary: rgb(15 23 42);
  --bg-secondary: rgb(30 41 59);
  --text-primary: rgb(241 245 249);
}
```

### Contrast

Text has a contrast of 4.5 or more with what is under it, in both themes
(WCAG 2.2 AA). `--color-success`, `--color-warning` and `--color-error` are for
icons, borders and large text. Small text of those colours uses
`--badge-success-text`, `--badge-warning-text` and `--badge-error-text`. Blue
text uses `--color-info`: `--color-primary` is for fills and borders, and is too
dark for text in the dark theme. Do not lower the opacity of a text to make it
grey: use `--text-muted`.
`src/test/styles/tokens-contrast.test.ts` checks the tokens: add there a new
text token, or a new surface.

### Spacing & Typography

- **Spacing**: `--spacing-xs` to `--spacing-2xl`.
- **Typography**: `--font-sans` and `--font-mono` (system fonts only: the CSP allows no web fonts), and nine sizes:

  | Token               | px  | For                                                     |
  | ------------------- | --- | ------------------------------------------------------- |
  | `--font-size-xs`    | 12  | Labels, hints, the header of a table                    |
  | `--font-size-code`  | 13  | Code, logs, YAML and the small notes of a form          |
  | `--font-size-sm`    | 14  | The text of buttons, fields and tables                  |
  | `--font-size-md`    | 15  | The text of a question, the name of something in a list |
  | `--font-size-base`  | 16  | Larger text, the title of a dialog                      |
  | `--font-size-title` | 18  | The title of a card and of a compact page               |
  | `--font-size-lg`    | 20  | The name of a card, the title of a question             |
  | `--font-size-xl`    | 24  | The title over a cluster or the manifests, a figure     |
  | `--font-size-2xl`   | 30  | The title of a page                                     |

- **Radii**:

  | Token                   | px    | For                                                    |
  | ----------------------- | ----- | ------------------------------------------------------ |
  | `--border-radius-xs`    | 4     | What is inside a control: a chip, the cross of a field |
  | `--border-radius-sm`    | 8     | Controls: buttons, fields, tabs                        |
  | `--border-radius-lg`    | 12    | A box or an icon inside a card                         |
  | `--border-radius-xl`    | 16    | Cards, dialogs and tables                              |
  | `--border-radius-round` | round | Pills and circles                                      |

  `--border-radius-md` is the same as `--border-radius-sm`. It is there for the
  plugins that use it.

- **Shadows**: `--card-shadow`, `--shadow-sm` to `--shadow-xl`.
- **Series**: `--series-1` to `--series-8`, categorical colours readable on both themes (charts, per-item colours).

These tokens are also the public styling API of plugins (see the
[plugin guide](PLUGINS_GUIDE.md#styling-and-theming)): rename or remove one
only with a migration note.

---

## Component Styling Pattern

### 1. SCSS Components

We use **BEM (Block Element Modifier)** naming for component-specific SCSS.

**File**: `styles/components/ui/MyComponent.scss`

```scss
@use '../../variables' as *;

.my-component {
  display: flex;
  background: var(--bg-secondary);
  border: 1px solid var(--border-color);

  &__title {
    font-size: var(--font-size-lg);
    color: var(--text-primary);
  }

  &--active {
    border-color: var(--color-primary);
  }
}
```

Components do not import SCSS files. Register the new file once in `styles/index.scss`, the single stylesheet entry that Vite bundles:

```scss
@use 'components/ui/MyComponent';
```

### 2. Merging Classes (`cn` utility)

Use the `cn` utility from `src/lib/utils.ts` to join classes. In the kit, a plugin can pass Tailwind utilities in `className`: when two of them set the same thing, the last one stays.

```typescript
import { cn } from '../../lib/utils';

export function MyComponent({ className, isActive }: Props) {
  return (
    <div className={cn(
      'my-component',
      isActive && 'my-component--active',
      className
    )}>
      <h3 className="my-component__title">Hello</h3>
    </div>
  );
}
```

---

## SCSS Best Practices

### ✅ DO

- **Use `@use` instead of `@import`**: Modern Sass modules prevent namespace collisions.
- **Reference CSS Variables**: Always prefer `var(--token-name)` over hardcoded hex values.
- **Use Mixins**: Leverage shared mixins for complex repetitive styles like custom scrollbars.
  ```scss
  * {
    @include scrollbar();
  }
  ```
- **Follow BEM**: Keep selectors flat and maintainable.
- **Show with the focus what you show with the mouse**: `&:hover, &:has(:focus-visible)`.
- **Give each animation that moves something a still version**: `styles/animations.scss` writes them again, only with opacity, for `prefers-reduced-motion`. A test checks it.

### ❌ DON'T

- **Don't nest too deeply**: Maximum 3 levels of nesting in SCSS.
- **Don't use `!important`**: Manage specificity using proper BEM modifiers or parent selectors.
- **Don't hardcode colors**: If a color is missing from `variables.scss`, add it as a new design token.
- **Don't write a text size or a corner as a number**: use the closest token. `src/test/styles/scale.test.ts` fails otherwise.

---

## Next Steps

1. ✅ Review `styles/variables.scss` for the full list of available design tokens.
2. ✅ Review `styles/mixins.scss` for shared behavior.
3. ✅ Check `styles/index.scss` to see how components are exported.
4. ✅ Run `npm run lint` to ensure style consistency.
