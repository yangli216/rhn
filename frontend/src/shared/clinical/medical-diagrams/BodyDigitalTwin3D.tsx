import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ANATOMY_DATA, getPartDept, getPartSymptoms } from './bodyAnatomyData';
import { BODY_3D_ANATOMY_MAP, isWebGLAvailable } from './body3dAnatomyMap';
import { BodyDigitalTwinScene, type ProjectedCallout3D } from './body3dScene';
import { BodyDiagramSelector } from './BodyDiagramSelector';
import type {
  AnatomyLaterality,
  BodyLayer,
  BodyProfile,
  BodySelectPayload,
  Diagram3DFinding,
  DiagramFindingTone,
} from './types';
import './medical-diagrams.css';

export interface BodyDigitalTwin3DProps {
  assetBaseUrl?: string;
  profile?: BodyProfile;
  value?: string;
  lesionIds?: string[];
  localIds?: string[];
  calmIds?: string[];
  findings3D?: Diagram3DFinding[];
  allowProfileSwitch?: boolean;
  hideStrip?: boolean;
  /** 外部注入在工具栏右侧的切换控件（如 3D / 2D 切换） */
  toolbarExtra?: ReactNode;
  onSelect?: (payload: BodySelectPayload) => void;
  onFallback2D?: () => void;
  className?: string;
}

const PROFILE_LABELS: Record<BodyProfile, string> = {
  male: '男性',
  female: '女性',
  child: '儿童',
};

const LATERALITY_LABEL: Record<AnatomyLaterality, string> = {
  left: '左侧',
  right: '右侧',
  bilateral: '双侧',
  midline: '',
};

export function BodyDigitalTwin3D({
  assetBaseUrl = '/medical-diagrams',
  profile = 'male',
  value = '',
  lesionIds = [],
  localIds = [],
  calmIds = [],
  findings3D,
  allowProfileSwitch = false,
  hideStrip = true,
  toolbarExtra,
  onSelect,
  onFallback2D,
  className,
}: BodyDigitalTwin3DProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<BodyDigitalTwinScene | null>(null);
  const [innerProfile, setInnerProfile] = useState<BodyProfile>(profile);
  const activeProfile = allowProfileSwitch ? innerProfile : profile;

  const [webglReady] = useState<boolean>(() => isWebGLAvailable());
  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>(webglReady ? 'loading' : 'error');
  const [viewPreset, setViewPreset] = useState<'auto' | 'front' | 'back'>('auto');
  const [focusTrigger, setFocusTrigger] = useState(0);
  const [xrayOverride, setXrayOverride] = useState<boolean | null>(null);
  const [hoverPartId, setHoverPartId] = useState<string | null>(null);
  const [projected, setProjected] = useState<ProjectedCallout3D[]>([]);

  const effectiveFindings = useMemo<Diagram3DFinding[]>(() => {
    if (findings3D && findings3D.length > 0) return findings3D;
    const merged: Diagram3DFinding[] = [];
    const pushTone = (ids: string[], tone: DiagramFindingTone) => {
      for (const id of ids) {
        if (merged.some((item) => item.targetId === id)) continue;
        const meta = BODY_3D_ANATOMY_MAP[id];
        merged.push({
          id: `fallback-${id}`,
          targetId: id,
          tone,
          laterality: meta?.defaultLaterality ?? 'midline',
          title: ANATOMY_DATA[id]?.name ?? id,
          subtitle: tone === 'calm' ? '实时查体平稳 / 已排除' : '临床特征定位',
        });
      }
    };
    pushTone(lesionIds, 'lesion');
    pushTone(localIds, 'local');
    pushTone(calmIds, 'calm');
    return merged;
  }, [findings3D, lesionIds, localIds, calmIds]);

  const autoXray = useMemo(
    () =>
      effectiveFindings.some((f) => BODY_3D_ANATOMY_MAP[f.targetId]?.isInternal)
      || Boolean(value && BODY_3D_ANATOMY_MAP[value]?.isInternal),
    [effectiveFindings, value],
  );
  const effectiveXray = xrayOverride ?? autoXray;

  const emitSelect = useCallback(
    (partId: string) => {
      const item = ANATOMY_DATA[partId];
      if (!item || !onSelect) return;
      onSelect({
        partId,
        part: item,
        profile: activeProfile,
        layer: item.layer as BodyLayer,
        symptoms: getPartSymptoms(item, activeProfile),
        dept: getPartDept(item, activeProfile),
      });
    },
    [onSelect, activeProfile],
  );

  const emitSelectRef = useRef(emitSelect);
  emitSelectRef.current = emitSelect;

  useEffect(() => {
    if (!webglReady || !stageRef.current) return;
    const instance = new BodyDigitalTwinScene({
      container: stageRef.current,
      assetBaseUrl,
      profile: activeProfile,
      onSelectPart: (partId) => emitSelectRef.current(partId),
      onHoverPart: setHoverPartId,
      onModelReady: () => setModelStatus('ready'),
      onModelError: () => {
        setModelStatus('error');
        onFallback2D?.();
      },
      onProjectCallouts: setProjected,
    });
    sceneRef.current = instance;
    return () => {
      instance.dispose();
      sceneRef.current = null;
    };
  }, [webglReady, assetBaseUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    sceneRef.current?.updateClinicalState({
      profile: activeProfile,
      selectedPartId: value,
      findings: effectiveFindings,
      xrayOverride,
      viewPreset,
      focusTrigger,
    });
  }, [activeProfile, value, effectiveFindings, xrayOverride, viewPreset, focusTrigger]);

  // 新病灶到来时自动切回“自动运镜”与自动透视策略，保证语音驱动焦点即时可见
  const findingsSignature = effectiveFindings
    .map((f) => `${f.targetId}:${f.laterality}:${f.radiationLaterality ?? ''}:${f.tone}`)
    .join('|');
  useEffect(() => {
    if (findingsSignature) {
      setViewPreset('auto');
      setXrayOverride(null);
    }
  }, [findingsSignature]);

  if (!webglReady || modelStatus === 'error') {
    return (
      <div className="rhn-diagram-3d-fallback" data-testid="body-3d-fallback-2d">
        <BodyDiagramSelector
          className={className}
          assetBaseUrl={assetBaseUrl}
          profile={activeProfile}
          value={value}
          lesionIds={lesionIds}
          localIds={localIds}
          calmIds={calmIds}
          allowProfileSwitch={allowProfileSwitch}
          hideStrip={hideStrip}
          onSelect={onSelect}
        />
      </div>
    );
  }

  const stageWidth = stageRef.current?.clientWidth ?? 480;
  const stageHeight = stageRef.current?.clientHeight ?? 520;
  const placedCallouts = layoutProjectedCallouts(projected, stageWidth, stageHeight);
  const hoverLabel = hoverPartId ? ANATOMY_DATA[hoverPartId]?.name : '';

  return (
    <div className={className ? `rhn-diagram rhn-diagram-3d ${className}` : 'rhn-diagram rhn-diagram-3d'} data-testid="body-digital-twin-3d">
      <div className="rhn-diagram__toolbar">
        {allowProfileSwitch ? (
          <div className="rhn-diagram__seg" role="group" aria-label="人物形象切换">
            {(['female', 'child', 'male'] as BodyProfile[]).map((p) => (
              <button
                key={p}
                type="button"
                className={`rhn-diagram__seg-btn ${activeProfile === p ? 'is-active' : ''}`}
                onClick={() => setInnerProfile(p)}
              >
                {PROFILE_LABELS[p]}
              </button>
            ))}
          </div>
        ) : (
          <span className="rhn-diagram__profile-lock" data-testid="body-profile-locked">
            患者模型：{PROFILE_LABELS[activeProfile]}
          </span>
        )}

        <div className="rhn-diagram__seg" role="tablist" aria-label="3D视角切换">
          {([
            { key: 'auto', label: '自动聚焦' },
            { key: 'front', label: '正面' },
            { key: 'back', label: '背面' },
          ] as const).map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={viewPreset === item.key}
              className={`rhn-diagram__seg-btn ${viewPreset === item.key ? 'is-active' : ''}`}
              onClick={() => {
                setViewPreset(item.key);
                setFocusTrigger((n) => n + 1);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="rhn-diagram-3d__controls">
          <button
            type="button"
            className={`rhn-diagram__seg-btn ${effectiveXray ? 'is-active' : ''}`}
            aria-pressed={effectiveXray}
            title="开启或关闭体表半透明内脏透视"
            onClick={() => setXrayOverride((prev) => !(prev ?? autoXray))}
          >
            透视
          </button>
          {toolbarExtra}
        </div>
      </div>

      <div ref={stageRef} className="rhn-diagram-3d__stage">
        {modelStatus === 'loading' && (
          <div className="rhn-diagram-3d__status">正在加载 3D 解剖模型…</div>
        )}

        {placedCallouts.length > 0 && (
          <>
            <svg
              className="rhn-diagram-3d__overlay"
              viewBox={`0 0 ${stageWidth} ${stageHeight}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {placedCallouts.map((c) => {
                const shelfX = c.side === 'left' ? c.boxX + c.boxWidth : c.boxX;
                const midY = c.boxY + Math.min(20, c.boxHeight / 2);
                const bendX = c.side === 'left' ? Math.min(c.anchorX, shelfX + 16) : Math.max(c.anchorX, shelfX - 16);
                const pts = `${c.anchorX},${c.anchorY} ${bendX},${midY} ${shelfX},${midY}`;
                return (
                  <g key={c.id} className={`rhn-diagram-3d__callout is-${c.tone}`}>
                    <polyline className="rhn-diagram-3d__callout-line" points={pts} />
                    <circle className="rhn-diagram-3d__callout-dot" cx={c.anchorX} cy={c.anchorY} r={4.5} />
                  </g>
                );
              })}
            </svg>
            <div className="rhn-diagram-3d__callout-layer" aria-hidden="true">
              {placedCallouts.map((c) => (
                <div
                  key={c.id}
                  className={`rhn-diagram-3d__callout-card is-${c.tone}`}
                  style={{ left: `${c.boxX}px`, top: `${c.boxY}px`, width: `${c.boxWidth}px` }}
                >
                  <div className="rhn-diagram-3d__callout-card-title">{c.title}</div>
                  {c.subText && (
                    <div className="rhn-diagram-3d__callout-card-sub">{c.subText}</div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}

        {hoverLabel && (
          <div className="rhn-diagram-3d__hover-pill">{hoverLabel}</div>
        )}
        <div className="rhn-diagram-3d__hint">拖拽旋转 · 滚轮缩放 · 双击居中复位</div>
      </div>
    </div>
  );
}

interface PlacedCallout extends ProjectedCallout3D {
  anchorX: number;
  anchorY: number;
  side: 'left' | 'right';
  boxX: number;
  boxY: number;
  boxWidth: number;
  boxHeight: number;
  subText: string;
}

function estimateCalloutHeight(title: string, subText: string, boxWidth: number): number {
  const charsPerLine = Math.max(8, Math.floor((boxWidth - 20) / 12));
  const titleLines = Math.max(1, Math.ceil(title.length / charsPerLine));
  const subLines = subText ? Math.max(1, Math.ceil(subText.length / charsPerLine)) : 0;
  return 16 + titleLines * 18 + (subLines > 0 ? 4 + subLines * 17 : 0);
}

function layoutProjectedCallouts(
  items: ProjectedCallout3D[],
  width: number,
  height: number,
): PlacedCallout[] {
  const visible = items.filter((item) => item.visible && item.tone !== 'calm');
  if (!visible.length || width < 180 || height < 180) return [];
  const boxWidth = Math.min(224, Math.max(156, Math.floor(width * 0.30)));
  // 紧贴人体轮廓外侧摆放，既不遮挡 3D 人体也不远飘到画布最边缘
  const bodyClearance = Math.min(108, Math.max(62, Math.round(width * 0.14)));
  const minVerticalGap = 10;
  let lastLeftBottom = 12;
  let lastRightBottom = 12;

  return visible
    .slice()
    .sort((a, b) => a.y - b.y)
    .map((item) => {
      const anchorX = Math.max(8, Math.min(width - 8, item.x));
      const anchorY = Math.max(8, Math.min(height - 8, item.y));
      const side: 'left' | 'right' = anchorX <= width * 0.5 ? 'left' : 'right';
      const boxX = side === 'left'
        ? Math.max(12, Math.min(Math.round(width * 0.5) - bodyClearance - boxWidth, Math.round(anchorX) - 52 - boxWidth))
        : Math.min(width - boxWidth - 12, Math.max(Math.round(width * 0.5) + bodyClearance, Math.round(anchorX) + 52));
      const latPrefix = LATERALITY_LABEL[item.laterality];
      const subText = [latPrefix, item.subtitle].filter(Boolean).join(' · ');
      const boxHeight = estimateCalloutHeight(item.title, subText, boxWidth);
      const maxTop = Math.max(12, height - boxHeight - 36);
      const desiredY = Math.max(12, Math.min(maxTop, anchorY - Math.min(20, boxHeight / 2)));
      let boxY: number;
      if (side === 'left') {
        boxY = Math.min(maxTop, Math.max(desiredY, lastLeftBottom));
        lastLeftBottom = boxY + boxHeight + minVerticalGap;
      } else {
        boxY = Math.min(maxTop, Math.max(desiredY, lastRightBottom));
        lastRightBottom = boxY + boxHeight + minVerticalGap;
      }
      return {
        ...item,
        anchorX,
        anchorY,
        side,
        boxX,
        boxY,
        boxWidth,
        boxHeight,
        subText,
      };
    });
}

export default BodyDigitalTwin3D;
