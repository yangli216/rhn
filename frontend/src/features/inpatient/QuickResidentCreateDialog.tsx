import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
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
  const [gender, setGender] = useState<Resident['gender']>(seed.gender)
  const [birthDate, setBirthDate] = useState(seed.birthDate)
  const [phone, setPhone] = useState(seed.phone)
  const [coverage, setCoverage] = useState<ResidentCoverageInput | null>(null)
  const [error, setError] = useState<unknown>(null)
  const fullNameRef = useRef<HTMLInputElement>(null)

  const handleIdChange = (val: string) => {
    const upper = val.toUpperCase()
    setNationalId(upper)
    const parsed = parseChineseResidentId(upper)
    if (parsed) {
      setBirthDate(parsed.birthDate)
      setGender(parsed.gender)
    }
  }

  const createMutation = useMutation({
    mutationFn: () => {
      const cleanNationalId = nationalId.trim().toUpperCase()
      const coverages = coverage
        ? [{ ...coverage, payerName: coverage.payerName.trim(), memberNo: coverage.memberNo?.trim() || undefined }]
        : []
      requireCoverageFacts(coverages)
      return api.residents.create({
        fullName: fullName.trim(),
        nationalId: cleanNationalId || undefined,
        gender,
        birthDate,
        phone: phone.trim() || undefined,
        identifiers: cleanNationalId ? [{ system: '1', value: cleanNationalId, useType: 'OFFICIAL' }] : [],
        coverages,
      })
    },
    onSuccess: (created) => {
      onSuccess(created)
      onClose()
    },
    onError: (err) => setError(err),
  })

  const idInvalid = Boolean(nationalId.trim() && !parseChineseResidentId(nationalId.trim()))

  return <Dialog title="快捷新建居民档案" eyebrow="入院登记 · 未建档居民" size="wide" onClose={onClose}
    initialFocusRef={fullNameRef}
    footer={<>
      <Button variant="secondary" onClick={onClose}>取消</Button>
      <Button busy={createMutation.isPending} disabled={!fullName.trim() || !birthDate || idInvalid}
        onClick={() => createMutation.mutate()}>确认建档并选中</Button>
    </>}>
    {Boolean(error) && <Alert tone="error">{errorMessage(error)}</Alert>}
    <form className="inpatient-quick-resident-form" onSubmit={(e) => {
      e.preventDefault()
      if (fullName.trim() && birthDate && !idInvalid) createMutation.mutate()
    }}>
      <div className="inpatient-form-grid">
        <FormField label="患者姓名" required>
          <input ref={fullNameRef} value={fullName} onChange={(e) => setFullName(e.target.value)} required placeholder="如 张三" />
        </FormField>
        <FormField label="身份证号" error={idInvalid ? '请输入 18 位有效身份证号' : undefined}>
          <input value={nationalId} onChange={(e) => handleIdChange(e.target.value)}
            placeholder="18 位身份证号（自动解析性别与出生日期）" maxLength={18} />
        </FormField>
        <FormField label="性别" required>
          <Select aria-label="性别" value={gender} searchable={false} clearable={false}
            onChange={(v) => setGender(v as Resident['gender'])}
            options={[
              { value: '1', label: '男' },
              { value: '2', label: '女' },
              { value: '0', label: '未知的性别' },
              { value: '9', label: '未说明的性别' },
            ]} />
        </FormField>
        <FormField label="出生日期" required>
          <DatePicker aria-label="出生日期" value={birthDate} max={businessToday()} showShortcuts={false}
            onChange={setBirthDate} />
        </FormField>
        <FormField label="联系电话">
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="手机号码" maxLength={20} inputMode="tel" />
        </FormField>
      </div>
      {coverage ? <div className="inpatient-quick-resident-coverage">
        <div className="inpatient-form-grid">
          <FormField label="保障类型" required>
            <DictionarySelect api={api.dictionaries} dictionaryCode="INS_COVERAGE_TYPE"
              value={coverage.sdCoverageType} onChange={(value) => setCoverage({ ...coverage, sdCoverageType: value })} />
          </FormField>
          <FormField label="支付方名称" required>
            <input value={coverage.payerName} placeholder="按实际保障资料填写" required
              onChange={(e) => setCoverage({ ...coverage, payerName: e.target.value })} />
          </FormField>
          <FormField label="医保个人编号/卡号">
            <input value={coverage.memberNo ?? ''} onChange={(e) => setCoverage({ ...coverage, memberNo: e.target.value })} />
          </FormField>
          <FormField label="保障生效日期" required>
            <DatePicker value={coverage.validFrom} required showShortcuts={false}
              onChange={(value) => setCoverage({ ...coverage, validFrom: value })} />
          </FormField>
          <FormField label="保障失效日期">
            <DatePicker value={coverage.validTo ?? ''} showShortcuts={false}
              onChange={(value) => setCoverage({ ...coverage, validTo: value || undefined })} />
          </FormField>
        </div>
        <Button size="sm" variant="text" onClick={() => { setCoverage(null); setError(null) }}>移除保障信息</Button>
      </div> : <div className="inpatient-quick-resident-toggle">
        <Button size="sm" variant="text" onClick={() => setCoverage({ sdCoverageType: '', payerName: '', primary: true, validFrom: businessToday() })}>
          补充医保 / 保障信息
        </Button>
      </div>}
    </form>
  </Dialog>
}
