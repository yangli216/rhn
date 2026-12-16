import { lazy, Suspense, useEffect, useState } from 'react'
import {
  ANATOMY_DATA,
  BodyDiagramSelector,
  DentalArchSelector,
  getToothFullName,
  isWebGLAvailable,
  type AnatomyLaterality,
  type BodyLayer,
  type BodyProfile,
  type DentalDentition,
} from '../../../shared/clinical/medical-diagrams'
import { Panel, PanelHead, SegmentedControl } from '../../../shared/ui'
import { VitalKpiTile } from './VitalKpiTile'
import type { TwinFocusMode, VoiceReceptionState } from './voiceReceptionTypes'

const loadBodyDigitalTwin3D = () => import('../../../shared/clinical/medical-diagrams/BodyDigitalTwin3D')
const BodyDigitalTwin3D = lazy(loadBodyDigitalTwin3D)

const LATERALITY_TEXT: Record<AnatomyLaterality, string> = {
  left: '左侧',
  right: '右侧',
  bilateral: '双侧',
  midline: '',
  unknown: '侧别待核',
}

export function DigitalTwinStage({
  state,
  bodyProfile,
  bodyLayer,
  dentition: controlledDentition,
  defaultDentition = 'permanent',
  onChangeTwinMode,
  onDentitionChange,
  onSelectPart,
  onSelectTooth,
  onViewChange,
}: {
  state: VoiceReceptionState
  bodyProfile: BodyProfile
  bodyLayer: BodyLayer
  dentition?: DentalDentition
  defaultDentition?: DentalDentition
  onChangeTwinMode: (mode: TwinFocusMode) => void
  onDentitionChange?: (next: DentalDentition) => void
  onSelectPart: (partId: string) => void
  onSelectTooth: (toothId: string) => void
  onViewChange: (view: { profile: BodyProfile; layer: BodyLayer }) => void
}) {
  const [innerDentition, setInnerDentition] = useState<DentalDentition>(controlledDentition ?? defaultDentition)
  const [webglSupported] = useState<boolean>(() => isWebGLAvailable())
  const [bodyRenderMode, setBodyRenderMode] = useState<'3d' | '2d'>(() => (webglSupported ? '3d' : '2d'))
  useEffect(() => {
    if (webglSupported) {
      void loadBodyDigitalTwin3D()
    }
  }, [webglSupported])
  useEffect(() => {
    setInnerDentition(defaultDentition)
  }, [defaultDentition])
  const dentition = controlledDentition ?? innerDentition
  const handleDentitionChange = (next: DentalDentition) => {
    setInnerDentition(next)
    onDentitionChange?.(next)
  }

  const activeOrganName = state.selectedPartId ? ANATOMY_DATA[state.selectedPartId]?.name : ''
  const selectedFindings = state.bodyFindings3D?.filter((item) => item.targetId === state.selectedPartId) ?? []
  const activeFinding = selectedFindings.length === 1 ? selectedFindings[0] : undefined
  const activeLaterality = activeFinding ? LATERALITY_TEXT[activeFinding.laterality] : ''
  const activeOrganDisplay = activeOrganName
    ? (activeLaterality ? `${activeOrganName}（${activeLaterality}）` : activeOrganName)
    : ''
  const activeToothName = state.selectedToothId ? getToothFullName(state.selectedToothId) : ''
  const { vitals } = state

  const hasTemp = typeof vitals.temperature === 'number' && vitals.temperature > 0
  const hasHr = typeof vitals.pulseRate === 'number' && vitals.pulseRate > 0
  const hasSpo2 = typeof vitals.oxygenSaturation === 'number' && vitals.oxygenSaturation > 0
  const hasBp = typeof vitals.systolic === 'number' && typeof vitals.diastolic === 'number'
    && vitals.systolic > 0 && vitals.diastolic > 0

  const render2DBody = (
    <BodyDiagramSelector
      className="voice-diagram-embed"
      profile={bodyProfile}
      layer={bodyLayer}
      value={state.selectedPartId}
      lesionIds={state.lesionBodyIds}
      localIds={state.localBodyIds}
      calmIds={state.calmBodyIds}
      lesionGlows={state.bodyGlows}
      callouts={state.bodyCallouts}
      allowProfileSwitch={false}
      hideStrip
      useAlphaAsset
      onViewChange={({ layer }) => onViewChange({ profile: bodyProfile, layer })}
      onSelect={(payload) => onSelectPart(payload.partId)}
    />
  )

  const render3DLoadingPlaceholder = (
    <div className="rhn-diagram rhn-diagram-3d voice-diagram-embed" data-testid="body-3d-loading-placeholder">
      <div className="rhn-diagram-3d__stage">
        <div className="rhn-diagram-3d__status">正在初始化 3D 解剖模型…</div>
      </div>
    </div>
  )

  return (
    <Panel className="voice-twin-panel">
      <PanelHead
        level="section"
        title="空间临床数字孪生 · 实时健康画像"
        meta={state.twinMode === 'body'
          ? (activeOrganDisplay ? `当前选中：${activeOrganDisplay}` : '待定位')
          : (state.selectedToothId ? `当前牙位：#${state.selectedToothId} ${activeToothName}` : '待定位')}
        actions={
          <div className="voice-twin-actions">
            {state.twinMode === 'body' && webglSupported && (
              <SegmentedControl
                label="人体渲染模式切换"
                value={bodyRenderMode}
                onChange={(next) => setBodyRenderMode(next as '3d' | '2d')}
                items={[
                  { value: '3d', label: '3D' },
                  { value: '2d', label: '2D' },
                ]}
              />
            )}
            <SegmentedControl
              label="数字孪生视图切换"
              value={state.twinMode}
              onChange={(next) => onChangeTwinMode(next as TwinFocusMode)}
              items={[
                { value: 'body', label: '人体解剖' },
                { value: 'dental', label: '口腔牙床' },
              ]}
            />
          </div>
        }
      />

      <div className="voice-twin-body">
        <div className="voice-twin-kpi-grid">
          <VitalKpiTile
            kind="temp"
            title="体温"
            value={hasTemp ? vitals.temperature!.toFixed(1) : '—'}
            unit={hasTemp ? '℃' : ''}
            tone={vitals.temperatureTone}
            badgeText={vitals.temperatureBadge}
            note={vitals.temperatureNote}
            measured={hasTemp}
          />
          <VitalKpiTile
            kind="hr"
            title="心率"
            value={hasHr ? String(vitals.pulseRate) : '—'}
            unit={hasHr ? 'bpm' : ''}
            tone={vitals.pulseTone}
            badgeText={vitals.pulseBadge}
            note={vitals.pulseNote}
            measured={hasHr}
          />
          <VitalKpiTile
            kind="spo2"
            title="血氧 SpO2"
            value={hasSpo2 ? String(vitals.oxygenSaturation) : '—'}
            unit={hasSpo2 ? '%' : ''}
            tone={vitals.spo2Tone}
            badgeText={vitals.spo2Badge}
            note={vitals.spo2Note}
            measured={hasSpo2}
          />
          <VitalKpiTile
            kind="bp"
            title="无创血压"
            value={hasBp ? `${vitals.systolic}/${vitals.diastolic}` : '—'}
            unit={hasBp ? 'mmHg' : ''}
            tone={vitals.bpTone}
            badgeText={vitals.bpBadge}
            note={vitals.bpNote}
            measured={hasBp}
          />
        </div>

        <div className={`voice-twin-canvas is-${state.twinMode}`} data-testid="voice-twin-canvas">
          {state.twinMode === 'body' ? (
            bodyRenderMode === '3d' ? (
              <Suspense fallback={render3DLoadingPlaceholder}>
                <BodyDigitalTwin3D
                  className="voice-diagram-embed"
                  profile={bodyProfile}
                  value={state.selectedPartId}
                  lesionIds={state.lesionBodyIds}
                  localIds={state.localBodyIds}
                  calmIds={state.calmBodyIds}
                  findings3D={state.bodyFindings3D}
                  allowProfileSwitch={false}
                  hideStrip
                  onSelect={(payload) => onSelectPart(payload.partId)}
                  onClearSelection={() => onSelectPart('')}
                  onFallback2D={() => setBodyRenderMode('2d')}
                />
              </Suspense>
            ) : (
              render2DBody
            )
          ) : (
            <DentalArchSelector
              className="voice-diagram-embed"
              dentition={dentition}
              onDentitionChange={handleDentitionChange}
              value={state.selectedToothId}
              lesionIds={state.lesionToothIds}
              localIds={state.localToothIds}
              lesionGlows={state.dentalGlows}
              callouts={state.dentalCallouts}
              hideStrip
              useAlphaAsset
              onSelect={(payload) => onSelectTooth(payload.toothId)}
            />
          )}
        </div>

        <div className="voice-twin-legend" aria-label="图例说明">
          {state.twinMode === 'body' && bodyRenderMode === '3d' ? (
            <>
              <span className="voice-legend-item">症状</span>
              <span className="voice-legend-item is-local">疑似 / 待核</span>
              <span className="voice-legend-item is-observed">查体 / 报告 / 诊断记录</span>
              <span>解剖示意，非影像配准</span>
            </>
          ) : (
            <>
              <span className="voice-legend-item is-lesion">主要部位</span>
              <span className="voice-legend-item is-local">关联区域</span>
              <span className="voice-legend-item is-calm">阴性记录</span>
            </>
          )}
        </div>
      </div>
    </Panel>
  )
}
