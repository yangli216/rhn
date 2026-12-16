import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Icon, IconActionButton, SegmentedControl } from '../../ui';
import { ANATOMY_DATA, getPartDept, getPartSymptoms } from './bodyAnatomyData';
import { BODY_3D_ANATOMY_MAP, isWebGLAvailable } from './body3dAnatomyMap';
import { BodyDigitalTwinScene, type ProjectedCallout3D, type ProjectedOrganGuide } from './body3dScene';
import { findingStyle, hasSolidSymbol } from './body3dFindings';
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
  onClearSelection?: () => void;
  onFallback2D?: () => void;
  className?: string;
}

const EMPTY_IDS: string[] = [];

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
  unknown: '侧别待核',
};

export function BodyDigitalTwin3D({
  assetBaseUrl = '/medical-diagrams',
  profile = 'male',
  value = '',
  lesionIds = EMPTY_IDS,
  localIds = EMPTY_IDS,
  calmIds = EMPTY_IDS,
  findings3D,
  allowProfileSwitch = false,
  hideStrip = true,
  toolbarExtra,
  onSelect,
  onClearSelection,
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
  const [focusId, setFocusId] = useState<string>();
  const [xrayOverride, setXrayOverride] = useState<boolean | null>(null);
  const [hoverPartId, setHoverPartId] = useState<string | null>(null);
  const [showGuides, setShowGuides] = useState(true);
  const [guides, setGuides] = useState<ProjectedOrganGuide[]>([]);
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
          laterality: meta?.defaultLaterality === 'bilateral' ? 'unknown' : 'midline',
          title: ANATOMY_DATA[id]?.name ?? id,
          subtitle: tone === 'calm' ? '查体未见所述异常' : '临床特征定位',
        });
      }
    };
    pushTone(lesionIds, 'lesion');
    pushTone(localIds, 'local');
    pushTone(calmIds, 'calm');
    return merged;
  }, [findings3D, lesionIds, localIds, calmIds]);

  const positives = effectiveFindings.filter((item) => item.tone !== 'calm');
  const focus = positives.find((item) => item.id === focusId);
  const active = focus ?? positives.find((f) => f.targetId === value) ?? positives[0];
  const activeIndex = positives.indexOf(active);
  const focusFinding = useCallback((id: string | null) => {
    setFocusId(id ?? undefined);
    setViewPreset(id ? 'auto' : 'front');
    setXrayOverride(null);
    setFocusTrigger((n) => n + 1);
  }, []);
  const autoXray = focus
    ? Boolean(BODY_3D_ANATOMY_MAP[focus.targetId]?.isInternal)
    : effectiveFindings.some((f) => BODY_3D_ANATOMY_MAP[f.targetId]?.isInternal)
      || Boolean(value && BODY_3D_ANATOMY_MAP[value]?.isInternal);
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
  const previousFocus = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (focus && previousFocus.current !== focus.id && focus.targetId !== value) {
      emitSelectRef.current(focus.targetId);
    }
    previousFocus.current = focus?.id;
  }, [focus, value]);

  useEffect(() => {
    if (!webglReady || !stageRef.current) return;
    const instance = new BodyDigitalTwinScene({
      container: stageRef.current,
      assetBaseUrl,
      profile: activeProfile,
      onSelectPart: (partId) => { setFocusId(undefined); emitSelectRef.current(partId); },
      onFocusFinding: focusFinding,
      onHoverPart: setHoverPartId,
      onModelReady: () => setModelStatus('ready'),
      onModelError: () => {
        setModelStatus('error');
        onFallback2D?.();
      },
      onProjectCallouts: (items, overview) => {
        setProjected(items);
        setGuides(overview);
      },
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
      focusedId: focus?.id,
    });
  }, [activeProfile, value, effectiveFindings, xrayOverride, viewPreset, focusTrigger, focus]);

  // 新病灶到来时自动切回“自动运镜”与自动透视策略，保证语音驱动焦点即时可见
  const findingsSignature = effectiveFindings
    .map((f) => `${f.id}:${f.subSite}:${f.targetId}:${f.laterality}:${f.radiationLaterality ?? ''}:${f.tone}`)
    .join('|');
  useEffect(() => {
    setFocusId(undefined);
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
  // 工具栏不能依赖投影数量，否则窄画布上按钮换行会改变投影可用高度，反复触发布局。
  const canShowGuides = effectiveXray && !effectiveFindings.length && !value && Boolean(onSelect);
  const hoverLabel = hoverPartId ? ANATOMY_DATA[hoverPartId]?.name : '';

  return (
    <div className={className ? `rhn-diagram rhn-diagram-3d ${className}` : 'rhn-diagram rhn-diagram-3d'} data-testid="body-digital-twin-3d">
      <div className="rhn-diagram__toolbar">
        {allowProfileSwitch ? (
          <SegmentedControl<BodyProfile>
            label="人物形象切换"
            value={activeProfile}
            items={(['female', 'child', 'male'] as const).map((p) => ({ value: p, label: PROFILE_LABELS[p] }))}
            onChange={setInnerProfile}
          />
        ) : (
          <span className="rhn-diagram__profile-lock" data-testid="body-profile-locked">
            <span className="rhn-diagram-3d__profile-prefix">患者模型：</span>{PROFILE_LABELS[activeProfile]}
          </span>
        )}

        <SegmentedControl<typeof viewPreset>
          label="3D视角切换"
          value={viewPreset}
          items={[
            { value: 'auto', label: '自动聚焦' },
            { value: 'front', label: '正面' },
            { value: 'back', label: '背面' },
          ]}
          onChange={(next) => {
            setFocusId(undefined);
            setViewPreset(next);
            setFocusTrigger((n) => n + 1);
          }}
        />

        <div className="rhn-diagram-3d__controls">
          {canShowGuides && (
            <Button
              size="sm"
              variant={showGuides && guides.length ? 'soft' : 'secondary'}
              disabled={!guides.length}
              aria-pressed={showGuides}
              title={!guides.length ? '画布空间充足时可在正面全景查看器官名称' : showGuides ? '隐藏器官名称' : '显示器官名称'}
              onClick={() => setShowGuides((shown) => !shown)}
            >
              <Icon name={showGuides ? 'eye' : 'eye-off'} />器官名
            </Button>
          )}
          {value && !effectiveFindings.length && onClearSelection && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setViewPreset('auto');
                setXrayOverride(effectiveXray);
                onClearSelection();
              }}
            >
              <Icon name="arrow-left" />全身
            </Button>
          )}
          <Button
            size="sm"
            variant={effectiveXray ? 'primary' : 'secondary'}
            aria-pressed={effectiveXray}
            title="开启或关闭体表半透明内脏透视"
            onClick={() => setXrayOverride((prev) => !(prev ?? autoXray))}
          >
            <Icon name="scan" />透视
          </Button>
          {toolbarExtra}
        </div>
      </div>

      <div ref={stageRef} className="rhn-diagram-3d__stage">
        {modelStatus === 'loading' && (
          <div className="rhn-diagram-3d__status">正在加载 3D 解剖模型…</div>
        )}

        {canShowGuides && showGuides && guides.map((guide) => {
          const left = guide.side === 'left';
          const span = Math.min(stageWidth / 2 - 90, Math.max(stageHeight * 0.27, stageWidth * 0.20));
          const endX = stageWidth / 2 + (left ? -span : span);
          const endY = stageHeight * (0.115 + 0.15 * guide.row + (left ? 0 : 0.038));
          const bendX = endX + (guide.x - endX) * 0.46;
          return (
            <div key={guide.partId} className="rhn-diagram-3d__guide">
              <svg className="rhn-diagram-3d__overlay" aria-hidden="true">
                <polyline points={`${guide.x},${guide.y} ${bendX},${endY} ${endX},${endY}`} />
                <circle className="rhn-diagram-3d__guide-halo" cx={guide.x} cy={guide.y} r={7} />
                <circle cx={guide.x} cy={guide.y} r={3} />
              </svg>
              <div
                className={`rhn-diagram-3d__guide-label is-${guide.side}`}
                style={{ left: endX, top: endY }}
              >
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setViewPreset('auto');
                    emitSelect(guide.partId);
                  }}
                >
                  {ANATOMY_DATA[guide.partId].shortLabel}
                </Button>
              </div>
            </div>
          );
        })}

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
                const midY = c.boxY + 26;
                const bendX = shelfX + (c.side === 'left' ? 14 : -14);
                const radius = hasSolidSymbol(c) && focus ? 18 : 11;
                const style = findingStyle(c);
                return (
                  <g key={c.id} className={`rhn-diagram-3d__callout is-${style.name}`}>
                    {(c.secondary ? [c, c.secondary] : [c]).map(({ x, y }, i) => {
                      const angle = Math.atan2(midY - y, bendX - x);
                      const start = `${x + radius * Math.cos(angle)},${y + radius * Math.sin(angle)}`;
                      return (
                        <g key={i}>
                          <polyline className="rhn-diagram-3d__callout-line" points={`${start} ${bendX},${midY} ${shelfX},${midY}`} />
                          <circle className="rhn-diagram-3d__target" cx={x} cy={y} r={radius} />
                          {!hasSolidSymbol(c) && <circle className="rhn-diagram-3d__callout-dot" cx={x} cy={y} r={4} />}
                        </g>
                      );
                    })}
                  </g>
                );
              })}
            </svg>
            <div className="rhn-diagram-3d__callout-layer">
              {placedCallouts.map((c) => (
                <div key={c.id} className={`rhn-diagram-3d__callout-card is-${findingStyle(c).name}`}
                  style={{ left: c.boxX, top: c.boxY, width: c.boxWidth }}>
                  <div className="rhn-diagram-3d__copy" title={c.subtitle || c.title}>
                    <strong>{c.title}</strong>
                    <span>{findingDescription(c)}</span>
                  </div>
                  <IconActionButton icon={<Icon name={focus ? 'arrow-left' : 'scan'} />} tooltip={false}
                    label={focus ? '退出局部聚焦' : `聚焦${c.title}`}
                    onClick={() => { if (focus) setFocusId(undefined); else focusFinding(c.id); }} />
                </div>
              ))}
            </div>
          </>
        )}

        {hoverLabel && !active && <div className="rhn-diagram-3d__hover-pill">{hoverLabel}</div>}
        {active ? (
          <div className="rhn-diagram-3d__navigator" role="group" aria-label="定位记录">
            {positives.length > 1 && <IconActionButton label="上一条定位" icon={<Icon name="chevron-left" />}
              onClick={() => focusFinding(positives[(activeIndex + positives.length - 1) % positives.length].id)} />}
            <div className="rhn-diagram-3d__copy" aria-live="polite" title={active.subtitle || active.title}>
              <strong>{positives.length > 1 ? `${activeIndex + 1} / ${positives.length}　${active.title}` : active.title}</strong>
              <span>{`${findingDescription(active)} · 位置示意`}</span>
              {focus && active.subtitle && active.subtitle !== active.title && active.subtitle !== `${active.title}${active.sizeText ?? ''}` && (
                <span>{active.subtitle}</span>
              )}
            </div>
            {positives.length > 1 && <IconActionButton label="下一条定位" icon={<Icon name="chevron-right" />}
              onClick={() => focusFinding(positives[(activeIndex + 1) % positives.length].id)} />}
            <Button size="sm" variant="soft" onClick={() => focus ? setFocusId(undefined) : focusFinding(active.id)}>
              {focus ? '总览' : '聚焦'}
            </Button>
          </div>
        ) : <div className="rhn-diagram-3d__hint">拖动旋转 · 滚轮缩放<span> · 双击复位</span></div>}
      </div>
    </div>
  );
}

function findingDescription(item: Diagram3DFinding) {
  const site = item.subSite && !item.title.includes(item.subSite) ? item.subSite : '';
  return [findingStyle(item).label, LATERALITY_LABEL[item.laterality], site, item.sizeText].filter(Boolean).join(' · ');
}

interface PlacedCallout extends ProjectedCallout3D {
  side: 'left' | 'right';
  boxX: number;
  boxY: number;
  boxWidth: number;
}

// 优先为落点留白。窄幅、重叠或视野外的记录仍可通过底部逐条聚焦。
export function layoutProjectedCallouts(items: ProjectedCallout3D[], width: number, height: number) {
  const visible = items.filter((item) => item.visible && item.tone !== 'calm');
  const placed: PlacedCallout[] = [];
  if (width < 300 || height < 168) return placed;
  const boxWidth = Math.min(210, Math.floor(width * 0.39));
  const edge = width * 0.5 - boxWidth - Math.max(0.24 * height, 120);
  const inset = Math.max(10, Math.round(edge));
  for (const item of visible) {
    const preferred = item.x <= width / 2 ? 'left' : 'right';
    const sides = [preferred, preferred === 'left' ? 'right' : 'left'] as const;
    const top = Math.min(Math.max(12, item.y - 26), height - 144);
    const candidates = sides.flatMap((side) => [0, -72, 72, -144, 144, -216, 216].map((dy) => ({
      ...item, side, boxWidth, boxY: top + dy, boxX: side === 'left' ? inset : width - boxWidth - inset,
    })));
    const best = candidates.find(({ boxX, boxY }) => boxY >= 8 && boxY + 62 <= height - 74
      && !placed.some((c) => Math.abs(boxX - c.boxX) < boxWidth + 6 && Math.abs(boxY - c.boxY) < 68)
      && !visible.some((other) => [other, other.secondary].some((pt) => pt && pt.x > boxX - 22 && pt.x < boxX + boxWidth + 22
        && pt.y > boxY - 20 && pt.y < boxY + 78)));
    if (best) placed.push(best);
    if (placed.length === 3) break;
  }
  return placed;
}

export default BodyDigitalTwin3D;
