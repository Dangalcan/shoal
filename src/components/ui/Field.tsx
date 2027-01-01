import React, { useId } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { cn } from '../../lib/utils';

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Accessible name; defaults to the placeholder. */
  ariaLabel?: string;
  /** Shows a clear button while there is text. */
  onClear?: () => void;
  /** E.g. Enter to run the search somewhere else. */
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  autoFocus?: boolean;
  className?: string;
}

/** A search box with the icon inside, like the namespace selector. */
export function SearchInput({
  value,
  onChange,
  placeholder = 'Search…',
  ariaLabel,
  onClear,
  onKeyDown,
  autoFocus,
  className,
}: SearchInputProps) {
  return (
    <div className={cn('ui-field', className)}>
      <Search className="ui-field__icon" size={16} aria-hidden="true" />
      <input
        type="search"
        className="ui-field__control ui-field__control--with-icon"
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {onClear && value && (
        <button
          type="button"
          className="ui-field__clear"
          aria-label="Clear search"
          onClick={onClear}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}

interface TextInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Accessible name; defaults to the placeholder. */
  ariaLabel?: string;
  type?: 'text' | 'number' | 'password' | 'url';
  /** Monospace text (keys, names, ports). */
  mono?: boolean;
  /** Marks the value as wrong (red border, aria-invalid). */
  invalid?: boolean;
  disabled?: boolean;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  className?: string;
}

/** A single-line text field styled like the app's search box. */
export function TextInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  type = 'text',
  mono,
  invalid,
  disabled,
  onKeyDown,
  className,
}: TextInputProps) {
  return (
    <input
      type={type}
      className={cn(
        'ui-field__control',
        'ui-input',
        mono && 'ui-input--mono',
        invalid && 'ui-input--invalid',
        className
      )}
      value={value}
      placeholder={placeholder}
      aria-label={ariaLabel ?? placeholder}
      aria-invalid={invalid || undefined}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
    />
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  /** Options, or plain strings used as both value and label. */
  options: Array<SelectOption | string>;
  ariaLabel?: string;
  /** An icon element shown on the left (a Lucide icon at size 16). */
  icon?: React.ReactNode;
  disabled?: boolean;
  className?: string;
}

/** A native select styled like the app's namespace selector. */
export function Select({
  value,
  onChange,
  options,
  ariaLabel,
  icon,
  disabled,
  className,
}: SelectProps) {
  return (
    <div className={cn('ui-field', 'ui-field--select', className)}>
      {icon && <span className="ui-field__icon">{icon}</span>}
      <select
        className={cn(
          'ui-field__control',
          icon && 'ui-field__control--with-icon'
        )}
        value={value}
        aria-label={ariaLabel}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => {
          const { value: v, label } =
            typeof option === 'string'
              ? { value: option, label: option }
              : option;
          return (
            <option key={v} value={v}>
              {label}
            </option>
          );
        })}
      </select>
      <ChevronDown className="ui-field__chevron" size={14} aria-hidden="true" />
    </div>
  );
}

interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** What it does. A click on it counts too. */
  children: React.ReactNode;
  className?: string;
}

/** A checkbox with its text, which can take several lines. */
export function Checkbox({
  checked,
  onChange,
  disabled,
  children,
  className,
}: CheckboxProps) {
  return (
    <label className={cn('ui-checkbox', className)}>
      <input
        type="checkbox"
        className="ui-checkbox__input"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

export interface RadioOption {
  value: string;
  label: React.ReactNode;
  /** A line under the label that says more about it. */
  hint?: React.ReactNode;
}

interface RadioGroupProps {
  /** The chosen one. None is chosen while it is undefined. */
  value: string | undefined;
  onChange: (value: string) => void;
  options: RadioOption[];
  /** What is chosen here, for a screen reader. */
  ariaLabel: string;
  disabled?: boolean;
  /** Takes the focus, and the scroll, to the chosen one when it appears. */
  autoFocus?: boolean;
  className?: string;
}

/** One of a few, with all of them in sight. For a long list, `Select`. */
export function RadioGroup({
  value,
  onChange,
  options,
  ariaLabel,
  disabled,
  autoFocus,
  className,
}: RadioGroupProps) {
  const id = useId();
  return (
    <div
      className={cn('ui-radio-group', className)}
      role="radiogroup"
      aria-label={ariaLabel}
    >
      {options.map((option, i) => (
        <label key={option.value} className="ui-radio">
          <input
            type="radio"
            className="ui-radio__input"
            name={id}
            value={option.value}
            checked={option.value === value}
            disabled={disabled}
            autoFocus={autoFocus && option.value === value}
            aria-labelledby={`${id}-${i}`}
            aria-describedby={option.hint ? `${id}-${i}-hint` : undefined}
            onChange={() => onChange(option.value)}
          />
          <span className="ui-radio__text">
            <span id={`${id}-${i}`} className="ui-radio__label">
              {option.label}
            </span>
            {option.hint && (
              <span id={`${id}-${i}-hint`} className="ui-radio__hint">
                {option.hint}
              </span>
            )}
          </span>
        </label>
      ))}
    </div>
  );
}

interface TextAreaProps {
  value: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  rows?: number;
  /** Monospace text, for YAML, values files and keys. */
  mono?: boolean;
  readOnly?: boolean;
  spellCheck?: boolean;
  className?: string;
}

/** A multi-line text field on the secondary surface. */
export function TextArea({
  value,
  onChange,
  placeholder,
  ariaLabel,
  rows = 8,
  mono,
  readOnly,
  spellCheck = false,
  className,
}: TextAreaProps) {
  return (
    <textarea
      className={cn('ui-textarea', mono && 'ui-textarea--mono', className)}
      value={value}
      placeholder={placeholder}
      aria-label={ariaLabel ?? placeholder}
      rows={rows}
      readOnly={readOnly}
      spellCheck={spellCheck}
      onChange={(event) => onChange?.(event.target.value)}
    />
  );
}
