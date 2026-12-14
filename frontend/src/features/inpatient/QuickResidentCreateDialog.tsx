import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { genderLabel } from '../../shared/format'
import { businessToday } from '../../shared/businessTime'
import type { ResidentCoverageInput } from '../../shared/api/residentsApi'
import type { Resident } from '../../shared/model'
import { parseChineseResidentId } from '../../shared/validation/businessValidation'
import { requireCoverageFacts } from '../../shared/validation/coverageFacts'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, Button, DatePicker, Dialog, DictionarySelect, FormField, Select } from '../../shared/ui'

function initialQuickFields(seedQuery: string) {
  const trimmed = seedQuery.trim()
  const parsedId = parseChineseResidentId(trimmed)
  if (parsedId) {
    return {
      fullName: '',
      nationalId: trimmed.toUpperCase(),
      gender: parsedId.gender as Resident['gender'],
      birthDate: parsedId.birthDate,
      phone: '',
    }
  }
  if (/^1\d{10}$/.test(trimmed)) {
    return { fullName: '', nationalId: '', gender: '0' as Resident['gender'], birthDate: '', phone: trimmed }
  }
  const looksLikeName = /^[\u4e00-\u9fa5·A-Za-z\s]{2,20}$/.test(trimmed)
  return { fullName: looksLikeName ? trimmed : '', nationalId: '', gender: '0' as Resident['gender'], birthDate: '', phone: '' }
}

/** 住院登记窗口快捷新建居民档案弹窗：复用居民建档接口，建档完成后直接回填至入院登记表单。 */
export function QuickResidentCreateDialog({ api, initialQuery = '', onClose, onSuccess }: {
  api: RhnApi
  initialQuery?: string
  onClose: () => void
  onSuccess: (resident: Resident) => void
}) {
  const seed = initialQuickFields(initialQuery)
  const [fullName, setFullName] = useState(seed.fullName)
  const [nationalId, setNationalId] = useState(seed.nationalId)
  const [phone, setPhone] = useState(seed.phone)
  const [coverage, setCoverage] = useState<ResidentCoverageInput | null>(null)
  const [error, setError] = useState<unknown>(null)
  const fullNameRef = useRef<HTMLInputElement>(null)

  const client = useQueryClient()
  const [manualGender, setManualGender] = useState<Resident['gender']>()
  const [manualBirth, setManualBirth] = useState<string>()
  const parsed = parseChineseResidentId(nationalId)
  const gender = manualGender ?? parsed?.gender ?? '0'
  const birthDate = manualBirth ?? parsed?.birthDate ?? ''
  const [discard, setDiscard] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [review, setReview] = useState<{ exact: boolean, matches: Resident[] } | null>(null)
  const form = useRef<HTMLFieldSetElement>(null)
  const dirty = fullName !== seed.fullName || nationalId !== seed.nationalId || gender !== seed.gender
    || birthDate !== seed.birthDate || phone !== seed.phone || Boolean(coverage)
  const idError = nationalId.trim() && !parsed ? '请输入 18 位有效身份证号' : undefined
  const genderError = parsed && gender !== parsed.gender ? '性别与证件不符，请核对' : undefined
  const birthError = parsed && birthDate !== parsed.birthDate ? '出生日期与证件不符，请核对'
    : birthDate > businessToday() ? '出生日期不能晚于今天' : undefined
  const dateError = coverage?.validTo && coverage.validTo < coverage.validFrom ? '失效日期不能早于生效日期' : undefined

  function select(resident: Resident) {
    onSuccess(resident)
    onClose()
  }

  const createMutation = useMutation({
    mutationFn: async (confirmed: boolean) => {
      const cleanNationalId = parsed?.normalized
      const coverages = coverage
        ? [{ ...coverage, payerName: coverage.payerName.trim(), memberNo: coverage.memberNo?.trim() || undefined }]
        : []
      requireCoverageFacts(coverages)
      const query = fullName.trim()
      if (!confirmed) {
        if (cleanNationalId) {
          const matches = await api.residents.search(cleanNationalId)
          if (matches.length) {
            setReview({ exact: true, matches })
            return
          }
        }
        // 普通检索只返回前 20 个候选，按页核对最终姓名和生日。
        const matches: Resident[] = []
        for (let page = 0; ; page++) {
          const result = await api.residents.page({ query, page, size: 100, status: 'ACTIVE' })
          matches.push(...result.content.filter(item => item.fullName.trim().toLowerCase() === query.toLowerCase()
            && item.birthDate === birthDate))
          if (result.last || !result.content.length) break
        }
        if (matches.length) {
          setReview({ exact: false, matches })
          return
        }
      }
      try {
        return await api.residents.create({
          fullName: query, nationalId: cleanNationalId, gender, birthDate,
          phone: phone.trim() || undefined,
          identifiers: cleanNationalId ? [{ system: '1', value: cleanNationalId, useType: 'OFFICIAL' }] : [],
          coverages,
        })
      } catch (err) {
        if (!cleanNationalId || (err as { code?: string })?.code !== 'RESIDENT_DUPLICATE') throw err
        setReview({ exact: true, matches: await api.residents.search(cleanNationalId) })
      }
    },
    onSuccess: (created) => {
      if (!created) return
      void client.invalidateQueries({ queryKey: ['patient-identity-search'], refetchType: 'none' })
      select(created)
    },
    onError: (err) => setError(err),
  })
  const busy = createMutation.isPending
  function requestClose() {
    if (!busy) dirty ? setDiscard(true) : onClose()
  }
  function submit() {
    if (busy || review || discard) return
    setAttempted(true)
    setError(null)
    if (!fullName.trim() || !birthDate || idError || genderError || birthError || dateError
      || (coverage && (!coverage.sdCoverageType || !coverage.payerName.trim() || !coverage.validFrom))) {
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('.is-invalid input, .is-invalid button:not([disabled])')?.focus())
      return
    }
    createMutation.mutate(false)
  }

  return <>
  <Dialog title="快捷新建居民档案" eyebrow="入院登记 · 未建档居民" size="wide" onClose={requestClose}
    initialFocusRef={fullNameRef}
    footer={<>
      <Button variant="secondary" disabled={busy} onClick={requestClose}>取消</Button>
      <Button busy={busy} onClick={submit}>确认建档并选中</Button>
    </>}>
    {Boolean(error) && <Alert placement="inline" tone="error">{errorMessage(error)}</Alert>}
    <fieldset ref={form} disabled={busy} className="inpatient-quick-resident-form" onChange={() => setError(null)}>
      <strong>基本身份信息</strong>
      <div className="inpatient-form-grid">
        <FormField label="患者姓名" required error={attempted && !fullName.trim() ? '请输入患者姓名' : undefined}>
          <input ref={fullNameRef} value={fullName} onChange={(e) => setFullName(e.target.value)} required placeholder="如 张三" />
        </FormField>
        <FormField label="身份证号" error={idError}>
          <input value={nationalId} onChange={(e) => setNationalId(e.target.value.toUpperCase())}
            placeholder="18 位身份证号（自动解析性别与出生日期）" maxLength={18} />
        </FormField>
        <FormField label={parsed && manualGender === undefined ? '性别（证件带入）' : '性别'} required error={genderError}>
          <Select aria-label="性别" value={gender} searchable={false} clearable={false}
            onChange={(v) => setManualGender(v as Resident['gender'])}
            options={[
              { value: '1', label: '男' },
              { value: '2', label: '女' },
              { value: '0', label: '未知的性别' },
              { value: '9', label: '未说明的性别' },
            ]} />
        </FormField>
        <FormField label={parsed && manualBirth === undefined ? '出生日期（证件带入）' : '出生日期'} required
          error={birthError ?? (attempted && !birthDate ? '请填写出生日期' : undefined)}>
          <DatePicker aria-label="出生日期" value={birthDate} max={businessToday()} showShortcuts={false}
            onChange={setManualBirth} />
        </FormField>
        <FormField label="联系电话">
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="手机号码" maxLength={20} inputMode="tel" />
        </FormField>
      </div>
      {coverage ? <div className="inpatient-quick-resident-coverage">
        <div className="inpatient-quick-resident-heading">
          <strong>医保 / 保障信息</strong>
          <Button size="sm" variant="text" onClick={() => { setCoverage(null); setError(null) }}>移除保障信息</Button>
        </div>
        <div className="inpatient-form-grid">
          <FormField label="保障类型" required error={attempted && !coverage.sdCoverageType ? '请选择保障类型' : undefined}>
            <DictionarySelect api={api.dictionaries} dictionaryCode="INS_COVERAGE_TYPE"
              value={coverage.sdCoverageType} onChange={(value) => setCoverage({ ...coverage, sdCoverageType: value })} />
          </FormField>
          <FormField label="支付方名称" required error={attempted && !coverage.payerName.trim() ? '请填写支付方名称' : undefined}>
            <input value={coverage.payerName} placeholder="按实际保障资料填写" required
              onChange={(e) => setCoverage({ ...coverage, payerName: e.target.value })} />
          </FormField>
          <FormField label="医保个人编号/卡号">
            <input value={coverage.memberNo ?? ''} onChange={(e) => setCoverage({ ...coverage, memberNo: e.target.value })} />
          </FormField>
          <FormField label="保障生效日期" required error={attempted && !coverage.validFrom ? '请选择生效日期' : undefined}>
            <DatePicker value={coverage.validFrom} required showShortcuts={false}
              onChange={(value) => setCoverage({ ...coverage, validFrom: value })} />
          </FormField>
          <FormField label="保障失效日期" error={dateError}>
            <DatePicker value={coverage.validTo ?? ''} showShortcuts={false}
              onChange={(value) => setCoverage({ ...coverage, validTo: value || undefined })} />
          </FormField>
        </div>
      </div> : <div className="inpatient-quick-resident-toggle">
        <Button size="sm" variant="text" onClick={() => setCoverage({ sdCoverageType: '', payerName: '', primary: true, validFrom: businessToday() })}>
          补充医保 / 保障信息
        </Button>
      </div>}
    </fieldset>
  </Dialog>
  {discard && <Dialog title="放弃本次建档？" onClose={() => setDiscard(false)} footer={<>
    <Button variant="secondary" onClick={() => setDiscard(false)}>继续填写</Button>
    <Button variant="danger" onClick={onClose}>放弃修改</Button>
  </>}>
    <p>尚未建档，放弃后将清空本次填写的居民和保障信息。原入院登记表保持不变。</p>
  </Dialog>}
  {review && <Dialog title="核对已有档案" onClose={() => setReview(null)} footer={<>
    <Button variant="secondary" onClick={() => setReview(null)}>返回修改</Button>
    {!review.exact && <Button onClick={() => { setReview(null); createMutation.mutate(true) }}>确认非本人，继续建档</Button>}
  </>}>
    <Alert placement="inline" tone="warning">{review.exact
      ? '该证件已关联档案，不能重复建档。请核对身份，无法选用时请联系档案管理员。'
      : '发现同名同生日的档案，请核对证件和档案号。选用已有档案将放弃本次录入。'}</Alert>
    {review.matches.map(item => {
      const unavailable = item.deceased || item.status !== 'ACTIVE'
      return <div key={item.id} className="inpatient-quick-resident-match">
        <div>
          <strong>{item.fullName} · {genderLabel(item.gender)} · {item.birthDate}</strong>
          <div>档案号 {item.healthRecordNo} · 证件 {item.maskedNationalId || '未登记'}</div>
        </div>
        <Button disabled={unavailable} onClick={() => select(item)}>{unavailable ? '档案不可用' : '确认并选用'}</Button>
      </div>
    })}
  </Dialog>}
  </>
}
