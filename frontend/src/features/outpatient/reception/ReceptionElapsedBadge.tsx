import { useEffect, useState } from 'react'
import { StatusBadge } from '../../../shared/ui'

export function formatElapsedDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60)
  const secs = totalSeconds % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

/** 独立秒级计时叶子组件，避免每秒 tick 触发数字孪生 SVG 与长列表重渲染。 */
export function ReceptionElapsedBadge({
  encounterId,
  listening,
}: {
  encounterId: string
  listening: boolean
}) {
  const [seconds, setSeconds] = useState(0)

  useEffect(() => {
    setSeconds(0)
    const timer = window.setInterval(() => {
      setSeconds((prev) => prev + 1)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [encounterId])

  return (
    <StatusBadge tone={listening ? 'info' : 'neutral'}>
      {listening ? `LIVE · ${formatElapsedDuration(seconds)}` : `就绪 · ${formatElapsedDuration(seconds)}`}
    </StatusBadge>
  )
}
