import { useRef } from 'react'

/** 在当前工作区内保留未确认的命令号。相同业务参数重试时让服务端重放，成功后允许再次发起。 */
export function useRetryableCommand() {
  const pending = useRef(new Map<string, string>())
  return async <P extends object, T>(prefix: string, payload: P, send: (input: P & { commandCode: string }) => Promise<T>) => {
    const key = JSON.stringify([prefix, payload])
    const commandCode = pending.current.get(key) ?? `${prefix}-${crypto.randomUUID()}`
    pending.current.set(key, commandCode)
    const result = await send({ ...payload, commandCode })
    pending.current.delete(key)
    return result
  }
}
