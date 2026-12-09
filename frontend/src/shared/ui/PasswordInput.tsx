import { type InputHTMLAttributes, type Ref, useState } from 'react'
import { Icon } from './Icon'

export interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  ref?: Ref<HTMLInputElement>
}

export function PasswordInput({
  ref,
  id,
  className = '',
  disabled = false,
  readOnly = false,
  ...rest
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false)

  return (
    <div
      className={`ui-password-input ${disabled ? 'is-disabled' : ''} ${readOnly ? 'is-readonly' : ''} ${className}`.trim()}
    >
      <input
        ref={ref}
        id={id}
        type={visible ? 'text' : 'password'}
        disabled={disabled}
        readOnly={readOnly}
        {...rest}
      />
      <button
        type="button"
        className="ui-password-input__toggle"
        disabled={disabled}
        aria-label={visible ? '隐藏密码' : '显示密码'}
        aria-pressed={visible}
        title={visible ? '隐藏密码' : '显示密码'}
        onClick={() => setVisible((prev) => !prev)}
      >
        <Icon name={visible ? 'eye-off' : 'eye'} />
      </button>
    </div>
  )
}
