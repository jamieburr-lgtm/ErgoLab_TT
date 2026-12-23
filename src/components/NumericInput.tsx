import React, { useEffect, useState } from 'react';

export interface NumericInputProps {
  /** Current numeric value (or null/undefined when allowEmpty is true) */
  value: number | null | undefined;
  /** Called with a valid parsed number while typing (if in range) and on blur/Enter */
  onChange: (next: number | undefined) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Decimal places used to format the displayed value when not focused */
  decimals?: number;
  /** Fallback value used on blur if the field is left empty and allowEmpty is false */
  fallback?: number;
  allowEmpty?: boolean;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  'aria-label'?: string;
  title?: string;
}

function formatNumericValue(val: number | null | undefined, decimals?: number): string {
  if (val === undefined || val === null || !Number.isFinite(val)) return '';
  if (typeof decimals === 'number') {
    return String(Number(val.toFixed(decimals)));
  }
  return String(val);
}

/**
 * Ergonomic controlled numeric input for scientific & lab telemetry forms.
 *
 * Uses `type="text"` + `inputMode="decimal"` with a local draft while focused so
 * browsers never swallow "-", ".", or partial digits (like typing "1" -> "18" -> "182"),
 * never clamp mid-keystroke, and support Up/Down arrow stepping and clean blur/Enter clamping.
 */
export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  onChange,
  min,
  max,
  step = 1,
  decimals,
  fallback,
  allowEmpty = false,
  disabled = false,
  placeholder,
  className = '',
  'aria-label': ariaLabel,
  title,
}) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string>(() => formatNumericValue(value, decimals));

  const allowNegative = min === undefined || min < 0;

  // Sync external value changes (e.g. unit switches kg<->lbs, cm<->in, presets) when not actively editing
  useEffect(() => {
    if (!focused) {
      setDraft(formatNumericValue(value, decimals));
    }
  }, [value, decimals, focused]);

  const clampValue = (num: number): number => {
    let out = num;
    if (typeof min === 'number') out = Math.max(min, out);
    if (typeof max === 'number') out = Math.min(max, out);
    if (typeof decimals === 'number') {
      out = Number(out.toFixed(decimals));
    }
    return out;
  };

  const commitDraft = (rawText: string) => {
    const trimmed = rawText.trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
      if (allowEmpty) {
        onChange(undefined);
        setDraft('');
      } else {
        const safeFallback =
          fallback !== undefined
            ? fallback
            : value !== undefined && value !== null && Number.isFinite(value)
              ? value
              : typeof min === 'number'
                ? min
                : 0;
        const clamped = clampValue(safeFallback);
        onChange(clamped);
        setDraft(formatNumericValue(clamped, decimals));
      }
      return;
    }

    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      const revert =
        value !== undefined && value !== null && Number.isFinite(value) ? value : fallback;
      setDraft(formatNumericValue(revert, decimals));
      return;
    }

    const clamped = clampValue(parsed);
    onChange(clamped);
    setDraft(formatNumericValue(clamped, decimals));
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={ariaLabel}
      title={title}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const raw = e.target.value;
        // Permit only valid numeric typing characters (optional leading '-', digits, at most one '.')
        const pattern = allowNegative ? /^-?\d*\.?\d*$/ : /^\d*\.?\d*$/;
        if (!pattern.test(raw)) return;

        setDraft(raw);

        if (raw === '') {
          if (allowEmpty) onChange(undefined);
          return;
        }
        if (raw === '-' || raw === '.' || raw === '-.' || raw.endsWith('.')) {
          return;
        }

        const parsed = Number(raw);
        if (!Number.isFinite(parsed)) return;

        // Propagate live updates immediately once the typed value is within bounds,
        // without clamping partial digits (e.g. typing "1" on the way to "182").
        const aboveMin = typeof min !== 'number' || parsed >= min;
        const belowMax = typeof max !== 'number' || parsed <= max;
        if (aboveMin && belowMax) {
          onChange(parsed);
        }
      }}
      onBlur={(e) => {
        setFocused(false);
        commitDraft(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const base = Number(draft);
          const current = Number.isFinite(base)
            ? base
            : value !== undefined && value !== null && Number.isFinite(value)
              ? value
              : fallback ?? min ?? 0;
          const delta = e.key === 'ArrowUp' ? step : -step;
          const next = clampValue(Number((current + delta).toFixed(6)));
          onChange(next);
          setDraft(formatNumericValue(next, decimals));
        }
      }}
      className={className}
    />
  );
};
