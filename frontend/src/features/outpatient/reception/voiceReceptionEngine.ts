import type {
  ClinicalAiAnatomyFinding,
  ClinicalAiDraftContext,
  ClinicalAiExaminationIntent,
  ClinicalAiSuggestion,
  ClinicalAiTreatmentRecommendation,
} from '../../../shared/api/clinicalAiApi'
import { examinationSiteSummary } from '../ai/examinationSiteSummary'
import type { AllergyIntolerance } from '../../../shared/api/residentsApi'
import {
  ADULT_ORGANS_GEOM,
  ANATOMY_DATA,
  DENTAL_ARCH_GEOM,
  getBodyGeomMap,
  type AnatomyLaterality,
  type BodyLayer,
  type BodyProfile,
  type DentalDentition,
  type Diagram3DFinding,
  type DiagramClinicalCallout,
  type DiagramFindingTone,
  type DiagramLesionGlow,
} from '../../../shared/clinical/medical-diagrams'
import type { Encounter } from '../../../shared/model'
import type { VitalsSummary } from '../waiting/queueTypes'
import type {
  ConfirmedLaterality,
  TwinFocusMode,
  VoiceDifferentialDiagnosis,
  VoiceDialogueTurn,
  VoiceFollowUpQuestion,
  VoiceReceptionState,
  VoiceRecommendedOrder,
  VoiceSafetyGuardrail,
  VoiceStructuredRecordDraft,
  VoiceVitalState,
  VoiceSpeaker,
} from './voiceReceptionTypes'
import { aiRecordDraftFields } from '../ai/aiDraftAdapter'

interface BodyPartKeywordRule {
  partId: string
  layer: BodyLayer
  title: string
  patterns: RegExp[]
}

const BODY_PART_RULES: BodyPartKeywordRule[] = [
  // 内脏器官（organs）
  { partId: 'lungs', layer: 'organs', title: '呼吸 / 肺部', patterns: [/肺/, /咯血/, /呼吸急促/, /呼吸困难/, /湿啰音/, /哮鸣音/, /胸闷/, /气短/, /气促/] },
  { partId: 'throat', layer: 'organs', title: '咽喉 / 气道', patterns: [/咽痛/, /咽痒/, /咽干/, /咽红/, /喉/, /扁桃体/, /声音嘶哑/, /咳嗽/, /咳痰/, /鼻塞/, /流涕/] },
  { partId: 'thyroid', layer: 'organs', title: '甲状腺', patterns: [/甲状腺/, /颈前肿大/, /甲亢/, /甲减/] },
  { partId: 'heart', layer: 'organs', title: '心脏 / 胸痛', patterns: [/心前区/, /心悸/, /心慌/, /胸痛/, /胸骨后/, /压榨感/, /心律/] },
  { partId: 'stomach', layer: 'organs', title: '胃 / 上腹', patterns: [/胃/, /反酸/, /烧心/, /恶心/, /呕吐/, /上腹痛/, /嗳气/] },
  { partId: 'liver', layer: 'organs', title: '肝脏', patterns: [/肝/, /黄疸/, /右上腹/] },
  { partId: 'gallbladder', layer: 'organs', title: '胆囊', patterns: [/胆囊/, /胆绞痛/, /口苦/] },
  { partId: 'pancreas', layer: 'organs', title: '胰腺', patterns: [/胰腺/, /脂肪泻/] },
  { partId: 'spleen', layer: 'organs', title: '脾脏', patterns: [/脾脏/, /脾大/, /左上腹/] },
  { partId: 'brain', layer: 'organs', title: '头部 / 神经', patterns: [/头晕/, /眩晕/, /昏迷/, /抽搐/, /偏瘫/, /脑/] },
  { partId: 'kidneys', layer: 'organs', title: '肾脏 / 泌尿', patterns: [/肾/, /肾绞痛/, /血尿/, /泡沫尿/, /蛋白尿/] },
  { partId: 'intestines', layer: 'organs', title: '肠道 / 消化', patterns: [/腹泻/, /便秘/, /便血/, /肠鸣/, /脐周/] },
  { partId: 'bladder', layer: 'organs', title: '膀胱 / 排尿', patterns: [/膀胱/, /尿频/, /尿急/, /尿痛/, /排尿/] },
  { partId: 'uterus', layer: 'organs', title: '子宫 / 卵巢', patterns: [/子宫/, /卵巢/, /痛经/, /月经/, /闭经/, /白带/] },
  // 体表正面（front）
  { partId: 'head', layer: 'front', title: '头部 / 前额', patterns: [/头痛/, /偏头痛/, /头皮/, /前额/, /太阳穴/, /后脑/, /头部外伤/] },
  { partId: 'face', layer: 'front', title: '面部 / 五官', patterns: [/鼻塞/, /流涕/, /打喷嚏/, /耳痛/, /耳鸣/, /眼红/, /眼痛/, /结膜/, /口腔溃疡/, /面部皮疹/, /面部浮肿/, /口角歪斜/] },
  { partId: 'neck', layer: 'front', title: '颈部 / 颈椎', patterns: [/颈痛/, /颈椎/, /落枕/, /颈部僵硬/, /颈部淋巴结/] },
  { partId: 'chest', layer: 'front', title: '胸部体表', patterns: [/胸壁/, /肋间/, /乳房/, /乳腺/, /胸部皮疹/] },
  { partId: 'abdomen', layer: 'front', title: '腹部体表', patterns: [/腹痛/, /腹胀/, /腹部压痛/, /反跳痛/, /腹部皮疹/] },
  { partId: 'pelvis', layer: 'front', title: '盆腔 / 下腹', patterns: [/下腹坠痛/, /腹股沟/, /会阴/] },
  { partId: 'upper_limbs', layer: 'front', title: '上肢 / 肩臂手', patterns: [/肩痛/, /肩关节/, /手臂/, /上肢/, /肘关节/, /手腕/, /手指麻/, /手麻/, /手肿/] },
  { partId: 'lower_limbs', layer: 'front', title: '下肢 / 膝腿足', patterns: [/腿痛/, /下肢/, /膝盖/, /膝关节/, /小腿/, /脚踝/, /踝关节/, /足底/, /脚肿/, /下肢水肿/, /(?:脚|踝|膝|腿|下肢)扭伤/, /静脉曲张/, /跛行/] },
  // 体表背面（back）
  { partId: 'upper_back', layer: 'back', title: '上背 / 肩胛', patterns: [/背痛/, /后背/, /上背/, /肩胛/, /背部皮疹/, /胸椎/] },
  { partId: 'lower_back', layer: 'back', title: '腰部 / 腰椎', patterns: [/腰痛/, /腰酸/, /腰椎/, /腰肌/, /闪腰/, /腰部扭伤/, /肾区叩击痛/, /弯腰受限/] },
  { partId: 'gluteal', layer: 'back', title: '臀部 / 骶尾', patterns: [/臀部/, /屁股/, /坐骨神经/, /骶尾/, /肛周/] },
]

const LEFT_LATERALITY_RE = /左(?:侧|边|半边|这?(?:条|只|个)?(?:腿|脚|足|下肢|上肢|手|臂|肩|膝|踝|臀|屁股|腰|胸|肺|眼|耳|脸|肾))/g
const RIGHT_LATERALITY_RE = /右(?:侧|边|半边|这?(?:条|只|个)?(?:腿|脚|足|下肢|上肢|手|臂|肩|膝|踝|臀|屁股|腰|胸|肺|眼|耳|脸|肾))/g
const BILATERAL_LATERALITY_RE = /双(?:侧|肺|下肢|上肢|腿|脚|膝|踝|手|肩|臀|肾|眼|耳)|两(?:侧|腿|脚|膝|手)/
const MIDLINE_PART_IDS = new Set([
  'brain',
  'throat',
  'thyroid',
  'heart',
  'liver',
  'gallbladder',
  'stomach',
  'spleen',
  'pancreas',
  'intestines',
  'bladder',
  'uterus',
  'head',
  'neck',
  'chest',
  'abdomen',
  'pelvis',
  'upper_back',
  'lower_back',
])
const SCIATIC_RADIATION_RE = /坐骨神经|(?:臀部|屁股).*(?:放射|拉着|扯着|连着|腿|脚|麻)|(?:放射|拉着|扯着).*(?:腿|脚|下肢)/

/** 侧别询问（“左边还是右边”“哪边”）或否定侧别（“左侧无不适”“左边不疼”）不能作为患侧证据。 */
const LATERALITY_QUESTION_CLAUSE_RE = /还是|哪(?:边|侧|一边|一侧|条|只)|[？?]$|(?:吗|呢)$/
const LATERALITY_NEGATED_CLAUSE_RE = /(?:无|没有?|未|不)(?:疼|痛|麻|肿|胀|酸|不适|异常|明显|症状)|正常|没事|还好/

function lateralityEvidenceText(corpus: string): string {
  return corpus
    .replace(/([？?])/g, '$1\n')
    .split(/[，,。；;！!\n]+/)
    .map((clause) => clause.trim())
    .filter((clause) => clause && !LATERALITY_QUESTION_CLAUSE_RE.test(clause) && !LATERALITY_NEGATED_CLAUSE_RE.test(clause))
    .join('。')
}

/**
 * 按优先级依次尝试多个语料，返回第一个明确提及左/右侧的结果。
 * AI 结构化主诉/现病史已综合医患纠正，优先于未区分角色的 ASR 原文（后者常把“这边”误识为“左边”）。
 */
export function resolveLateralityFromSources(sources: Array<string | undefined>): {
  laterality: AnatomyLaterality
  conflict: boolean
} {
  let fallback: { laterality: AnatomyLaterality; conflict: boolean } | null = null
  for (const source of sources) {
    if (!source?.trim()) continue
    const info = extractLateralityInfo(source)
    if (info.laterality === 'left' || info.laterality === 'right') return info
    fallback ??= info
  }
  return fallback ?? { laterality: 'bilateral', conflict: false }
}

export function extractLateralityInfo(corpus: string): {
  laterality: AnatomyLaterality
  conflict: boolean
} {
  const sanitized = lateralityEvidenceText(corpus)
    .replace(/双?肺呼吸音清[^，,。；;\n]*/g, '')
    .replace(/(?:无|未见|否认|未闻及)[^，,。；;\n]*/g, '')
  let lastLeftIndex = -1
  let lastRightIndex = -1
  for (const m of sanitized.matchAll(LEFT_LATERALITY_RE)) {
    if (typeof m.index === 'number') lastLeftIndex = m.index
  }
  for (const m of sanitized.matchAll(RIGHT_LATERALITY_RE)) {
    if (typeof m.index === 'number') lastRightIndex = m.index
  }
  if (lastLeftIndex >= 0 && lastRightIndex >= 0) {
    return { laterality: lastLeftIndex > lastRightIndex ? 'left' : 'right', conflict: true }
  }
  if (lastLeftIndex >= 0) return { laterality: 'left', conflict: false }
  if (lastRightIndex >= 0) return { laterality: 'right', conflict: false }
  if (BILATERAL_LATERALITY_RE.test(sanitized)) return { laterality: 'bilateral', conflict: false }
  return { laterality: 'bilateral', conflict: false }
}

const DENTAL_SIGNAL_RE = /口腔|牙|龋|牙髓|牙周|牙龈|智齿|咬合|换牙|乳牙|恒牙|多生牙|#[1-8][1-8]\b|[1-8][1-8]\s*号?牙/
const GREETING_ONLY_RE = /^(?:您好|你好|早上好|下午好|晚上好|请坐|请问|谢谢|不客气|嗯|好的|哦|是吗|没事)$/
const PRIMARY_TOOTH_RE = /^[5-8][1-5]$/
const PERMANENT_TOOTH_RE = /^[1-4][1-8]$/

const QUESTION_CLAUSE_RE = /[？?]$|(?:有没有|有无|是否|吗|呢)$/
const NEGATIVE_CLAUSE_RE = /(?:否认|未见|未诉|未出现|没有|不伴|不过敏|未过敏|无过敏|无药物过敏|无食物过敏|排除|并非|不是|呼吸音清|未闻及|家族史|父亲|母亲|无明显|(?:^|[、，,；;\s])无(?!创|法|力|奈|故|诱因))/
const HISTORICAL_VITAL_RE = /(?:最高|最低|昨晚|昨夜|昨天|前天|前晚|之前|此前|以前|曾经|当时|退热前|退烧前|烧到|高烧到|发烧到|平时)/
const NON_INQUIRY_MISSING_RE = /^(?:补充主诉|补充现病史|补充既往史|补充与本次就诊相关的查体|补充诊疗计划|补录血压|补充至少一条.*诊断|完善.*病历|补充.*体格检查|补充.*随访)/

export function isClinicalInquiryHint(text: string): boolean {
  const trimmed = text.trim()
  return Boolean(trimmed) && !NON_INQUIRY_MISSING_RE.test(trimmed)
}

/** Split free text into clinically affirmative clauses, filtering out questions, negations, and family history. */
export function positiveClinicalClauses(text: string): string[] {
  return text
    .replace(/([？?])/g, '$1\n')
    .split(/[，,。；;！!\n]+/)
    .map((raw) => raw.trim())
    .filter(Boolean)
    .filter((clause) => {
      if (QUESTION_CLAUSE_RE.test(clause)) return false
      const normalized = clause.replace(/无明显诱因|无诱因/g, '').trim()
      if (!normalized) return false
      return !NEGATIVE_CLAUSE_RE.test(normalized)
    })
}

export function evaluateVitalsPresentation(raw: {
  temperature?: number
  pulseRate?: number
  oxygenSaturation?: number
  systolic?: number
  diastolic?: number
}): VoiceVitalState {
  const { temperature, pulseRate, oxygenSaturation, systolic, diastolic } = raw

  let temperatureTone: DiagramFindingTone = 'normal'
  let temperatureNote = '待问诊或分诊测量'
  let temperatureBadge = '待采集'
  if (typeof temperature === 'number' && temperature > 0) {
    if (temperature >= 38.0 || temperature < 35.5) {
      temperatureTone = 'lesion'
      temperatureBadge = temperature >= 38.0 ? '中高热' : '低体温'
      temperatureNote = temperature >= 38.0 ? '高热警惕感染灶' : '体温偏低注意保暖复测'
    } else if (temperature >= 37.3) {
      temperatureTone = 'local'
      temperatureBadge = '低热'
      temperatureNote = '轻度发热（需动态复测）'
    } else {
      temperatureTone = 'normal'
      temperatureBadge = '正常'
      temperatureNote = '体温处于正常区间'
    }
  }

  let pulseTone: DiagramFindingTone = 'normal'
  let pulseNote = '待问诊或分诊测量'
  let pulseBadge = '待采集'
  if (typeof pulseRate === 'number' && pulseRate > 0) {
    if (pulseRate >= 110 || pulseRate < 50) {
      pulseTone = 'lesion'
      pulseBadge = pulseRate >= 110 ? '显著偏快' : '显著偏缓'
      pulseNote = pulseRate >= 110 ? '显著心动过速' : '显著心动过缓'
    } else if (pulseRate >= 100 || pulseRate < 55) {
      pulseTone = 'local'
      pulseBadge = pulseRate >= 100 ? '偏快' : '偏缓'
      pulseNote = pulseRate >= 100 ? '心率偏快（结合发热/疼痛评估）' : '心率偏缓'
    } else {
      pulseTone = 'normal'
      pulseBadge = '平稳'
      pulseNote = '心率处于静息平稳范围'
    }
  }

  let spo2Tone: DiagramFindingTone = 'normal'
  let spo2Note = '待问诊或分诊测量'
  let spo2Badge = '待采集'
  if (typeof oxygenSaturation === 'number' && oxygenSaturation > 0) {
    if (oxygenSaturation < 93) {
      spo2Tone = 'lesion'
      spo2Badge = '低氧警示'
      spo2Note = '低氧血症警示，评估吸氧'
    } else if (oxygenSaturation < 95) {
      spo2Tone = 'local'
      spo2Badge = '偏低'
      spo2Note = '指脉氧偏低（建议复测）'
    } else {
      spo2Tone = 'calm'
      spo2Badge = '良好'
      spo2Note = '未吸氧下氧合平稳'
    }
  }

  let bpTone: DiagramFindingTone = 'normal'
  let bpNote = '待问诊或分诊测量'
  let bpBadge = '待采集'
  if (typeof systolic === 'number' && typeof diastolic === 'number' && systolic > 0 && diastolic > 0) {
    if (systolic >= 160 || diastolic >= 100 || systolic < 90) {
      bpTone = 'lesion'
      bpBadge = systolic < 90 ? '低血压' : '显著升高'
      bpNote = systolic < 90 ? '低血压预警（注意休克风险）' : '血压显著升高（警惕高血压急症）'
    } else if (systolic >= 140 || diastolic >= 90) {
      bpTone = 'local'
      bpBadge = '偏高'
      bpNote = '血压偏高（建议静息复测）'
    } else {
      bpTone = 'normal'
      bpBadge = '平稳'
      bpNote = '血压平稳'
    }
  }

  return {
    temperature,
    pulseRate,
    oxygenSaturation,
    systolic,
    diastolic,
    temperatureNote,
    pulseNote,
    spo2Note,
    bpNote,
    temperatureBadge,
    pulseBadge,
    spo2Badge,
    bpBadge,
    temperatureTone,
    pulseTone,
    spo2Tone,
    bpTone,
  }
}

export function buildRealGuardrails(params: {
  allergies: AllergyIntolerance[]
  vitals: VoiceVitalState
  turns: VoiceDialogueTurn[]
  aiAlerts?: ClinicalAiSuggestion['safetyAlerts']
  confirmedLaterality?: ConfirmedLaterality
}): VoiceSafetyGuardrail[] {
  const { allergies, vitals, turns, aiAlerts, confirmedLaterality } = params
  const result: VoiceSafetyGuardrail[] = []

  const activeAllergies = allergies.filter((a) => a.assertionType === 'ALLERGY')
  if (activeAllergies.length > 0) {
    result.push({
      id: 'guard-ehr-allergy',
      severity: 'CRITICAL',
      title: `健康档案已知过敏：${activeAllergies.map((a) => a.substanceDisplay).join('、')}`,
      detail: '开立任何处方或处置前系统将自动校对过敏成分，严禁绕过拦截规则。',
      source: 'ALLERGY',
    })
  } else {
    const mentionedDrugAllergy = turns
      .filter((t) => t.kind !== 'QUESTION')
      .map((t) => ({ turn: t, positiveAllergy: positiveClinicalClauses(t.text).find((clause) => /过敏/.test(clause)) }))
      .find((item) => Boolean(item.positiveAllergy))
    if (mentionedDrugAllergy?.positiveAllergy) {
      result.push({
        id: 'guard-voice-allergy',
        severity: 'WARNING',
        title: '问诊提及过敏史线索（待核对）',
        detail: `对话提及：“${mentionedDrugAllergy.positiveAllergy}”，请核实后完善结构化过敏记录。`,
        source: 'ALLERGY',
      })
    }
  }

  if (vitals.systolic && vitals.diastolic && (vitals.systolic >= 160 || vitals.diastolic >= 100 || vitals.systolic < 90)) {
    result.push({
      id: 'guard-vitals-bp',
      severity: 'WARNING',
      title: `血压异常警戒（${vitals.systolic}/${vitals.diastolic} mmHg）`,
      detail: vitals.bpNote,
      source: 'VITALS',
    })
  }

  if (vitals.oxygenSaturation && vitals.oxygenSaturation < 94) {
    result.push({
      id: 'guard-vitals-spo2',
      severity: 'CRITICAL',
      title: `低氧合警示（SpO2 ${vitals.oxygenSaturation}%）`,
      detail: vitals.spo2Note,
      source: 'VITALS',
    })
  }

  const turnsText = turns.filter((t) => t.kind !== 'QUESTION').map((t) => t.text).join('。')
  if (!confirmedLaterality && turnsText && extractLateralityInfo(turnsText).conflict) {
    result.push({
      id: 'guard-laterality-conflict',
      severity: 'WARNING',
      title: '左右侧别表述不一致（请核对患侧）',
      detail: '对话中先后提及左侧与右侧症状，请与患者确认准确患侧后再开立检查或处置。',
      source: 'CLINICAL',
    })
  }

  if (aiAlerts?.length) {
    for (const [idx, alert] of aiAlerts.entries()) {
      result.push({
        id: `guard-ai-${idx}`,
        severity: alert.level,
        title: alert.title,
        detail: alert.detail,
        source: 'AI_ALERT',
      })
    }
  }

  return result
}

function collectRawDentalToothIds(text: string): string[] {
  const ids: string[] = []
  for (const clause of positiveClinicalClauses(text)) {
    for (const m of clause.matchAll(/#([1-8][1-8])\b|([1-8][1-8])\s*号?牙/g)) {
      const id = m[1] || m[2]
      if (id) ids.push(id)
    }
    if (DENTAL_SIGNAL_RE.test(clause)) {
      for (const m of clause.matchAll(/(?<![\d./])([1-8][1-8])(?![\d./°℃%次])/g)) {
        if (m[1]) ids.push(m[1])
      }
    }
  }
  return [...new Set(ids)]
}

function extractDentalToothIdsFromText(text: string): string[] {
  return collectRawDentalToothIds(text).filter((id) => Boolean(DENTAL_ARCH_GEOM.permanent[id] || DENTAL_ARCH_GEOM.primary[id]))
}

export function recommendedDentitionForContext(params: {
  defaultDentition?: DentalDentition
  corpus: string
  findings?: ClinicalAiAnatomyFinding[]
}): DentalDentition {
  const fallback = params.defaultDentition ?? 'permanent'
  const positiveCorpus = positiveClinicalClauses(params.corpus).join(' ')
  const positiveFindings = (params.findings ?? []).filter(
    (item) => item.targetType === 'DENTAL' && item.polarity === 'POSITIVE'
  )

  if (/多生牙|额外牙/.test(positiveCorpus) || positiveFindings.some((f) => f.targetId.startsWith('SN_'))) {
    return 'supernumerary'
  }

  const toothIds = new Set<string>([
    ...collectRawDentalToothIds(params.corpus),
    ...positiveFindings.map((f) => f.targetId),
  ])
  const hasPrimary = [...toothIds].some((id) => PRIMARY_TOOTH_RE.test(id))
  const hasPermanent = [...toothIds].some((id) => PERMANENT_TOOTH_RE.test(id))

  if (hasPrimary && hasPermanent) return 'mixed'
  if (/乳牙/.test(positiveCorpus) && /恒牙|智齿/.test(positiveCorpus)) return 'mixed'
  if (/混合牙|替牙期|换牙|乳恒牙交替|乳牙滞留/.test(positiveCorpus)) return 'mixed'
  if (/乳牙/.test(positiveCorpus) || (hasPrimary && !hasPermanent)) return 'primary'
  if (/恒牙|智齿|阻生齿|阻生牙/.test(positiveCorpus) || (hasPermanent && !hasPrimary)) return 'permanent'
  return fallback
}

const DIAGNOSIS_BODY_RULES: Array<{
  partId: string
  layer: BodyLayer
  title: string
  code: RegExp
  name: RegExp
}> = [
  { partId: 'throat', layer: 'organs', title: '咽喉 / 气道', code: /^J(0[0-6]|3[0-9])/i, name: /上呼吸道|咽炎|扁桃体|喉炎|鼻炎|鼻窦炎|感冒/ },
  { partId: 'lungs', layer: 'organs', title: '呼吸 / 肺部', code: /^J(09|1[0-8]|2[0-2]|4[0-7]|8\d|9\d)/i, name: /肺炎|支气管|哮喘|慢阻肺|肺气肿/ },
  { partId: 'gluteal', layer: 'back', title: '臀部 / 坐骨神经', code: /^M54\.3|^G57/i, name: /坐骨神经/ },
  { partId: 'lower_back', layer: 'back', title: '腰部 / 腰椎', code: /^M51|^M54\.5/i, name: /腰椎间盘|腰痛|腰肌/ },
  { partId: 'neck', layer: 'front', title: '颈部 / 颈椎', code: /^M50|^M54\.2/i, name: /颈椎/ },
  { partId: 'lower_limbs', layer: 'front', title: '下肢 / 膝腿足', code: /^M17/i, name: /膝关节|半月板/ },
  { partId: 'heart', layer: 'organs', title: '心脏 / 胸痛', code: /^I2[0-5]|^I4[7-9]/i, name: /冠心病|心绞痛|心律/ },
  { partId: 'stomach', layer: 'organs', title: '胃 / 上腹', code: /^K2[1-9]/i, name: /胃炎|胃溃疡|反流/ },
]

function diagnosisBodyRule(dx?: { code?: string; display?: string }): BodyPartKeywordRule | null {
  if (!dx) return null
  const code = (dx.code ?? '').trim()
  const display = (dx.display ?? '').trim()
  const matched = DIAGNOSIS_BODY_RULES.find((rule) => (code && rule.code.test(code)) || (display && rule.name.test(display)))
  return matched ? { partId: matched.partId, layer: matched.layer, title: matched.title, patterns: [] } : null
}

function detectCalmBodyIds(corpus: string): string[] {
  const calm: string[] = []
  if (/双?肺呼吸音清|肺部?未闻及/.test(corpus)) calm.push('lungs')
  if (/心律齐|心音正常|未闻及(?:病理性)?杂音/.test(corpus)) calm.push('heart')
  return calm
}

function matchBodyRules(text: string): BodyPartKeywordRule[] {
  const positiveCorpus = positiveClinicalClauses(text).join(' ')
  if (!positiveCorpus) return []
  return BODY_PART_RULES.filter((rule) => rule.patterns.some((p) => p.test(positiveCorpus)))
}

function buildBodyOverlayFromCorpus(
  corpus: string,
  chiefOrDxTitle?: string,
  bodyProfile: BodyProfile = 'male',
  focusText?: string,
  priorityRule?: BodyPartKeywordRule | null,
) {
  const fullMatched = matchBodyRules(corpus)
  const focusMatched = focusText ? matchBodyRules(focusText) : []
  const sciaticBoostRule = SCIATIC_RADIATION_RE.test(corpus)
    ? BODY_PART_RULES.find((rule) => rule.partId === 'gluteal') ?? null
    : null
  const orderedRules: BodyPartKeywordRule[] = []
  for (const rule of [
    ...(priorityRule ? [priorityRule] : []),
    ...(sciaticBoostRule ? [sciaticBoostRule] : []),
    ...focusMatched,
    ...fullMatched,
  ]) {
    if (!orderedRules.some((item) => item.partId === rule.partId)) {
      orderedRules.push(rule)
    }
  }
  const matchedRules = orderedRules.slice(0, 3)
  const lesionBodyIds: string[] = []
  const localBodyIds: string[] = []
  const bodyGlows: DiagramLesionGlow[] = []
  const bodyCallouts: DiagramClinicalCallout[] = []

  matchedRules.forEach((rule, index) => {
    const geom = getBodyGeomMap(bodyProfile, rule.layer)[rule.partId] ?? ADULT_ORGANS_GEOM[rule.partId]
    if (!geom) return
    const tone: DiagramFindingTone = index === 0 ? 'lesion' : 'local'
    if (index === 0) lesionBodyIds.push(rule.partId)
    else localBodyIds.push(rule.partId)

    const anchorX = geom.badge.x
    const anchorY = geom.badge.y
    bodyGlows.push({
      id: `glow-${rule.partId}`,
      targetId: rule.partId,
      cx: anchorX,
      cy: anchorY,
      rx: 46,
      ry: 52,
      tone,
    })

    const side: 'left' | 'right' = index % 2 === 0 ? 'right' : 'left'
    const boxWidth = 236
    const boxX = side === 'left' ? 16 : 848 - boxWidth - 16
    const boxY = Math.max(72, Math.min(720, anchorY - 120 + index * 96))
    const bendX = side === 'left' ? boxX + boxWidth : boxX
    const bendY = boxY + 64

    bodyCallouts.push({
      id: `callout-${rule.partId}`,
      targetId: rule.partId,
      tone,
      anchorX,
      anchorY,
      side,
      bendX,
      bendY,
      boxX,
      boxY,
      boxWidth,
      title: index === 0 && chiefOrDxTitle
        ? (chiefOrDxTitle.length > 10 ? `${chiefOrDxTitle.slice(0, 10)}…` : chiefOrDxTitle)
        : rule.title,
      subtitle: '实时语音与病历特征定位',
    })
  })

  return {
    recommendedBodyLayer: matchedRules[0]?.layer ?? null,
    selectedPartId: matchedRules[0]?.partId ?? '',
    lesionBodyIds,
    localBodyIds,
    bodyGlows,
    bodyCallouts,
  }
}

function buildBodyFindings3D(params: {
  lesionBodyIds: string[]
  localBodyIds: string[]
  calmBodyIds: string[]
  bodyCallouts: DiagramClinicalCallout[]
  corpus: string
  /** 按优先级排列的侧别语料；首个明确左/右侧的语料胜出，全部缺省时回退 corpus。 */
  lateralitySources?: Array<string | undefined>
  /** 医生一键核对确认的患侧，优先级最高。 */
  confirmedLaterality?: ConfirmedLaterality
}): Diagram3DFinding[] {
  const { lesionBodyIds, localBodyIds, calmBodyIds, bodyCallouts, corpus, lateralitySources, confirmedLaterality } = params
  const latInfo = confirmedLaterality
    ? { laterality: confirmedLaterality as AnatomyLaterality, conflict: false }
    : resolveLateralityFromSources([...(lateralitySources ?? []), corpus])
  const hasSciaticRadiation = SCIATIC_RADIATION_RE.test(corpus)
  const findings: Diagram3DFinding[] = []
  const seen = new Set<string>()

  const resolveLaterality = (partId: string): AnatomyLaterality => {
    if (MIDLINE_PART_IDS.has(partId)) return 'midline'
    return latInfo.laterality === 'midline' ? 'bilateral' : latInfo.laterality
  }

  const radiationLaterality: 'left' | 'right' | 'bilateral' =
    latInfo.laterality === 'right' || latInfo.laterality === 'left'
      ? latInfo.laterality
      : 'bilateral'

  const pushFinding = (partId: string, tone: DiagramFindingTone) => {
    if (seen.has(partId)) return
    seen.add(partId)
    const callout = bodyCallouts.find((c) => c.targetId === partId)
    const label = ANATOMY_DATA[partId]?.name ?? partId
    const radiationPath = tone === 'lesion' && hasSciaticRadiation
      ? (partId === 'lower_back'
        ? ['lower_back', 'gluteal', 'lower_limbs']
        : partId === 'gluteal' || partId === 'lower_limbs'
          ? ['gluteal', 'lower_limbs']
          : undefined)
      : undefined
    findings.push({
      id: `3d-${partId}`,
      targetId: partId,
      tone,
      laterality: resolveLaterality(partId),
      ...(radiationPath ? { radiationLaterality } : {}),
      title: callout?.title ?? label,
      subtitle: tone === 'calm' ? '实时查体平稳 / 已排除' : (callout?.subtitle ?? '实时语音与病历特征定位'),
      ...(radiationPath ? { radiationPath } : {}),
    })
  }

  lesionBodyIds.forEach((id) => pushFinding(id, 'lesion'))
  localBodyIds.forEach((id) => pushFinding(id, 'local'))
  calmBodyIds.forEach((id) => pushFinding(id, 'calm'))
  return findings
}

function buildDentalOverlayFromCorpus(
  corpus: string,
  chiefOrDxTitle?: string,
  dentition: DentalDentition = 'permanent',
) {
  const geomKey: 'permanent' | 'mixed' | 'primary' = dentition === 'supernumerary' ? 'permanent' : dentition
  const preferredGeom = DENTAL_ARCH_GEOM[geomKey]
  const uniqueTeeth = extractDentalToothIdsFromText(corpus).slice(0, 2)

  const lesionToothIds: string[] = []
  const localToothIds: string[] = []
  const dentalGlows: DiagramLesionGlow[] = []
  const dentalCallouts: DiagramClinicalCallout[] = []

  uniqueTeeth.forEach((toothId, index) => {
    const g = preferredGeom[toothId] ?? DENTAL_ARCH_GEOM.permanent[toothId] ?? DENTAL_ARCH_GEOM.primary[toothId]
    if (!g) return
    const tone: DiagramFindingTone = index === 0 ? 'lesion' : 'local'
    if (index === 0) lesionToothIds.push(toothId)
    else localToothIds.push(toothId)

    dentalGlows.push({
      id: `glow-tooth-${toothId}`,
      targetId: toothId,
      cx: g.cx,
      cy: g.cy,
      rx: 44,
      ry: 44,
      tone,
    })

    const side: 'left' | 'right' = g.cx <= 512 ? 'left' : 'right'
    const boxWidth = 224
    const boxX = side === 'left' ? 16 : 1024 - boxWidth - 16
    const boxY = Math.max(80, Math.min(820, g.cy - 40 + index * 110))
    const bendX = side === 'left' ? boxX + boxWidth : boxX
    const bendY = boxY + 64

    dentalCallouts.push({
      id: `callout-tooth-${toothId}`,
      targetId: toothId,
      tone,
      anchorX: g.cx,
      anchorY: g.cy,
      side,
      bendX,
      bendY,
      boxX,
      boxY,
      boxWidth,
      title: index === 0 && chiefOrDxTitle ? `#${toothId} · ${chiefOrDxTitle.slice(0, 10)}` : `#${toothId} 牙位`,
      subtitle: '对话提及受累牙位',
    })
  })

  return {
    selectedToothId: uniqueTeeth[0] ?? '',
    lesionToothIds,
    localToothIds,
    dentalGlows,
    dentalCallouts,
  }
}

export function recommendedBodyLayerForFindings(findings?: ClinicalAiAnatomyFinding[]): BodyLayer | null {
  if (!findings?.length) return null
  const primary = findings.find((item) => item.targetType === 'BODY' && item.polarity === 'POSITIVE' && item.severity === 'PRIMARY')
    ?? findings.find((item) => item.targetType === 'BODY' && item.polarity === 'POSITIVE')
  if (!primary) return null
  return ANATOMY_DATA[primary.targetId]?.layer ?? null
}

function buildOverlaysFromAnatomyFindings(
  findings: ClinicalAiAnatomyFinding[],
  fallbackSelectedPart: string,
  fallbackSelectedTooth: string,
  bodyProfile: BodyProfile = 'male',
  dentition: DentalDentition = 'permanent',
) {
  const lesionBodyIds: string[] = []
  const localBodyIds: string[] = []
  const calmBodyIds: string[] = []
  const bodyGlows: DiagramLesionGlow[] = []
  const bodyCallouts: DiagramClinicalCallout[] = []
  const lesionToothIds: string[] = []
  const localToothIds: string[] = []
  const dentalGlows: DiagramLesionGlow[] = []
  const dentalCallouts: DiagramClinicalCallout[] = []

  const bodyFindings = findings.filter((item) => item.targetType === 'BODY')
  const dentalFindings = findings.filter((item) => item.targetType === 'DENTAL')
  const geomKey: 'permanent' | 'mixed' | 'primary' = dentition === 'supernumerary' ? 'permanent' : dentition
  const dentalGeomMap = DENTAL_ARCH_GEOM[geomKey]

  let bodyCalloutIndex = 0
  for (const finding of bodyFindings) {
    const partId = finding.targetId
    const layer = ANATOMY_DATA[partId]?.layer ?? 'organs'
    const geom = getBodyGeomMap(bodyProfile, layer)[partId] ?? ADULT_ORGANS_GEOM[partId]
    if (finding.polarity === 'NEGATIVE') {
      if (!calmBodyIds.includes(partId)) calmBodyIds.push(partId)
      continue
    }
    const tone: DiagramFindingTone = finding.severity === 'PRIMARY' ? 'lesion' : 'local'
    if (tone === 'lesion') lesionBodyIds.push(partId)
    else localBodyIds.push(partId)
    if (!geom || bodyCalloutIndex >= 3) continue

    const anchorX = geom.badge.x
    const anchorY = geom.badge.y
    bodyGlows.push({
      id: `glow-${partId}`,
      targetId: partId,
      cx: anchorX,
      cy: anchorY,
      rx: 46,
      ry: 52,
      tone,
    })

    const side: 'left' | 'right' = bodyCalloutIndex % 2 === 0 ? 'right' : 'left'
    const boxWidth = 236
    const boxX = side === 'left' ? 16 : 848 - boxWidth - 16
    const boxY = Math.max(72, Math.min(720, anchorY - 120 + bodyCalloutIndex * 96))
    const bendX = side === 'left' ? boxX + boxWidth : boxX
    const bendY = boxY + 64
    bodyCallouts.push({
      id: `callout-${partId}`,
      targetId: partId,
      tone,
      anchorX,
      anchorY,
      side,
      bendX,
      bendY,
      boxX,
      boxY,
      boxWidth,
      title: finding.label.length > 12 ? `${finding.label.slice(0, 12)}…` : finding.label,
      subtitle: finding.detail || 'AI 临床语义定位',
    })
    bodyCalloutIndex += 1
  }

  let dentalCalloutIndex = 0
  for (const finding of dentalFindings) {
    if (finding.polarity !== 'POSITIVE') continue
    const toothId = finding.targetId
    const geom = dentalGeomMap[toothId] ?? DENTAL_ARCH_GEOM.permanent[toothId] ?? DENTAL_ARCH_GEOM.primary[toothId]
    if (!geom) continue
    const tone: DiagramFindingTone = finding.severity === 'PRIMARY' ? 'lesion' : 'local'
    if (tone === 'lesion') lesionToothIds.push(toothId)
    else localToothIds.push(toothId)
    if (dentalCalloutIndex >= 2) continue

    dentalGlows.push({
      id: `glow-tooth-${toothId}`,
      targetId: toothId,
      cx: geom.cx,
      cy: geom.cy,
      rx: 44,
      ry: 44,
      tone,
    })

    const side: 'left' | 'right' = geom.cx <= 512 ? 'left' : 'right'
    const boxWidth = 224
    const boxX = side === 'left' ? 16 : 1024 - boxWidth - 16
    const boxY = Math.max(80, Math.min(820, geom.cy - 40 + dentalCalloutIndex * 110))
    const bendX = side === 'left' ? boxX + boxWidth : boxX
    const bendY = boxY + 64
    dentalCallouts.push({
      id: `callout-tooth-${toothId}`,
      targetId: toothId,
      tone,
      anchorX: geom.cx,
      anchorY: geom.cy,
      side,
      bendX,
      bendY,
      boxX,
      boxY,
      boxWidth,
      title: `#${toothId} · ${finding.label.slice(0, 10)}`,
      subtitle: finding.detail || 'AI 临床牙位定位',
    })
    dentalCalloutIndex += 1
  }

  const hasPositiveBody = lesionBodyIds.length > 0 || localBodyIds.length > 0
  const hasPositiveDental = lesionToothIds.length > 0 || localToothIds.length > 0
  return {
    twinMode: hasPositiveDental && !hasPositiveBody ? ('dental' as const)
      : hasPositiveBody && !hasPositiveDental ? ('body' as const) : null,
    selectedPartId: lesionBodyIds[0] ?? localBodyIds[0] ?? calmBodyIds[0] ?? fallbackSelectedPart,
    selectedToothId: lesionToothIds[0] ?? localToothIds[0] ?? fallbackSelectedTooth,
    lesionBodyIds,
    localBodyIds,
    calmBodyIds,
    bodyGlows,
    bodyCallouts,
    lesionToothIds,
    localToothIds,
    dentalGlows,
    dentalCallouts,
  }
}

export function detectDefaultTwinMode(encounter: Encounter, corpus: string, departmentName?: string): TwinFocusMode {
  const hint = `${departmentName ?? ''} ${encounter.chiefComplaint ?? ''} ${corpus}`
  return DENTAL_SIGNAL_RE.test(hint) ? 'dental' : 'body'
}

export function createInitialVoiceState(params: {
  encounter: Encounter
  departmentName?: string
  triageVitals?: VitalsSummary | null
  allergies: AllergyIntolerance[]
  aiContext?: ClinicalAiDraftContext | null
  bodyProfile?: BodyProfile
  defaultDentition?: DentalDentition
}): VoiceReceptionState {
  const { encounter, departmentName, triageVitals, allergies, aiContext, bodyProfile = 'male', defaultDentition = 'permanent' } = params

  const structuredDraft: VoiceStructuredRecordDraft = {
    chiefComplaint: aiContext?.chiefComplaint ?? encounter.chiefComplaint ?? '',
    presentIllness: aiContext?.presentIllness ?? '',
    medicalHistory: aiContext?.medicalHistory ?? '',
    physicalExam: aiContext?.physicalExam ?? '',
    allergyHistory:
      aiContext?.allergyHistory ||
      (allergies.some((a) => a.assertionType === 'ALLERGY')
        ? allergies.filter((a) => a.assertionType === 'ALLERGY').map((a) => a.substanceDisplay).join('、')
        : ''),
    medicationHistory: aiContext?.medicationHistory ?? '',
    auxiliaryExaminations: aiContext?.auxiliaryExaminations ?? '',
    healthEducation: aiContext?.healthEducation ?? '',
    followUp: aiContext?.followUp ?? '',
  }

  const vitals = evaluateVitalsPresentation({
    temperature: aiContext?.temperature ?? triageVitals?.temperature,
    pulseRate: aiContext?.pulseRate ?? triageVitals?.pulseRate,
    oxygenSaturation: aiContext?.oxygenSaturation ?? triageVitals?.spo2,
    systolic: aiContext?.systolic ?? triageVitals?.systolic ?? encounter.systolic,
    diastolic: aiContext?.diastolic ?? triageVitals?.diastolic ?? encounter.diastolic,
  })

  const corpus = [structuredDraft.chiefComplaint, structuredDraft.presentIllness, structuredDraft.physicalExam].join(' ')
  const twinMode = detectDefaultTwinMode(encounter, corpus, departmentName)
  const recommendedDentition = recommendedDentitionForContext({ defaultDentition, corpus })
  const bodyOverlay = buildBodyOverlayFromCorpus(corpus, structuredDraft.chiefComplaint || undefined, bodyProfile)
  const dentalOverlay = buildDentalOverlayFromCorpus(corpus, structuredDraft.chiefComplaint || undefined, recommendedDentition)

  const existingDiagnoses: VoiceDifferentialDiagnosis[] = (aiContext?.diagnoses?.length ? aiContext.diagnoses : encounter.diagnoses).map(
    (d, idx) => ({
      id: `existing-dx-${d.code}-${idx}`,
      code: d.code,
      display: d.display,
      sourceDiagnosis: d,
      evidence: ['当前就诊已有诊断'],
      adopted: true,
    })
  )

  return {
    twinMode,
    recommendedBodyLayer: bodyOverlay.recommendedBodyLayer,
    recommendedDentition,
    selectedPartId: bodyOverlay.selectedPartId,
    selectedToothId: dentalOverlay.selectedToothId,
    lesionBodyIds: bodyOverlay.lesionBodyIds,
    localBodyIds: bodyOverlay.localBodyIds,
    calmBodyIds: [],
    bodyGlows: bodyOverlay.bodyGlows,
    bodyCallouts: bodyOverlay.bodyCallouts,
    bodyFindings3D: buildBodyFindings3D({
      lesionBodyIds: bodyOverlay.lesionBodyIds,
      localBodyIds: bodyOverlay.localBodyIds,
      calmBodyIds: [],
      bodyCallouts: bodyOverlay.bodyCallouts,
      corpus,
    }),
    lesionToothIds: dentalOverlay.lesionToothIds,
    localToothIds: dentalOverlay.localToothIds,
    dentalGlows: dentalOverlay.dentalGlows,
    dentalCallouts: dentalOverlay.dentalCallouts,
    vitals,
    turns: [],
    dialogueSummaries: [],
    differentials: existingDiagnoses,
    riskLevel: 'UNASSESSED',
    riskSummary: '尚无语音或结构化推理输入；开启语音拾音或录入医患对话后，系统将结合患者分诊与过敏档案实时评估风险。',
    guardrails: buildRealGuardrails({ allergies, vitals, turns: [] }),
    followUps: [],
    orders: [],
    structuredDraft,
    protectedFields: aiRecordDraftFields.filter((field) => aiContext?.[field] != null && aiContext[field] !== ''),
    aiStatusMessage: '就绪：可开启实时语音识别，或在下方直接输入医患口述内容。',
  }
}

export function hasClinicalInputForAutoAi(
  turns: VoiceDialogueTurn[],
  structuredDraft: VoiceStructuredRecordDraft,
): boolean {
  if (Object.values(structuredDraft).some((value) => value.trim())) return true
  return turns.some(
    (turn) =>
      turn.kind !== 'QUESTION' &&
      positiveClinicalClauses(turn.text).some((clause) => !GREETING_ONLY_RE.test(clause)),
  )
}

export function extractVoiceEntitiesFromText(text: string): string[] {
  const tags: string[] = []
  if (/体温|发烧|发热|\d{2}(?:\.\d)?\s*[度℃]/.test(text)) tags.push('体温/发热')
  if (/心率|脉搏|\d{2,3}\s*次/.test(text)) tags.push('心率')
  if (/血氧|指脉氧|spo2/i.test(text)) tags.push('血氧')
  if (/血压|\d{2,3}\s*[/／]\s*\d{2,3}/.test(text)) tags.push('血压')
  if (/咳|痰|咽|肺|胸/.test(text)) tags.push('心肺呼吸')
  if (DENTAL_SIGNAL_RE.test(text)) tags.push('口腔牙体')
  if (/青霉素|头孢|磺胺|过敏/.test(text)) tags.push('过敏信息')
  return tags
}

export function applyUtteranceToState(params: {
  current: VoiceReceptionState
  text: string
  speaker: VoiceSpeaker
  encounter: Encounter
  departmentName?: string
  allergies: AllergyIntolerance[]
  timestampLabel: string
  bodyProfile?: BodyProfile
  defaultDentition?: DentalDentition
}): VoiceReceptionState {
  const {
    current,
    text,
    speaker,
    encounter,
    departmentName,
    allergies,
    timestampLabel,
    bodyProfile = 'male',
    defaultDentition = 'permanent',
  } = params
  const trimmed = text.trim()
  if (!trimmed) return current

  const tags = extractVoiceEntitiesFromText(trimmed)
  const newTurn: VoiceDialogueTurn = {
    id: `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    speaker,
    timestamp: timestampLabel,
    text: trimmed,
    tags: tags.length ? tags : undefined,
  }

  const nextTurns = [...current.turns, newTurn]

  let { temperature, pulseRate, oxygenSaturation, systolic, diastolic } = current.vitals
  const positiveClauses = positiveClinicalClauses(trimmed)
  const currentVitalClauses = positiveClauses.filter((clause) => !HISTORICAL_VITAL_RE.test(clause))

  for (const clause of currentVitalClauses) {
    const tempMatch = clause.match(/(?:体温)?\s*(\d{2}(?:\.\d)?)\s*[度℃]/)
    if (tempMatch) {
      const val = Number(tempMatch[1])
      if (val >= 35 && val <= 42.5) temperature = val
    }

    const bpMatch = clause.match(/(\d{2,3})\s*[/／]\s*(\d{2,3})/)
    if (bpMatch) {
      const s = Number(bpMatch[1])
      const d = Number(bpMatch[2])
      if (s >= 70 && s <= 240 && d >= 40 && d <= 150 && s > d) {
        systolic = s
        diastolic = d
      }
    }

    const hrMatch = clause.match(/(?:心率|脉搏)\s*(\d{2,3})/)
    if (hrMatch) {
      const hr = Number(hrMatch[1])
      if (hr >= 35 && hr <= 220) pulseRate = hr
    }

    const spo2Match = clause.match(/(?:血氧|指脉氧|spo2)\s*(\d{2,3})%?/i)
    if (spo2Match) {
      const sp = Number(spo2Match[1])
      if (sp >= 50 && sp <= 100) oxygenSaturation = sp
    }
  }

  const vitals = evaluateVitalsPresentation({ temperature, pulseRate, oxygenSaturation, systolic, diastolic })

  const nextDraft: VoiceStructuredRecordDraft = { ...current.structuredDraft }
  if (speaker === 'PATIENT') {
    nextDraft.chiefComplaint = nextDraft.chiefComplaint || trimmed.slice(0, 32)
    nextDraft.presentIllness = nextDraft.presentIllness ? `${nextDraft.presentIllness}\n${trimmed}` : trimmed
    const positiveAllergyClauses = positiveClauses.filter((clause) => /过敏/.test(clause))
    if (positiveAllergyClauses.length > 0) {
      const allergyNote = positiveAllergyClauses.join('；')
      nextDraft.allergyHistory = nextDraft.allergyHistory ? `${nextDraft.allergyHistory}；${allergyNote}` : allergyNote
    }
  } else if (speaker === 'DOCTOR') {
    nextDraft.physicalExam = nextDraft.physicalExam ? `${nextDraft.physicalExam}\n${trimmed}` : trimmed
  }

  const fullCorpus = [
    nextDraft.chiefComplaint,
    nextDraft.presentIllness,
    nextDraft.physicalExam,
    ...nextTurns.filter((t) => t.kind !== 'QUESTION').map((t) => t.text),
  ].join('。')

  const recommendedDentition = recommendedDentitionForContext({ defaultDentition, corpus: fullCorpus })
  const bodyOverlay = buildBodyOverlayFromCorpus(fullCorpus, nextDraft.chiefComplaint || undefined, bodyProfile, trimmed)
  const dentalOverlay = buildDentalOverlayFromCorpus(fullCorpus, nextDraft.chiefComplaint || undefined, recommendedDentition)
  const positiveTurnCorpus = positiveClauses.join(' ')
  const dentalSignalInTurn = Boolean(positiveTurnCorpus) && (DENTAL_SIGNAL_RE.test(positiveTurnCorpus) || extractDentalToothIdsFromText(trimmed).length > 0)
  const bodyMatchesInTurn = matchBodyRules(trimmed)
  const bodySignalInTurn = bodyMatchesInTurn.length > 0

  let nextTwinMode = current.twinMode
  if (dentalSignalInTurn && !bodySignalInTurn) {
    nextTwinMode = 'dental'
  } else if (bodySignalInTurn && !dentalSignalInTurn) {
    nextTwinMode = 'body'
  } else if (nextTurns.length === 1) {
    nextTwinMode = dentalOverlay.lesionToothIds.length > 0 && bodyOverlay.lesionBodyIds.length === 0
      ? 'dental'
      : detectDefaultTwinMode(encounter, fullCorpus, departmentName)
  }

  const recommendedBodyLayer = bodyMatchesInTurn[0]?.layer
    ?? (!current.recommendedBodyLayer ? bodyOverlay.recommendedBodyLayer : current.recommendedBodyLayer)
  const calmBodyIds = detectCalmBodyIds(fullCorpus).filter(
    (id) => !bodyOverlay.lesionBodyIds.includes(id) && !bodyOverlay.localBodyIds.includes(id),
  )

  return preserveVoiceFields(current, {
    ...current,
    twinMode: nextTwinMode,
    recommendedBodyLayer,
    recommendedDentition,
    selectedPartId: bodyOverlay.selectedPartId || current.selectedPartId,
    selectedToothId: dentalOverlay.selectedToothId || current.selectedToothId,
    lesionBodyIds: bodyOverlay.lesionBodyIds,
    localBodyIds: bodyOverlay.localBodyIds,
    calmBodyIds,
    bodyGlows: bodyOverlay.bodyGlows,
    bodyCallouts: bodyOverlay.bodyCallouts,
    bodyFindings3D: buildBodyFindings3D({
      lesionBodyIds: bodyOverlay.lesionBodyIds,
      localBodyIds: bodyOverlay.localBodyIds,
      calmBodyIds,
      bodyCallouts: bodyOverlay.bodyCallouts,
      corpus: fullCorpus,
      lateralitySources: [nextTurns.filter((t) => t.kind !== 'QUESTION').map((t) => t.text).join('。')],
      confirmedLaterality: current.confirmedLaterality,
    }),
    lesionToothIds: dentalOverlay.lesionToothIds,
    localToothIds: dentalOverlay.localToothIds,
    dentalGlows: dentalOverlay.dentalGlows,
    dentalCallouts: dentalOverlay.dentalCallouts,
    vitals,
    turns: nextTurns,
    structuredDraft: nextDraft,
    guardrails: buildRealGuardrails({
      allergies,
      vitals,
      turns: nextTurns,
      confirmedLaterality: current.confirmedLaterality,
    }),
  })
}

/** Explicitly edited or existing chart fields remain owned by the doctor. */
export function preserveVoiceFields(current: VoiceReceptionState, next: VoiceReceptionState): VoiceReceptionState {
  for (const field of current.protectedFields) {
    if (field in current.structuredDraft) {
      const key = field as keyof VoiceStructuredRecordDraft
      next.structuredDraft[key] = current.structuredDraft[key]
    } else if (field in current.vitals) {
      const key = field as 'temperature' | 'pulseRate' | 'oxygenSaturation' | 'systolic' | 'diastolic'
      next.vitals[key] = current.vitals[key]
    }
  }
  next.vitals = evaluateVitalsPresentation(next.vitals)
  next.protectedFields = current.protectedFields
  if (current.confirmedLaterality && !next.confirmedLaterality) {
    next.confirmedLaterality = current.confirmedLaterality
  }
  return next
}

/** 医生一键核对患侧后，立即同步 3D 病灶/放射路径并解除侧别冲突提醒。 */
export function applyConfirmedLateralityToState(params: {
  current: VoiceReceptionState
  laterality: ConfirmedLaterality | undefined
  allergies: AllergyIntolerance[]
  aiAlerts?: ClinicalAiSuggestion['safetyAlerts']
}): VoiceReceptionState {
  const { current, laterality, allergies, aiAlerts } = params
  const turnsText = current.turns.filter((t) => t.kind !== 'QUESTION').map((t) => t.text).join('。')
  const draftCorpus = [
    current.structuredDraft.chiefComplaint,
    current.differentials.map((d) => d.display).join('。'),
    current.structuredDraft.presentIllness,
    current.structuredDraft.physicalExam,
  ].filter(Boolean).join('。')
  const sciaticCorpus = [draftCorpus, turnsText].filter(Boolean).join('。')
  return {
    ...current,
    confirmedLaterality: laterality,
    bodyFindings3D: buildBodyFindings3D({
      lesionBodyIds: current.lesionBodyIds,
      localBodyIds: current.localBodyIds,
      calmBodyIds: current.calmBodyIds,
      bodyCallouts: current.bodyCallouts,
      corpus: sciaticCorpus,
      lateralitySources: [
        [current.structuredDraft.chiefComplaint, current.structuredDraft.presentIllness].filter(Boolean).join('。'),
        turnsText,
      ],
      confirmedLaterality: laterality,
    }),
    guardrails: buildRealGuardrails({
      allergies,
      vitals: current.vitals,
      turns: current.turns,
      aiAlerts,
      confirmedLaterality: laterality,
    }),
  }
}

/** Rebuild derived drafts from corrected source, discarding suggestions based on old text. */
export function rebuildVoiceTurns(params: {
  initial: VoiceReceptionState; current: VoiceReceptionState; turns: VoiceDialogueTurn[]
  encounter: Encounter; departmentName?: string; allergies: AllergyIntolerance[]
  bodyProfile?: BodyProfile; defaultDentition?: DentalDentition
}): VoiceReceptionState {
  let next = structuredClone(params.initial)
  for (const turn of params.turns) {
    if (turn.kind === 'QUESTION') {
      next.turns.push(turn)
      continue
    }
    next = applyUtteranceToState({ ...params, current: next, text: turn.text, speaker: turn.speaker, timestampLabel: turn.timestamp })
    next.turns[next.turns.length - 1] = { ...turn, tags: extractVoiceEntitiesFromText(turn.text) }
  }
  next.followUps = params.current.followUps
  next = preserveVoiceFields(params.current, next)
  return next
}

export function applyAiSuggestionToState(params: {
  current: VoiceReceptionState
  suggestion: ClinicalAiSuggestion
  allergies: AllergyIntolerance[]
  bodyProfile?: BodyProfile
  defaultDentition?: DentalDentition
}): VoiceReceptionState {
  const { current, suggestion, allergies, bodyProfile = 'male', defaultDentition = 'permanent' } = params
  const draft = suggestion.recordDraft ?? {}

  const nextDraft: VoiceStructuredRecordDraft = {
    chiefComplaint: draft.chiefComplaint || current.structuredDraft.chiefComplaint,
    presentIllness: draft.presentIllness || current.structuredDraft.presentIllness,
    medicalHistory: draft.medicalHistory || current.structuredDraft.medicalHistory,
    physicalExam: draft.physicalExam || current.structuredDraft.physicalExam,
    allergyHistory: draft.allergyHistory || current.structuredDraft.allergyHistory,
    medicationHistory: draft.medicationHistory || current.structuredDraft.medicationHistory,
    auxiliaryExaminations: draft.auxiliaryExaminations || current.structuredDraft.auxiliaryExaminations,
    healthEducation: draft.healthEducation || current.structuredDraft.healthEducation,
    followUp: draft.followUp || current.structuredDraft.followUp,
  }

  const vitals = evaluateVitalsPresentation({
    temperature: draft.temperature ?? current.vitals.temperature,
    pulseRate: draft.pulseRate ?? current.vitals.pulseRate,
    oxygenSaturation: draft.oxygenSaturation ?? current.vitals.oxygenSaturation,
    systolic: draft.systolic ?? current.vitals.systolic,
    diastolic: draft.diastolic ?? current.vitals.diastolic,
  })

  // 合并真实诊断候选与鉴别诊断
  const seenCodes = new Set<string>()
  const nextDifferentials: VoiceDifferentialDiagnosis[] = []
  const candidates = [...(suggestion.diagnosisCandidates ?? []), ...(suggestion.differentialDiagnoses ?? [])]
  for (const [idx, item] of candidates.entries()) {
    if (!item.code || seenCodes.has(item.code)) continue
    seenCodes.add(item.code)
    nextDifferentials.push({
      id: `ai-dx-${item.code}-${idx}`,
      code: item.code,
      display: item.display,
      probability: typeof item.confidence === 'number' && Number.isFinite(item.confidence)
        ? Math.round(Math.max(0, Math.min(1, item.confidence)) * 100) : undefined,
      evidence: item.rationale ? [item.rationale] : [],
      adopted: current.differentials.find((existing) => existing.code === item.code)?.adopted ?? idx === 0,
      selectionChanged: current.differentials.find((existing) => existing.code === item.code)?.selectionChanged,
      sourceDiagnosis: current.differentials.find((existing) => existing.code === item.code)?.sourceDiagnosis,
    })
  }
  // Existing diagnoses and explicit selections survive subsequent live analyses.
  for (const existing of current.differentials) {
    if (!seenCodes.has(existing.code) && (existing.id.startsWith('existing-dx-') || (existing.selectionChanged && existing.adopted))) {
      nextDifferentials.push(existing)
    }
  }
  const pinnedPrimary = current.differentials[0]
  if (pinnedPrimary?.selectionChanged && pinnedPrimary.adopted) {
    const pinnedIdx = nextDifferentials.findIndex((item) => item.code === pinnedPrimary.code)
    if (pinnedIdx > 0) {
      const [pinned] = nextDifferentials.splice(pinnedIdx, 1)
      nextDifferentials.unshift(pinned)
    }
  }

  // 从 treatmentRecommendations 与 treatmentMatches 中提取真实目录推荐
  const seenKeys = new Set<string>()
  const realOrders: VoiceRecommendedOrder[] = []
  const intentExamByKey = new Map<string, ClinicalAiExaminationIntent>()
  for (const match of suggestion.treatmentMatches ?? []) {
    const chosen = match.decisionReview?.suggestedItem ?? match.candidates?.[0]
    if (chosen && match.intent?.examination) {
      intentExamByKey.set(`${chosen.type}:${chosen.catalogItemId}`, match.intent.examination)
    }
  }
  const formatIntentSites = (exam?: ClinicalAiExaminationIntent | null): string | undefined => {
    const sites = (exam?.bodySites ?? []).map((s) => s.trim()).filter(Boolean)
    if (sites.length === 0) return undefined
    const latPrefix = exam?.laterality === 'LEFT' ? '左侧' : exam?.laterality === 'RIGHT' ? '右侧' : exam?.laterality === 'BILATERAL' ? '双侧' : ''
    const rendered = sites.map((s) => (latPrefix && !/^(?:左|右|双)/.test(s) ? `${latPrefix}${s}` : s))
    return `建议部位：${rendered.join('、')}`
  }
  const pushRec = (rec: ClinicalAiTreatmentRecommendation, examIntent?: ClinicalAiExaminationIntent | null) => {
    const key = `${rec.type}:${rec.catalogItemId}`
    if (seenKeys.has(key)) return
    seenKeys.add(key)
    const siteSummary = rec.type === 'EXAMINATION'
      ? (examinationSiteSummary(rec.examinationSites) ?? formatIntentSites(examIntent ?? intentExamByKey.get(key)))
      : undefined
    realOrders.push({
      id: key,
      kind: rec.type,
      categoryLabel: rec.type === 'MEDICATION' ? '用药' : rec.type === 'LABORATORY' ? '检验' : '检查',
      title: rec.name,
      ...(siteSummary ? { siteSummary } : {}),
      rationale: rec.rationale || rec.purpose || 'AI 结合本次主诉与辅助检查特征推荐（可取消勾选）',
      checked: current.orders.find((existing) => existing.id === key)?.checked ?? true,
      resolvedRecommendation: rec,
    })
  }

  for (const rec of suggestion.treatmentRecommendations ?? []) {
    pushRec(rec)
  }
  for (const match of suggestion.treatmentMatches ?? []) {
    const chosen = match.decisionReview?.suggestedItem ?? match.candidates?.[0]
    if (chosen) pushRec(chosen, match.intent?.examination)
  }

  const followUps: VoiceFollowUpQuestion[] = (suggestion.missingInformation ?? [])
    .map((q) => q.trim())
    .filter(isClinicalInquiryHint)
    .slice(0, 3)
    .map((q, idx) => ({
      id: `ai-fu-${idx}`,
      question: q,
      asked: false,
    }))

  const hasCriticalAlert = (suggestion.safetyAlerts ?? []).some((a) => a.level === 'CRITICAL')
  const hasWarningAlert = (suggestion.safetyAlerts ?? []).some((a) => a.level === 'WARNING')
  const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' = hasCriticalAlert ? 'HIGH' : hasWarningAlert ? 'MEDIUM' : 'LOW'

  const structuredFindings = suggestion.anatomyFindings ?? []
  const structuredCorpus = [
    nextDraft.chiefComplaint,
    nextDifferentials.map((d) => d.display).join('。'),
    nextDraft.presentIllness,
    nextDraft.physicalExam,
  ].filter(Boolean).join('。')
  const corpus = structuredCorpus || current.turns.filter((t) => t.kind !== 'QUESTION').map((t) => t.text).join('。')
  const recommendedDentition = recommendedDentitionForContext({
    defaultDentition,
    corpus,
    findings: structuredFindings,
  })
  let nextTwinMode = current.twinMode
  let recommendedBodyLayer: BodyLayer | null = current.recommendedBodyLayer ?? null
  let selectedPartId: string
  let selectedToothId: string
  let lesionBodyIds: string[]
  let localBodyIds: string[]
  let calmBodyIds: string[]
  let bodyGlows: DiagramLesionGlow[]
  let bodyCallouts: DiagramClinicalCallout[]
  let lesionToothIds: string[]
  let localToothIds: string[]
  let dentalGlows: DiagramLesionGlow[]
  let dentalCallouts: DiagramClinicalCallout[]

  if (structuredFindings.length > 0) {
    const llmOverlay = buildOverlaysFromAnatomyFindings(
      structuredFindings,
      current.selectedPartId,
      current.selectedToothId,
      bodyProfile,
      recommendedDentition,
    )
    if (llmOverlay.twinMode) nextTwinMode = llmOverlay.twinMode
    recommendedBodyLayer = recommendedBodyLayerForFindings(structuredFindings) ?? recommendedBodyLayer
    selectedPartId = llmOverlay.selectedPartId
    selectedToothId = llmOverlay.selectedToothId
    lesionBodyIds = llmOverlay.lesionBodyIds
    localBodyIds = llmOverlay.localBodyIds
    calmBodyIds = llmOverlay.calmBodyIds
    bodyGlows = llmOverlay.bodyGlows
    bodyCallouts = llmOverlay.bodyCallouts
    lesionToothIds = llmOverlay.lesionToothIds
    localToothIds = llmOverlay.localToothIds
    dentalGlows = llmOverlay.dentalGlows
    dentalCallouts = llmOverlay.dentalCallouts
  } else {
    // Fallback when provider/mock does not return structured anatomyFindings.
    const primaryDx = nextDifferentials[0]
    const primaryDxTitle = primaryDx?.display || nextDraft.chiefComplaint || undefined
    const turnsText = current.turns.filter((t) => t.kind !== 'QUESTION').map((t) => t.text).join('。')
  const bodyOverlay = buildBodyOverlayFromCorpus(
    `${corpus}。${turnsText}`,
    primaryDxTitle,
    bodyProfile,
    undefined,
    diagnosisBodyRule(primaryDx),
  )
    const dentalOverlay = buildDentalOverlayFromCorpus(corpus, primaryDxTitle, recommendedDentition)
    const hasDentalSignal = dentalOverlay.lesionToothIds.length > 0 || DENTAL_SIGNAL_RE.test(positiveClinicalClauses(corpus).join(' '))
    const hasBodySignal = bodyOverlay.lesionBodyIds.length > 0
    if (hasDentalSignal && !hasBodySignal) nextTwinMode = 'dental'
    else if (hasBodySignal && !hasDentalSignal) nextTwinMode = 'body'
    recommendedBodyLayer = bodyOverlay.recommendedBodyLayer ?? recommendedBodyLayer
    selectedPartId = bodyOverlay.selectedPartId || current.selectedPartId
    selectedToothId = dentalOverlay.selectedToothId || current.selectedToothId
    lesionBodyIds = bodyOverlay.lesionBodyIds
    localBodyIds = bodyOverlay.localBodyIds
    calmBodyIds = detectCalmBodyIds(corpus).filter(
      (id) => !bodyOverlay.lesionBodyIds.includes(id) && !bodyOverlay.localBodyIds.includes(id),
    )
    bodyGlows = bodyOverlay.bodyGlows
    bodyCallouts = bodyOverlay.bodyCallouts
    lesionToothIds = dentalOverlay.lesionToothIds
    localToothIds = dentalOverlay.localToothIds
    dentalGlows = dentalOverlay.dentalGlows
    dentalCallouts = dentalOverlay.dentalCallouts
  }

  const turnsLateralityCorpus = current.turns.filter((t) => t.kind !== 'QUESTION').map((t) => t.text).join('。')
  const sciaticCorpus = `${corpus}。${turnsLateralityCorpus}`

  return preserveVoiceFields(current, {
    ...current,
    twinMode: nextTwinMode,
    recommendedBodyLayer,
    recommendedDentition,
    selectedPartId,
    selectedToothId,
    lesionBodyIds,
    localBodyIds,
    calmBodyIds,
    bodyGlows,
    bodyCallouts,
    bodyFindings3D: buildBodyFindings3D({
      lesionBodyIds,
      localBodyIds,
      calmBodyIds,
      bodyCallouts,
      corpus: sciaticCorpus,
      lateralitySources: [
        [nextDraft.chiefComplaint, nextDraft.presentIllness].filter(Boolean).join('。'),
        turnsLateralityCorpus,
      ],
      confirmedLaterality: current.confirmedLaterality,
    }),
    lesionToothIds,
    localToothIds,
    dentalGlows,
    dentalCallouts,
    vitals,
    differentials: nextDifferentials.length ? nextDifferentials : current.differentials,
    followUps,
    orders: realOrders,
    structuredDraft: nextDraft,
    riskLevel,
    riskSummary: suggestion.summary || current.riskSummary,
    guardrails: buildRealGuardrails({
      allergies,
      vitals,
      turns: current.turns,
      aiAlerts: suggestion.safetyAlerts,
      confirmedLaterality: current.confirmedLaterality,
    }),
    aiStatusMessage: `已同步实时临床推理（${suggestion.model ?? suggestion.provider}）`,
  })
}
