import { type ChangeEvent, type KeyboardEventHandler, type Ref } from 'react'
import { Select, type SelectOption } from './Select'

export interface UnitOption {
  value: string
  label: string
}

export interface UnitNumberInputProps {
  inputRef?: Ref<HTMLInputElement>
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>
  id?: string
  className?: string
  size?: 'sm' | 'md'
  value?: number | string
  unit?: string
  onValueChange?: (value: string) => void
  onUnitChange?: (unit: string) => void
  units?: (string | UnitOption)[]
  placeholder?: string
  min?: number | string
  max?: number | string
  step?: number | string
  disabled?: boolean
  readOnly?: boolean
  unitReadOnly?: boolean
  'aria-label'?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean | 'false' | 'true'
  'aria-required'?: boolean | 'false' | 'true'
}

export function UnitNumberInput({
  inputRef,
  onKeyDown,
  id,
  className = '',
  size = 'md',
  value = '',
  unit = '',
  onValueChange,
  onUnitChange,
  units,
  placeholder = '请输入数值',
  min,
  max,
  step,
  disabled = false,
  readOnly = false,
  unitReadOnly = false,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  'aria-required': ariaRequired,
}: UnitNumberInputProps) {
  const normalizedUnits: SelectOption[] = (units ?? []).map((u) => {
    if (typeof u === 'string') return { value: u, label: u }
    return u
  })

  const hasUnitOptions = normalizedUnits.length > 0

  const handleNumberChange = (e: ChangeEvent<HTMLInputElement>) => {
    onValueChange?.(e.target.value)
  }

  const handleUnitTextChange = (e: ChangeEvent<HTMLInputElement>) => {
    onUnitChange?.(e.target.value)
  }

  return (
    <div
      className={`ui-unit-number-input ${size === 'sm' ? 'ui-unit-number-input--sm' : ''} ${disabled ? 'is-disabled' : ''} ${readOnly ? 'is-readonly' : ''} ${className}`}
      data-testid="unit-number-input"
    >
      <input
        ref={inputRef}
        onKeyDown={onKeyDown}
        id={id}
        type="number"
        className="ui-unit-number-input__number"
        value={value}
        placeholder={placeholder}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        readOnly={readOnly}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid}
        aria-required={ariaRequired}
        onChange={handleNumberChange}
      />

      <span className="ui-unit-number-input__divider" aria-hidden="true" />

      <div className="ui-unit-number-input__unit-wrap">
        {hasUnitOptions && !unitReadOnly ? (
          <Select
            size={size}
            className="ui-unit-number-input__unit-select"
            value={unit}
            options={normalizedUnits}
            placeholder="单位"
            disabled={disabled || readOnly}
            clearable={false}
            searchable={false}
            popoverMinWidth={110}
            aria-label="单位"
            onChange={(selectedVal) => onUnitChange?.(selectedVal)}
          />
        ) : unitReadOnly ? (
          <span className="ui-unit-number-input__unit-label" aria-label="单位">
            {unit}
          </span>
        ) : (
          <input
            type="text"
            className="ui-unit-number-input__unit-input"
            value={unit}
            disabled={disabled}
            readOnly={readOnly}
            placeholder="单位"
            aria-label="单位"
            maxLength={32}
            onChange={handleUnitTextChange}
          />
        )}
      </div>
    </div>
  )
}
