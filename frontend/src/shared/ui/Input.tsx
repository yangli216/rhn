import { type InputHTMLAttributes, type Ref } from 'react'

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: 'sm' | 'md'
  inputRef?: Ref<HTMLInputElement>
}

/** 标准单行输入框；复用与 FormField 一致的边框/圆角/焦点规范，支持紧凑 tool/inline 场景 `size="sm"`。 */
export function Input({ size = 'md', inputRef, className = '', ...props }: InputProps) {
  return (
    <input
      ref={inputRef}
      className={`ui-input ${size === 'sm' ? 'ui-input--sm' : ''} ${className}`.trim()}
      {...props}
    />
  )
}
