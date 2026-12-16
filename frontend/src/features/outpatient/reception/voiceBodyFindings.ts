import type { ClinicalAiAnatomyFinding } from '../../../shared/api/clinicalAiApi'
import { ANATOMY_DATA, type AnatomyLaterality, type BodyLayer, type Diagram3DFinding } from '../../../shared/clinical/medical-diagrams'
import type { VoiceReceptionState, VoiceStructuredRecordDraft } from './voiceReceptionTypes'

export interface BodyPartKeywordRule {
  partId: string
  layer: BodyLayer
  title: string
  patterns: RegExp[]
}

export const BODY_PART_RULES: BodyPartKeywordRule[] = [
  // 内脏器官（organs）
  { partId: 'lungs', layer: 'organs', title: '呼吸 / 肺部', patterns: [/肺/, /咯血/, /呼吸急促/, /呼吸困难/, /湿啰音/, /哮鸣音/, /支气管炎|哮喘|慢阻肺/, /气短/, /气促/] },
  { partId: 'throat', layer: 'organs', title: '咽喉 / 气道', patterns: [/咽痛/, /咽痒/, /咽干/, /咽红/, /喉/, /扁桃体/, /声音嘶哑/, /咳嗽/, /咳痰/, /鼻塞/, /流涕/] },
  { partId: 'thyroid', layer: 'organs', title: '甲状腺', patterns: [/甲状腺/, /颈前肿大/, /甲亢/, /甲减/] },
  { partId: 'heart', layer: 'organs', title: '心脏', patterns: [/心悸/, /心慌/, /心律(?!齐)/, /心脏|心绞痛|冠心病/] },
  { partId: 'stomach', layer: 'organs', title: '胃 / 上腹', patterns: [/胃/, /反酸/, /烧心/, /恶心/, /呕吐/, /嗳气/] },
  { partId: 'liver', layer: 'organs', title: '肝脏', patterns: [/肝/, /黄疸/] },
  { partId: 'gallbladder', layer: 'organs', title: '胆囊', patterns: [/胆囊|胆结石/, /胆绞痛/, /口苦/] },
  { partId: 'pancreas', layer: 'organs', title: '胰腺', patterns: [/胰腺/, /脂肪泻/] },
  { partId: 'spleen', layer: 'organs', title: '脾脏', patterns: [/脾脏/, /脾大/] },
  { partId: 'brain', layer: 'organs', title: '头部 / 神经', patterns: [/昏迷/, /抽搐/, /偏瘫/, /脑/] },
  { partId: 'kidneys', layer: 'organs', title: '肾脏 / 泌尿', patterns: [/肾/, /肾绞痛/, /血尿/, /泡沫尿/, /蛋白尿/] },
  { partId: 'intestines', layer: 'organs', title: '肠道 / 消化', patterns: [/腹泻/, /便秘/, /便血/, /肠鸣/, /阑尾炎|肠炎/] },
  { partId: 'bladder', layer: 'organs', title: '膀胱 / 排尿', patterns: [/膀胱/, /尿频/, /尿急/, /尿痛/, /排尿/] },
  { partId: 'uterus', layer: 'organs', title: '子宫 / 卵巢', patterns: [/子宫/, /卵巢/, /痛经/, /月经/, /闭经/, /白带/] },
  // 体表正面（front）
  { partId: 'head', layer: 'front', title: '头部 / 前额', patterns: [/头痛|头疼|头晕|眩晕/, /偏头痛/, /头皮/, /前额/, /太阳穴/, /后脑/, /头部外伤/] },
  { partId: 'face', layer: 'front', title: '面部 / 五官', patterns: [/鼻塞/, /流涕/, /打喷嚏/, /耳痛/, /耳鸣/, /眼红/, /眼痛/, /结膜/, /口腔溃疡/, /面部皮疹/, /面部浮肿/, /口角歪斜/] },
  { partId: 'neck', layer: 'front', title: '颈部 / 颈椎', patterns: [/颈痛/, /颈椎/, /落枕/, /颈部僵硬/, /颈部淋巴结/] },
  { partId: 'chest', layer: 'front', title: '胸部体表', patterns: [/胸(?:部|口)?(?:疼|痛|闷)|胸骨后|心前区|胸壁/, /肋间/, /乳房/, /乳腺/, /胸部皮疹/] },
  { partId: 'abdomen', layer: 'front', title: '腹部体表', patterns: [/腹(?:部)?(?:疼|痛|压痛|隐痛)|脐周/, /腹胀/, /腹部压痛/, /反跳痛/, /腹部皮疹/] },
  { partId: 'pelvis', layer: 'front', title: '盆腔 / 下腹', patterns: [/下腹坠痛/, /腹股沟/, /会阴/] },
  { partId: 'upper_limbs', layer: 'front', title: '上肢 / 肩臂手', patterns: [/肩(?:部|膀|关节)?(?:疼|痛|酸|扭伤)|肩周炎|肩关节/, /手臂/, /上肢/, /肘关节/, /手腕/, /手指麻/, /手麻/, /手肿/] },
  { partId: 'lower_limbs', layer: 'front', title: '下肢 / 膝腿足', patterns: [/腿痛/, /下肢/, /膝(?:疼|痛|盖|关节|部)|半月板/, /小腿/, /脚踝|踝(?:关节|部|痛)/, /足底/, /脚肿/, /下肢水肿/, /(?:脚|踝|膝|腿|下肢)扭伤/, /静脉曲张/, /跛行/] },
  // 体表背面（back）
  { partId: 'upper_back', layer: 'back', title: '上背 / 肩胛', patterns: [/背痛/, /后背/, /上背/, /肩胛/, /背部皮疹/, /胸椎/] },
  { partId: 'lower_back', layer: 'back', title: '腰部 / 腰椎', patterns: [/腰痛/, /腰酸/, /腰椎/, /腰肌/, /闪腰/, /腰部扭伤/, /肾区叩击痛/, /弯腰受限/] },
  { partId: 'gluteal', layer: 'back', title: '臀部 / 骶尾', patterns: [/臀(?:部|痛|疼)/, /屁股/, /坐骨神经/, /骶尾/, /肛周/] },
]

const LEFT_LATERALITY_RE = /左(?:侧|边|半边|这?(?:条|只|个)?(?:腿|小腿|大腿|脚|足|下肢|上肢|手|臂|肩|肘|腕|膝|踝|臀|屁股|腰|胸|肺|眼|耳|脸|肾|叶|甲状腺|[上中下]?[腹肺]|头|颞|太阳穴|肝|输尿管))/g
const RIGHT_LATERALITY_RE = /右(?:侧|边|半边|这?(?:条|只|个)?(?:腿|小腿|大腿|脚|足|下肢|上肢|手|臂|肩|肘|腕|膝|踝|臀|屁股|腰|胸|肺|眼|耳|脸|肾|叶|甲状腺|[上中下]?[腹肺]|头|颞|太阳穴|肝|输尿管))/g
const BILATERAL_LATERALITY_RE = /双(?:侧|[上中下]?肺|叶|下肢|上肢|腿|脚|膝|踝|手|肩|臀|肾|眼|耳)|两(?:侧|腿|脚|膝|手)/
export const SCIATIC_RADIATION_RE = /坐骨神经|(?:臀部|屁股).*(?:放射|拉着|扯着|连着|腿|脚|麻)|(?:放射|拉着|扯着).*(?:腿|脚|下肢)/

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
 * 按优先级依次尝试多个语料，返回第一个明确提及左/右/双侧的结果。
 * AI 结构化主诉/现病史已综合医患纠正，优先于未区分角色的 ASR 原文（后者常把“这边”误识为“左边”）。
 */
export function resolveLateralityFromSources(sources: Array<string | undefined>): {
  laterality: AnatomyLaterality
  conflict: boolean
} {
  for (const source of sources) {
    if (!source?.trim()) continue
    const info = extractLateralityInfo(source)
    if (info.laterality !== 'unknown') return info
  }
  return { laterality: 'unknown', conflict: false }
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
    // 分属明确部位的左右描述可以同时成立。含糊的纠正或遗漏部位仍需核对。
    const sides = bodyClauses(sanitized).filter((text) => /[左右]/.test(text))
    const distinct = sides.length > 1 && !/说错|改为|改成|不对|其实是/.test(sanitized)
      && sides.every((text) => BODY_PART_RULES.some((rule) => matchesPart(rule, text)))
    return { laterality: lastLeftIndex > lastRightIndex ? 'left' : 'right', conflict: !distinct }
  }
  if (lastLeftIndex >= 0) return { laterality: 'left', conflict: false }
  if (lastRightIndex >= 0) return { laterality: 'right', conflict: false }
  if (BILATERAL_LATERALITY_RE.test(sanitized)) return { laterality: 'bilateral', conflict: false }
  return { laterality: 'unknown', conflict: false }
}

const QUESTION_CLAUSE_RE = /[？?]$|(?:有没有|有无|是否|吗|呢)$/
const NEGATIVE_CLAUSE_RE = /(?:否认|未见|未诉|未出现|没有|不伴|不过敏|未过敏|无过敏|无药物过敏|无食物过敏|排除|并非|不是|呼吸音清|未闻及|家族史|父亲|母亲|无明显|(?:^|[、，,；;\s])无(?!创|法|力|奈|故|诱因))/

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

function bodyClauses(text: string) {
  // ASR 可能省略并列部位间的停顿。先拆开部位，再对每一处判断否定。
  const separated = text.replace(/(痛|疼|麻|胀|肿|结节|结石|炎|毫米|厘米|[cm]m)(?=(?:无|否认|不伴)?[左右双](?:侧|肩|膝|肺|肾|踝|脚|手|胸|[上下]腹)|无黄疸)/gi, '$1。')
  return positiveClinicalClauses(separated)
    .flatMap((clause) => clause.split(/(?:、|伴有?|同时|以及|和|及|与|并|\s+)(?=[左右双两])/))
    .filter((clause) => !!clause && !LATERALITY_QUESTION_CLAUSE_RE.test(clause)
      && !LATERALITY_NEGATED_CLAUSE_RE.test(clause) && !/有无|有没有|是否|未发现|未查见|已消失|无结节|无结石|无黄疸/.test(clause))
}

function matchesPart(rule: BodyPartKeywordRule, text: string) {
  return rule.patterns.some((pattern) => pattern.test(text))
}

export function matchBodyRules(text: string) {
  const positive = bodyClauses(text).join('。')
  return positive ? BODY_PART_RULES.filter((rule) => matchesPart(rule, positive)) : []
}

const PAIRED = new Set(['upper_limbs', 'lower_limbs', 'gluteal', 'lungs', 'kidneys', 'thyroid'])
const SUB_SITE: Record<string, RegExp> = {
  lungs: /[上中下]叶|[上中下]肺(?:野)?|肺尖|肺底/,
  thyroid: /峡部|[左右]叶(?:[上中下](?:极|部|段))?|[上中下]极/,
  liver: /肝[左右]叶|[左右]肝叶/,
  kidneys: /[上中下]盏|肾盂|肾盏|[上下]极|中部/,
  gallbladder: /底部|颈部|体部|胆囊[底颈体](?!部)/,
  stomach: /胃窦(?:部)?|胃底(?:部)?|胃体(?:部)?|胃角|贲门|幽门/,
  intestines: /阑尾|盲肠|升结肠|降结肠|横结肠|乙状结肠|直肠/,
  head: /太阳穴|前额|后脑|颞部/,
  chest: /胸壁|胸骨后|心前区/,
  abdomen: /[上中下]腹|脐周/,
  upper_limbs: /肩(?:关节|部|膀)?|肘(?:关节)?|腕关节|手腕|上臂|前臂|手指|手背|手掌/,
  lower_limbs: /膝(?:关节|盖|部)?|足底|足背|脚踝|踝(?:关节|部)?|小腿|大腿|髋关节|髋部|足部/,
}
function matchSite(target: string, text: string) {
  const pattern = SUB_SITE[target]
  return pattern ? text.match(pattern)?.[0] : undefined
}

const MEASUREMENT = /\d+(?:\.\d+)?(?:\s*[×x*]\s*\d+(?:\.\d+)?){0,2}\s*(?:毫米|厘米|[cm]m(?![a-z]))/i
const DIMENSIONS = new RegExp(`(?:直径|大小|长径|约为|约)?\\s*${MEASUREMENT.source}`, 'gi')

export function compactFindingTitle(value: string) {
  return value.replace(DIMENSIONS, '').replace(/[，,。；;、\s]+$/, '').trim()
}

/** 生成的文案不能绕开尺寸核验，2D 和 3D 都使用相同的安全字段。 */
export function safeBodyHints(values: ClinicalAiAnatomyFinding[]) {
  return values.flatMap((hint) => {
    if (hint.targetType !== 'BODY') return [hint]
    if (hint.polarity === 'POSITIVE' && hint.label && !bodyClauses(hint.label).length) return []
    const confirmed = hint.evidence === 'report' && hint.sizeText && hint.detail?.match(MEASUREMENT)?.[0] === hint.sizeText
    return [{
      ...hint,
      label: compactFindingTitle(hint.label) || ANATOMY_DATA[hint.targetId]?.shortLabel || '',
      subSite: hint.subSite ? compactFindingTitle(hint.subSite) : undefined,
      detail: confirmed || !hint.detail ? hint.detail : compactFindingTitle(hint.detail),
    }]
  })
}

const REPORT = /(?:CT|MRI|超声|彩超|B超|影像|报告|检查结果)(?:检查|报告)?(?:所见|显示|提示|发现|示|可见|为|[：:])/i
const UNCERTAIN = /考虑|可能|疑似|疑为|待查|待排|尚未明确|倾向/

function lesionKind(text: string): NonNullable<Diagram3DFinding['kind']> {
  if (/结石/.test(text)) return 'stone'
  if (/结节/.test(text)) return 'nodule'
  if (/弥漫|脂肪肝/.test(text)) return 'diffuse'
  if (/关节|肩周|半月板|扭伤|膝|踝/.test(text)) return 'joint'
  if (/炎症|感染|[肺肠胃囊腺管喉咽体盂尾胱]炎/.test(text)) return 'inflammation'
  if (/疼|痛/.test(text)) return 'pain'
  return 'region'
}

function evidenceFor(text: string, hint: ClinicalAiAnatomyFinding | undefined, draft: VoiceStructuredRecordDraft, diagnoses: string[], grounded: boolean): Diagram3DFinding['evidence'] {
  if (UNCERTAIN.test(text) || hint?.evidence === 'suspected') return 'suspected'
  if (text && diagnoses.includes(text)) return 'diagnosis'
  if (text && (draft.auxiliaryExaminations.includes(text) || (grounded && REPORT.test(text) && !hint))) return 'report'
  if (hint?.evidence === 'report' && hint.detail?.trim()) return 'report'
  if (text && (draft.physicalExam.includes(text) || (grounded && !hint && /查体|压痛|叩击|闻及|触及/.test(text)))) return 'exam'
  // 结构化标签中的候选判断不升级为已确诊。
  if (hint?.evidence === 'diagnosis' || hint?.evidence === 'report') return 'suspected'
  if (hint?.evidence) return hint.evidence
  return /结节|结石|炎|感染|脂肪肝|哮喘|冠心病/.test(text) ? 'suspected' : 'symptom'
}

interface BodySources extends Pick<VoiceReceptionState, 'lesionBodyIds' | 'localBodyIds' | 'calmBodyIds'> {
  corpus: string
  draft: VoiceStructuredRecordDraft
  structured?: ClinicalAiAnatomyFinding[]
  diagnoses?: string[]
  lateralitySources?: string[]
  spoken?: string
}

/** 3D 保留逐条发现，2D 的器官汇总与三个浮签上限不参与病灶去重。 */
export function buildBodyFindings3D(params: BodySources): Diagram3DFinding[] {
  const { corpus, draft, structured, diagnoses = [] } = params
  const findings: Diagram3DFinding[] = []
  const clauses = [...new Set(bodyClauses(corpus))]
  const original = new Set(bodyClauses([draft.chiefComplaint, draft.presentIllness, draft.physicalExam, draft.auxiliaryExaminations, params.spoken].join('。')))
  const hasRadiation = clauses.some((text) => SCIATIC_RADIATION_RE.test(text)) || structured?.some((hint) => hint.kind === 'radiation')
  // 放射路径可跨腰臀腿，不能借用同一句中其他病灶的侧别。
  const pathText = (source: string) => bodyClauses(source)
    .filter((text) => /臀|屁股|坐骨|拉着|扯着|放射/.test(text)).join('。')
  const sciaticSide = hasRadiation
    ? resolveLateralityFromSources([...(params.lateralitySources ?? []), corpus].map(pathText)).laterality : 'unknown'
  const seen = new Set<string>()
  const append = (targetId: string, tone: Diagram3DFinding['tone'], text: string, hint?: ClinicalAiAnatomyFinding) => {
    const part = ANATOMY_DATA[targetId]
    if (!part) return
    const calm = tone === 'calm'
    const subSite = hint?.subSite?.trim() || matchSite(targetId, text)
    const scopedText = [subSite, hint?.label, hint?.detail, text].filter(Boolean).join('。')
    const pathSource = hasRadiation && !calm && (targetId === 'gluteal' || targetId === 'lower_back'
      || (targetId === 'lower_limbs' && !/膝|踝|髋|扭伤|关节/.test(scopedText)))
    const describedSide = resolveLateralityFromSources([subSite, hint?.label, hint?.detail ?? undefined, text]).laterality
    let side = hint?.laterality ?? describedSide
    if (!hint?.laterality && calm && BILATERAL_LATERALITY_RE.test(scopedText)) side = 'bilateral'
    if (!hint?.laterality && pathSource && sciaticSide !== 'unknown') side = sciaticSide
    const laterality = targetId === 'lower_back' || (targetId === 'thyroid' && subSite === '峡部')
      || (!PAIRED.has(targetId) && (side === 'unknown' || (part.layer === 'organs' && targetId !== 'liver')))
      ? 'midline' : side
    const radiationPath = pathSource && tone === 'lesion' && side !== 'unknown' && side !== 'midline'
      ? targetId === 'lower_back' ? ['lower_back', 'gluteal', 'lower_limbs'] : ['gluteal', 'lower_limbs']
      : undefined
    const kind = calm ? 'region' : pathSource ? 'radiation' : hint?.kind ?? lesionKind(scopedText)
    const evidence = calm ? 'exam' : evidenceFor(text, hint, draft, diagnoses, original.has(text))
    // 只有匹配到同条原文或后端核验过的报告摘录才能展示尺寸。禁止从生成的标签补数值。
    const measurement = text.match(MEASUREMENT)?.[0]
    const reportMeasurement = hint?.evidence === 'report' && hint.sizeText && hint.detail?.match(MEASUREMENT)?.[0] === hint.sizeText
      && hint.sizeText.match(MEASUREMENT)?.[0] === hint.sizeText ? hint.sizeText : undefined
    const sizeText = !calm && (kind === 'nodule' || kind === 'stone')
      ? reportMeasurement ?? (original.has(text) ? measurement : undefined) : undefined
    const key = [targetId, laterality, subSite, kind, calm ? 'negative' : 'positive', sizeText].join('-')
    if (seen.has(key) && !hint) return
    let id = key
    let number = 1
    while (seen.has(id)) id = `${key}-${++number}`
    seen.add(id)
    const title = compactFindingTitle(hint?.label || text)
    const subtitle = hint?.detail || text
    findings.push({
      id: `3d-${id}`, targetId, tone, laterality, subSite, kind, evidence, sizeText,
      title: title && title.length <= 16 ? title : part.shortLabel,
      subtitle: (sizeText ? subtitle : compactFindingTitle(subtitle)) || (calm ? '查体未见所述异常' : undefined),
      ...(radiationPath && (side === 'left' || side === 'right' || side === 'bilateral')
        ? { radiationPath, radiationLaterality: side } : {}),
    })
  }

  const targets = [...new Set([...params.lesionBodyIds, ...params.localBodyIds, ...params.calmBodyIds])]
  for (const targetId of targets) {
    const rule = BODY_PART_RULES.find((item) => item.partId === targetId)
    if (!rule) continue
    const mentions = clauses.filter((clause) => matchesPart(rule, clause))
    const hints = structured?.filter((hint) => hint.targetType === 'BODY' && hint.targetId === targetId)
    if (hints?.length) {
      for (const hint of hints) {
        const negative = hint.polarity === 'NEGATIVE'
        const label = [hint.label, hint.detail].filter(Boolean).join('。')
        const side = hint.laterality ?? extractLateralityInfo(label).laterality
        const site = hint.subSite || matchSite(targetId, label)
        const matches = mentions.filter((mention) => {
          if (site && !mention.includes(site)) return false
          if (side !== 'unknown' && extractLateralityInfo(mention).laterality !== side) return false
          return !hint.sizeText || mention.match(MEASUREMENT)?.[0] === hint.sizeText
        })
        const reports = matches.filter((mention) => draft.auxiliaryExaminations.includes(mention))
        if (!negative && hints.length === 1 && reports.length > 1) {
          for (const report of reports) append(targetId, hint.severity === 'PRIMARY' ? 'lesion' : 'local', report)
          continue
        }
        const source = !negative && reports.length === 1 ? reports[0] : !negative && matches.length === 1 ? matches[0] : label
        append(targetId, negative ? 'calm' : hint.severity === 'PRIMARY' ? 'lesion' : 'local', source, hint)
      }
      continue
    }
    if (params.calmBodyIds.includes(targetId)) {
      const normal = targetId === 'lungs' ? /双?肺呼吸音清[^，,。；;\n]*|肺部?未闻及[^，,。；;\n]*/ : /心律齐|心音正常|未闻及(?:病理性)?杂音/
      append(targetId, 'calm', corpus.match(normal)?.[0] ?? '')
      continue
    }
    const tone = params.lesionBodyIds.includes(targetId) ? 'lesion' : 'local'
    const specific = mentions.filter((text) => extractLateralityInfo(text).laterality !== 'unknown' || SUB_SITE[targetId]?.test(text))
    for (const text of specific.length ? specific : mentions.length ? mentions : ['']) append(targetId, tone, text)
  }
  return findings.sort((a, b) => Number(a.tone === 'calm') - Number(b.tone === 'calm') || Number(b.tone === 'lesion') - Number(a.tone === 'lesion'))
}

/** 确认只影响一个部位或同一条放射路径，重选时还原所有原始标注。 */
export function confirmedFindings(findings: Diagram3DFinding[] | undefined, state: Pick<VoiceReceptionState, 'confirmedSite' | 'confirmedLaterality'>) {
  const { confirmedSite: site, confirmedLaterality: side } = state
  if (!side || !site || !findings) return { bodyFindings3D: findings, unconfirmedFindings3D: undefined }
  const matches = findings.filter((finding) => finding.tone !== 'calm' && (site.radiation
    ? finding.kind === 'radiation' : finding.targetId === site.targetId && finding.subSite === site.subSite))
  const bodyFindings3D = findings.map((finding) => {
    if (!matches.includes(finding) || (!site.radiation && matches.length > 1)) return finding
    return {
      ...finding,
      laterality: finding.laterality === 'midline' ? finding.laterality : side,
      ...(finding.radiationPath ? { radiationLaterality: side } : {}),
    }
  })
  return { bodyFindings3D, unconfirmedFindings3D: findings }
}

export function confirmationSite(state: VoiceReceptionState) {
  const findings = state.bodyFindings3D?.filter((item) => item.tone !== 'calm')
  const active = findings?.find((item) => item.targetId === state.selectedPartId) ?? findings?.[0]
  if (!active) return undefined
  const radiation = active.kind === 'radiation'
  const name = radiation ? '坐骨神经放射痛' : matchSite(active.targetId, active.subSite ?? '') || ANATOMY_DATA[active.targetId]?.shortLabel || ''
  return { targetId: active.targetId, subSite: active.subSite, name, radiation }
}
