import { afterEach, describe, expect, it, vi } from 'vitest'
import { createClinicalAiApi, type GenerateClinicalAiSuggestionInput } from './clinicalAiApi'
import { ApiClient } from './httpClient'

const traceId = 'e6ac25d2-ad74-4d60-94cc-3a6f7797b52f'
const input = { clientContextFingerprint: 'f', draft: {} } as GenerateClinicalAiSuggestionInput

function captureRequests() {
  const headers: Headers[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    headers.push(new Headers(init.headers))
    expect(init.body ?? '').not.toContain(traceId)
    return new Response(url.endsWith('/stream')
      ? 'event: complete\ndata: {"id":"1","clientContextFingerprint":"f","recordDraft":{}}\n\n' : '{}')
  }))
  return headers
}

describe('clinical AI voice trace', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('ties the start, summary, ordinary and streamed analysis to one trace while preserving distinct correlation IDs', async () => {
    const headers = captureRequests()
    const api = createClinicalAiApi(new ApiClient(null, '1', { organizationId: '2' }))
    const { signal } = new AbortController()
    await api.startRealtimeSpeech('3', traceId)
    await api.startRealtimeSpeech('3', traceId, 'REPLAY')
    await api.summarizeDialogue('3', { newTurns: [] }, signal, traceId)
    await api.generate('3', input, signal, { traceId, trigger: 'MANUAL' })
    await api.generateStream('3', input, signal, vi.fn(), undefined, { traceId, trigger: 'LIVE' })
    expect(headers.map(h => h.get('X-RHN-Voice-Trace'))).toEqual(
      ['MICROPHONE', 'REPLAY', 'SUMMARY', 'MANUAL', 'LIVE'].map(trigger => `${traceId}/${trigger}`),
    )
    expect(new Set(headers.map(h => h.get('X-Correlation-Id'))).size).toBe(5)
    expect(headers[4].get('X-Organization-Id')).toBe('2')
    expect(headers[4].get('Accept')).toBe('text/event-stream')
  })

  it('omits tracing for unrelated AI calls and invalid IDs', async () => {
    const headers = captureRequests()
    const api = createClinicalAiApi(new ApiClient(null, '1'))
    await api.generate('3', input)
    await api.generateStream('3', input, new AbortController().signal, vi.fn())
    await api.startRealtimeSpeech('3', 'invalid trace')
    expect(headers.every(h => !h.has('X-RHN-Voice-Trace'))).toBe(true)
  })

  it('keeps stream authorization, work context and correlation independent of caller headers', async () => {
    const headers = captureRequests()
    const client = new ApiClient({ username: 'test', password: 'test', tenantId: '1' }, '1', { organizationId: '2' })
    await client.eventStream('/stream', new AbortController().signal, '8', {
      headers: { authorization: 'override', 'x-tenant-id': 'override', 'X-Correlation-Id': 'override' },
    })
    expect(headers[0].get('Authorization')).toMatch(/^Basic /)
    expect(headers[0].get('X-Tenant-Id')).toBe('1')
    expect(headers[0].get('X-Correlation-Id')).not.toBe('override')
    expect(headers[0].get('Last-Event-ID')).toBe('8')
  })
})
