/**
 * Plugin Configuration Form
 *
 * Auto-generates a configuration form from plugin manifest schema.
 * Similar to Odoo's automatic settings UI generation.
 */

import React, { useId, useState } from 'react';
import { Checkbox } from '../ui';
import type {
  PluginConfigurationSchema,
  PluginConfigProperty,
} from '../../../electron/types/plugin-types';

interface Props {
  schema: PluginConfigurationSchema;
  initialValues: Record<string, unknown>;
  onSave: (values: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}

/**
 * The values the form starts from. A select with no stored value and no
 * default shows its first option, so that option is the value too: saving
 * without touching the field stores what the user saw.
 */
function startingValues(
  properties: Record<string, PluginConfigProperty>,
  initialValues: Record<string, unknown>
): Record<string, unknown> {
  const values = { ...initialValues };
  for (const [key, property] of Object.entries(properties)) {
    const first = property.enum?.[0];
    if (
      property.type === 'select' &&
      values[key] === undefined &&
      property.default === undefined &&
      first !== undefined
    ) {
      values[key] = first;
    }
  }
  return values;
}

export function PluginConfigurationForm({
  schema,
  initialValues,
  onSave,
  onCancel,
}: Props) {
  // plugin.json is not validated against the schema type: a configuration
  // without "properties" is a form without fields, not a crash.
  const properties = schema.properties ?? {};
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    startingValues(properties, initialValues)
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  // One id per field, so each label points at its control.
  const idPrefix = useId();
  const fieldId = (key: string) => `${idPrefix}-${key}`;

  const validateField = (
    _key: string,
    value: unknown,
    property: PluginConfigProperty
  ): string | null => {
    // Required validation
    if (
      property.required &&
      (value === undefined || value === null || value === '')
    ) {
      return `${property.label} is required`;
    }

    // Type validation
    if (value !== undefined && value !== null) {
      if (property.type === 'number') {
        const num = Number(value);
        if (isNaN(num)) return `${property.label} must be a number`;
        if (property.min !== undefined && num < property.min) {
          return `${property.label} must be at least ${property.min}`;
        }
        if (property.max !== undefined && num > property.max) {
          return `${property.label} must be at most ${property.max}`;
        }
      }

      // Pattern validation
      if (property.validation?.pattern && typeof value === 'string') {
        const regex = new RegExp(property.validation.pattern);
        if (!regex.test(value)) {
          return (
            property.validation.message || `${property.label} format is invalid`
          );
        }
      }

      // Array validation
      if (property.type === 'array' && Array.isArray(value)) {
        if (property.required && value.length === 0) {
          return `${property.label} must have at least one item`;
        }
      }
    }

    return null;
  };

  const handleChange = (
    key: string,
    value: unknown,
    _property: PluginConfigProperty
  ) => {
    setValues((prev) => ({ ...prev, [key]: value }));

    // Clear error for this field
    setErrors((prev) => {
      const newErrors = { ...prev };
      delete newErrors[key];
      return newErrors;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Validate all fields
    const newErrors: Record<string, string> = {};
    for (const [key, property] of Object.entries(properties)) {
      const error = validateField(key, values[key], property);
      if (error) newErrors[key] = error;
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    // Save
    setSaving(true);
    try {
      await onSave(values);
    } catch (error: unknown) {
      console.error('Failed to save settings:', error);
      setErrors({
        _form:
          error instanceof Error ? error.message : 'Failed to save settings',
      });
    } finally {
      setSaving(false);
    }
  };

  const renderField = (key: string, property: PluginConfigProperty) => {
    const value = values[key] ?? property.default;

    switch (property.type) {
      case 'string':
        if (property.multiline) {
          return (
            <textarea
              id={fieldId(key)}
              value={(value as string) || ''}
              onChange={(e) => handleChange(key, e.target.value, property)}
              placeholder={property.placeholder}
              className="config-textarea"
              rows={4}
            />
          );
        }
        return (
          <input
            id={fieldId(key)}
            type={property.secret ? 'password' : 'text'}
            value={(value as string) || ''}
            onChange={(e) => handleChange(key, e.target.value, property)}
            placeholder={property.placeholder}
            className="config-input"
          />
        );

      case 'number':
        return (
          <input
            id={fieldId(key)}
            type="number"
            // Half a number ("-") is NaN, and writing that back empties the field.
            value={Number.isNaN(value) ? '' : ((value as number) ?? '')}
            onChange={(e) =>
              handleChange(key, e.target.valueAsNumber, property)
            }
            min={property.min}
            max={property.max}
            placeholder={property.placeholder}
            className="config-input"
          />
        );

      case 'boolean':
        return (
          <Checkbox
            checked={(value as boolean) ?? false}
            onChange={(checked) => handleChange(key, checked, property)}
          >
            {property.label}
          </Checkbox>
        );

      case 'select':
        return (
          <select
            id={fieldId(key)}
            value={(value as string) || ''}
            onChange={(e) => handleChange(key, e.target.value, property)}
            className="config-select"
          >
            {property.enum?.map((option) => (
              <option key={String(option)} value={String(option)}>
                {String(option)}
              </option>
            ))}
          </select>
        );

      case 'array': {
        const items = Array.isArray(value) ? value : [];
        return (
          <div className="config-array">
            {items.map((item, index) => (
              <div key={index} className="config-array-item">
                <input
                  type="text"
                  aria-label={`${property.label} ${index + 1}`}
                  value={item}
                  onChange={(e) => {
                    const newItems = [...items];
                    newItems[index] = e.target.value;
                    handleChange(key, newItems, property);
                  }}
                  className="config-input"
                />
                <button
                  type="button"
                  aria-label={`Remove ${property.label} item ${index + 1}`}
                  onClick={() => {
                    const newItems = items.filter((_, i) => i !== index);
                    handleChange(key, newItems, property);
                  }}
                  className="config-array-remove"
                >
                  &times;
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => {
                handleChange(key, [...items, ''], property);
              }}
              className="config-array-add"
            >
              + Add Item
            </button>
          </div>
        );
      }

      default:
        return <div>Unsupported field type: {property.type}</div>;
    }
  };

  return (
    <form onSubmit={handleSubmit} className="plugin-config-form">
      <h3>{schema.title || 'Plugin Settings'}</h3>

      {errors._form && <div className="config-form-error">{errors._form}</div>}

      {Object.entries(properties).map(([key, property]) => (
        <div key={key} className="config-field">
          {property.type !== 'boolean' && (
            <label
              className="config-label"
              htmlFor={property.type === 'array' ? undefined : fieldId(key)}
            >
              {property.label}
              {property.required && <span className="required">*</span>}
            </label>
          )}

          {property.description && (
            <p className="config-description">{property.description}</p>
          )}

          {renderField(key, property)}

          {errors[key] && <span className="config-error">{errors[key]}</span>}
        </div>
      ))}

      <div className="config-actions">
        <button type="button" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" disabled={saving} className="primary">
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </div>
    </form>
  );
}
