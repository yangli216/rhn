import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react'

type EditState = { dirty: boolean; busy: boolean }
type LeaveAction = { label: string; dirty: string; run: () => void }
type Guard = {
  register: (label: string, state: EditState) => () => void
  request: (label: string, run: () => void, only?: string) => void
}

export const DoctorStationGuard = createContext<Guard | null>(null)

// 医嘱编辑器和签署等异步操作可以同时存在，分别登记，卸载时只清除自身状态。
export function useDoctorEdit(label: string, dirty: boolean, busy: boolean) {
  const guard = useContext(DoctorStationGuard)
  const register = guard?.register
  useLayoutEffect(() => {
    if (dirty || busy) return register?.(label, { dirty, busy })
  }, [register, label, dirty, busy])
  return guard?.request
}

export function useDoctorStationGuard() {
  const [edits, setEdits] = useState<Record<string, EditState>>({})
  const [action, setAction] = useState<LeaveAction>()
  const register = useCallback((label: string, state: EditState) => {
    setEdits((prev) => ({ ...prev, [label]: state }))
    return () => setEdits((prev) => {
      if (prev[label] !== state) return prev
      const next = { ...prev }
      delete next[label]
      return next
    })
  }, [])
  const busy = Object.values(edits).some((entry) => entry.busy)
  const dirty = Object.keys(edits).filter((key) => edits[key].dirty).join('、')
  const request = useCallback((label: string, run: () => void, only?: string) => {
    if (busy) return
    const affected = only ? (edits[only]?.dirty ? only : '') : dirty
    if (affected) setAction({ label, dirty: affected, run })
    else run()
  }, [busy, dirty, edits])
  const guard = useMemo(() => ({ register, request }), [register, request])
  const cancel = () => setAction(undefined)
  return { guard, request, busy, dirty, action, cancel, discard: () => {
    if (busy) return
    cancel()
    action?.run()
  } }
}
