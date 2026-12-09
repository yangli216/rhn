import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClinicalAiDraftContext } from '../../../shared/api/clinicalAiApi'
import type { Encounter } from '../../../shared/model'
import { createInitialVoiceState } from './voiceReceptionEngine'
import { useVoiceReceptionSession } from './useVoiceReceptionSession'

const encounter = { id: 'enc-1', residentId: 'res-1', organizationId: 'org-1', departmentId: 'dept-1', clinicianId: 'doctor-1', diagnoses: [] } as unknown as Encounter
beforeEach(() => sessionStorage.clear())
const mount = (context: ClinicalAiDraftContext | null = null) => renderHook(({ value, context }) =>
  useVoiceReceptionSession(value, context, () => createInitialVoiceState({ encounter: value, allergies: [], aiContext: context })),
{ initialProps: { value: encounter, context } })

describe('same-tab voice reception recovery', () => {
  it('restores dialogue, pending input, manual fields and view after unmount and refresh', () => {
    const h = mount()
    act(() => {
      h.result.current.setDraftUtterance('尚未提交的补充内容')
      h.result.current.setBodyLayer('back')
      h.result.current.setState(prev => ({ ...prev,
        turns: [{ id: 'turn-1', speaker: 'UNKNOWN', text: '纠正后的咳嗽两天', timestamp: '00:01' }],
        structuredDraft: { ...prev.structuredDraft, chiefComplaint: '医生确认的主诉' }, protectedFields: ['chiefComplaint'],
      }))
    })
    h.unmount()
    const restored = mount()
    expect(restored.result.current.state.turns[0]).toMatchObject({ id: 'turn-1', speaker: 'UNKNOWN', text: '纠正后的咳嗽两天' })
    expect(restored.result.current.state.protectedFields).toEqual(['chiefComplaint'])
    expect(restored.result.current.draftUtterance).toBe('尚未提交的补充内容')
    expect(restored.result.current.bodyLayer).toBe('back')
  })

  it('keeps encounters and clinical work contexts separate and restores each independently', () => {
    const h = mount()
    act(() => h.result.current.setDraftUtterance('A 的未完成输入'))
    h.rerender({ value: { ...encounter, id: 'enc-2' }, context: null })
    expect(h.result.current.draftUtterance).toBe('')
    act(() => h.result.current.setDraftUtterance('B 的输入'))
    h.rerender({ value: encounter, context: null })
    expect(h.result.current.draftUtterance).toBe('A 的未完成输入')
    h.rerender({ value: { ...encounter, departmentId: 'dept-2' }, context: null })
    expect(h.result.current.draftUtterance).toBe('')
  })

  it('protects edits and deliberate clears made in the standard chart while the voice session is parked', () => {
    const context = { encounterId: encounter.id, chiefComplaint: '原主诉', physicalExam: '原查体' } as ClinicalAiDraftContext
    const h = mount(context)
    act(() => h.result.current.setDraftUtterance('暂存语音会话'))
    h.rerender({ value: encounter, context: { ...context, chiefComplaint: '医生修改的主诉', physicalExam: '' } })
    expect(h.result.current.state.structuredDraft).toMatchObject({ chiefComplaint: '医生修改的主诉', physicalExam: '' })
    expect(h.result.current.state.protectedFields).toEqual(expect.arrayContaining(['chiefComplaint', 'physicalExam']))
  })

  it('releases protection when chart fields are cleared while no voice session is active so a fresh voice run can fill them', () => {
    const context = { encounterId: encounter.id, chiefComplaint: '上一轮主诉', presentIllness: '上一轮现病史' } as ClinicalAiDraftContext
    const h = mount(context)
    expect(h.result.current.state.protectedFields).toEqual(expect.arrayContaining(['chiefComplaint', 'presentIllness']))
    h.rerender({ value: encounter, context: { ...context, chiefComplaint: '', presentIllness: '' } })
    expect(h.result.current.state.structuredDraft).toMatchObject({ chiefComplaint: '', presentIllness: '' })
    expect(h.result.current.state.protectedFields).not.toContain('chiefComplaint')
    expect(h.result.current.state.protectedFields).not.toContain('presentIllness')
  })

  it('restores unsaved standard-chart edits after the editor reloads with empty saved values', () => {
    const context = { encounterId: encounter.id, medicalHistory: '' } as ClinicalAiDraftContext
    const h = mount(context)
    act(() => h.result.current.setDraftUtterance('保留会话'))
    h.rerender({ value: encounter, context: { ...context, medicalHistory: '标准病历中尚未保存的既往史' } })
    h.unmount()
    const recovered = mount(context)
    expect(recovered.result.current.state.structuredDraft.medicalHistory).toBe('标准病历中尚未保存的既往史')
    expect(recovered.result.current.state.protectedFields).toContain('medicalHistory')
    recovered.rerender({ value: encounter, context: { ...context, medicalHistory: '新的明确修改' } })
    recovered.rerender({ value: encounter, context })
    expect(recovered.result.current.state.structuredDraft.medicalHistory).toBe('')
  })

  it('starts a fresh in-memory conversation after a completed write-back', () => {
    const h = mount()
    act(() => h.result.current.setState(prev => ({ ...prev,
      turns: [{ id: 'old', speaker: 'PATIENT', text: '已回填的对话', timestamp: '00:01' }],
    })))
    act(() => h.result.current.clear())
    expect(h.result.current.state.turns).toEqual([])
    expect(sessionStorage.getItem(h.result.current.key)).toBeNull()
    act(() => h.result.current.setDraftUtterance('下一段会话'))
    expect(sessionStorage.getItem(h.result.current.key)).toContain('下一段会话')
  })

  it('clears completed conversations without restoring them on a later mount', () => {
    const h = mount()
    act(() => h.result.current.setDraftUtterance('已完成的会话'))
    h.result.current.clear()
    h.unmount()
    expect(mount().result.current.draftUtterance).toBe('')
  })

  it('retains a received but unsaved voice draft when the chart reloads from its original content', () => {
    const context = { encounterId: encounter.id, chiefComplaint: '' } as ClinicalAiDraftContext
    const h = mount(context)
    act(() => h.result.current.setState(prev => ({ ...prev,
      structuredDraft: { ...prev.structuredDraft, chiefComplaint: '已接收但尚未保存的语音主诉' },
    })))
    h.rerender({ value: encounter, context: { ...context, chiefComplaint: '已接收但尚未保存的语音主诉' } })
    h.unmount()
    const recovered = mount(context)
    expect(recovered.result.current.state.structuredDraft.chiefComplaint).toBe('已接收但尚未保存的语音主诉')
  })

  it('ignores corrupt snapshots and keeps the live conversation usable if storage is unavailable', () => {
    const h = mount()
    const key = h.result.current.key
    h.unmount()
    sessionStorage.setItem(key, '{broken')
    const restored = mount()
    expect(restored.result.current.state.turns).toEqual([])
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    try {
      act(() => restored.result.current.setDraftUtterance('仍可继续接诊'))
      expect(restored.result.current.draftUtterance).toBe('仍可继续接诊')
      expect(restored.result.current.storageError).toContain('无法保存语音会话')
    } finally { blocked.mockRestore() }
  })
})
