import { vi } from 'vitest'
import { inpatientSystemEnumSample } from '../dev/inpatientSystemEnumSamples'

/** Test stand-in for `api.dictionaries.systemEnum`, answering with the inpatient system enum samples. */
export function inpatientSystemEnumMock() {
  return vi.fn((code: string) => {
    const definition = inpatientSystemEnumSample(code)
    return definition ? Promise.resolve(definition) : Promise.reject(new Error(`unknown system enum ${code}`))
  })
}
