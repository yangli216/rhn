import { useId, useMemo, useState } from 'react';
import {
  ANATOMY_DATA,
  getLayerParts,
  getPartDept,
  getPartSymptoms
} from './bodyAnatomyData';
import { BODY_VIEWBOX, getBodyGeomMap } from './bodyHotspotsGeom';
import type {
  BodyLayer,
  BodyProfile,
  BodySelectPayload,
  DiagramClinicalCallout,
  DiagramLesionGlow
} from './types';
import './medical-diagrams.css';

export interface BodyDiagramSelectorProps {
  /** 静态图片根路径（默认指向 frontend/public/medical-diagrams） */
  assetBaseUrl?: string;
  /** 初始或受控人物形象 */
  profile?: BodyProfile;
  /** 初始或受控解剖层级 */
  layer?: BodyLayer;
  /** 当前选中部位 ID */
  value?: string;
  /** 默认选中部位 ID（非受控模式） */
  defaultValue?: string;
  /** 各部位已勾选症状数量角标映射：{ heart: 2, stomach: 1 } */
  markedCounts?: Record<string, number>;
  /** 高危/主病灶高亮器官 ID */
  lesionIds?: string[];
  /** 局部受累/中度提示高亮器官 ID */
  localIds?: string[];
  /** 氧合/气道正常辅助提示高亮器官 ID */
  calmIds?: string[];
  /** 局限性病灶柔和光晕（贴合目标器官范围，避免全图过曝） */
  lesionGlows?: DiagramLesionGlow[];
  /** 45° 折线高对比两行临床标注 */
  callouts?: DiagramClinicalCallout[];
  /** 优先使用透明通道底图（目前 male + organs 提供 alpha PNG） */
  useAlphaAsset?: boolean;
  /** 隐藏默认顶部工具栏或底部条（嵌入智能数字孪生画布时由外层统筹控件） */
  hideToolbar?: boolean;
  hideStrip?: boolean;
  showDefaultLeaderLabels?: boolean;
  /** 是否允许手工切换男女/儿童形象（患者接诊上下文下锁定为当前患者形象） */
  allowProfileSwitch?: boolean;
  /** 选中部位回调 */
  onSelect?: (payload: BodySelectPayload) => void;
  /** 切换人物形象或层级回调 */
  onViewChange?: (view: { profile: BodyProfile; layer: BodyLayer }) => void;
  className?: string;
}

const PROFILES: Array<{ key: BodyProfile; label: string }> = [
  { key: 'female', label: '女性' },
  { key: 'child', label: '儿童' },
  { key: 'male', label: '男性' }
];

const LAYERS: Array<{ key: BodyLayer; label: string }> = [
  { key: 'organs', label: '内脏器官' },
  { key: 'front', label: '体表正面' },
  { key: 'back', label: '体表背面' }
];

export function resolveBodyImageSrc(
  assetBaseUrl: string,
  profile: BodyProfile,
  layer: BodyLayer,
  useAlphaAsset = true
): string {
  const base = assetBaseUrl.replace(/\/$/, '');
  if (useAlphaAsset && profile === 'male' && layer === 'organs') {
    return `${base}/body/male-organs-alpha.png`;
  }
  return `${base}/body/${profile}-${layer}.jpg`;
}

export function BodyDiagramSelector({
  assetBaseUrl = '/medical-diagrams',
  profile: controlledProfile,
  layer: controlledLayer,
  value,
  defaultValue = 'heart',
  markedCounts = {},
  lesionIds = [],
  localIds = [],
  calmIds = [],
  lesionGlows = [],
  callouts = [],
  useAlphaAsset = true,
  hideToolbar = false,
  hideStrip = false,
  showDefaultLeaderLabels,
  allowProfileSwitch = true,
  onSelect,
  onViewChange,
  className
}: BodyDiagramSelectorProps) {
  const uid = useId().replace(/:/g, '');
  const [innerProfile, setInnerProfile] = useState<BodyProfile>(controlledProfile ?? 'female');
  const [innerLayer, setInnerLayer] = useState<BodyLayer>(controlledLayer ?? 'organs');
  const [innerActiveId, setInnerActiveId] = useState<string>(defaultValue);
  const [showLabels, setShowLabels] = useState<boolean>(showDefaultLeaderLabels ?? callouts.length === 0);

  const profile = controlledProfile ?? innerProfile;
  const layer = controlledLayer ?? innerLayer;
  const activeId = value ?? innerActiveId;

  const lesionSet = useMemo(() => new Set(lesionIds), [lesionIds]);
  const localSet = useMemo(() => new Set(localIds), [localIds]);
  const calmSet = useMemo(() => new Set(calmIds), [calmIds]);

  const visibleIds = useMemo(() => getLayerParts(profile, layer), [profile, layer]);
  const visibleIdSet = useMemo(() => new Set(visibleIds), [visibleIds]);
  const visibleGlows = useMemo(
    () => lesionGlows.filter((g) => !g.targetId || visibleIdSet.has(g.targetId)),
    [lesionGlows, visibleIdSet]
  );
  const visibleCallouts = useMemo(
    () => callouts.filter((c) => visibleIdSet.has(c.targetId)),
    [callouts, visibleIdSet]
  );
  const geomMap = useMemo(() => getBodyGeomMap(profile, layer), [profile, layer]);
  const imgSrc = resolveBodyImageSrc(assetBaseUrl, profile, layer, useAlphaAsset);
  const effectiveShowDefaultLabels = showDefaultLeaderLabels ?? (showLabels && visibleCallouts.length === 0);

  const handleProfileChange = (nextProfile: BodyProfile) => {
    setInnerProfile(nextProfile);
    const valid = getLayerParts(nextProfile, layer);
    if (!valid.includes(activeId)) setInnerActiveId(valid[0]);
    onViewChange?.({ profile: nextProfile, layer });
  };

  const handleLayerChange = (nextLayer: BodyLayer) => {
    setInnerLayer(nextLayer);
    const valid = getLayerParts(profile, nextLayer);
    if (!valid.includes(activeId)) setInnerActiveId(valid[0]);
    onViewChange?.({ profile, layer: nextLayer });
  };

  const handleSelectPart = (partId: string) => {
    const item = ANATOMY_DATA[partId];
    if (!item) return;
    setInnerActiveId(partId);
    onSelect?.({
      partId,
      part: item,
      profile,
      layer,
      symptoms: getPartSymptoms(item, profile),
      dept: getPartDept(item, profile)
    });
  };

  return (
    <div className={className ? `rhn-diagram ${className}` : 'rhn-diagram'}>
      {!hideToolbar && (
        <div className="rhn-diagram__toolbar">
          {allowProfileSwitch ? (
            <div className="rhn-diagram__seg" role="group" aria-label="人物形象切换">
              {PROFILES.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  className={`rhn-diagram__seg-btn ${profile === p.key ? 'is-active' : ''}`}
                  onClick={() => handleProfileChange(p.key)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          ) : (
            <span className="rhn-diagram__profile-lock" data-testid="body-profile-locked">
              患者模型：{PROFILES.find((p) => p.key === profile)?.label ?? '成人'}
            </span>
          )}

          <div className="rhn-diagram__seg" role="tablist" aria-label="解剖层级切换">
            {LAYERS.map((l) => (
              <button
                key={l.key}
                type="button"
                role="tab"
                aria-selected={layer === l.key}
                className={`rhn-diagram__seg-btn ${layer === l.key ? 'is-active' : ''}`}
                onClick={() => handleLayerChange(l.key)}
              >
                {l.label}
              </button>
            ))}
          </div>

          <label className="rhn-diagram__toggle">
            <input
              type="checkbox"
              checked={showLabels}
              onChange={(e) => setShowLabels(e.target.checked)}
            />
            <span>标注</span>
          </label>
        </div>
      )}

      <div className="rhn-diagram__stage-wrap">
        <div className="rhn-diagram__stage">
          <img className="rhn-diagram__img" src={imgSrc} alt={`人体${profile}-${layer}解剖图`} />
          <svg
            className="rhn-diagram__svg"
            viewBox={BODY_VIEWBOX}
            xmlns="http://www.w3.org/2000/svg"
            aria-label="人体交互热区图"
          >
            <defs>
              <radialGradient id={`${uid}-glow-lesion`} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="var(--color-danger)" stopOpacity={0.34} />
                <stop offset="55%" stopColor="var(--color-danger)" stopOpacity={0.14} />
                <stop offset="100%" stopColor="var(--color-danger)" stopOpacity={0} />
              </radialGradient>
              <radialGradient id={`${uid}-glow-local`} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="var(--color-warning)" stopOpacity={0.28} />
                <stop offset="58%" stopColor="var(--color-warning)" stopOpacity={0.1} />
                <stop offset="100%" stopColor="var(--color-warning)" stopOpacity={0} />
              </radialGradient>
              <radialGradient id={`${uid}-glow-calm`} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="var(--color-info)" stopOpacity={0.24} />
                <stop offset="58%" stopColor="var(--color-info)" stopOpacity={0.08} />
                <stop offset="100%" stopColor="var(--color-info)" stopOpacity={0} />
              </radialGradient>
            </defs>

            {/* Localized Clinical Lesion Glows */}
            {visibleGlows.length > 0 && (
              <g pointerEvents="none">
                {visibleGlows.map((glow) => (
                  <ellipse
                    key={glow.id}
                    cx={glow.cx}
                    cy={glow.cy}
                    rx={glow.rx}
                    ry={glow.ry}
                    fill={`url(#${uid}-glow-${glow.tone === 'normal' ? 'calm' : glow.tone})`}
                  />
                ))}
              </g>
            )}

            {/* Interactive Hotspots */}
            <g>
              {visibleIds.map((id) => {
                const geom = geomMap[id];
                const item = ANATOMY_DATA[id];
                if (!geom || !item) return null;
                const count = markedCounts[id] ?? 0;
                const toneCls = lesionSet.has(id)
                  ? 'is-tone-lesion'
                  : localSet.has(id)
                    ? 'is-tone-local'
                    : calmSet.has(id)
                      ? 'is-tone-calm'
                      : '';
                const cls = `rhn-diagram__hotspot ${activeId === id ? 'is-active' : ''} ${count > 0 ? 'is-marked' : ''} ${toneCls}`;
                return (
                  <g
                    key={id}
                    className={cls}
                    data-testid={`body-hotspot-${id}`}
                    onClick={() => handleSelectPart(id)}
                  >
                    <title>{item.name}</title>
                    {geom.shapes.map((s, idx) =>
                      s.tag === 'path' ? (
                        <path key={idx} d={s.d} />
                      ) : (
                        <ellipse
                          key={idx}
                          cx={s.cx}
                          cy={s.cy}
                          rx={s.rx}
                          ry={s.ry}
                          transform={s.transform}
                        />
                      )
                    )}
                  </g>
                );
              })}
            </g>

            {/* Sharp 45° 2-Line Clinical Callouts (Intelligent Voice Reception Overlay) */}
            {visibleCallouts.length > 0 && (
              <g>
                {visibleCallouts.map((c) => {
                  const width = c.boxWidth ?? 232;
                  const height = c.subtitle ? 64 : 42;
                  const defaultBendX = c.side === 'left' ? c.anchorX - 58 : c.anchorX + 58;
                  const defaultBendY = c.anchorY - 48;
                  const bendX = c.bendX ?? defaultBendX;
                  const bendY = c.bendY ?? defaultBendY;
                  const boxX = c.boxX ?? (c.side === 'left' ? Math.max(12, bendX - width) : Math.min(848 - width - 12, bendX));
                  const boxY = c.boxY ?? (bendY - height);
                  const shelfEnd = c.side === 'left' ? boxX : boxX + width;
                  const linePts = `${c.anchorX},${c.anchorY} ${bendX},${bendY} ${shelfEnd},${bendY}`;
                  const isActive = activeId === c.targetId;
                  return (
                    <g
                      key={c.id}
                      className={`rhn-diagram__callout rhn-diagram__callout--${c.tone} ${isActive ? 'is-active' : ''}`}
                      data-testid={`body-callout-${c.id}`}
                      onClick={() => handleSelectPart(c.targetId)}
                    >
                      <polyline className="rhn-diagram__callout-line" points={linePts} />
                      <circle className="rhn-diagram__callout-ring" cx={c.anchorX} cy={c.anchorY} r={11} />
                      <circle className="rhn-diagram__callout-dot" cx={c.anchorX} cy={c.anchorY} r={6} />
                      <rect
                        className="rhn-diagram__callout-box"
                        x={boxX}
                        y={boxY}
                        width={width}
                        height={height}
                        rx={8}
                      />
                      <text className="rhn-diagram__callout-title" x={boxX + 14} y={boxY + 25}>
                        {c.title}
                      </text>
                      {c.subtitle && (
                        <text className="rhn-diagram__callout-sub" x={boxX + 14} y={boxY + 49}>
                          {c.subtitle}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* Default Clickable Leader-Line Labels when no clinical callouts */}
            {effectiveShowDefaultLabels && (
              <g>
                {visibleIds.map((id) => {
                  const geom = geomMap[id];
                  const item = ANATOMY_DATA[id];
                  const cfg = geom?.label;
                  if (!cfg || !item) return null;
                  const count = markedCounts[id] ?? 0;
                  const pillH = 38;
                  const pillMidY = cfg.ly + pillH / 2;
                  const lineStartX = cfg.side === 'left' ? cfg.lx + cfg.w : cfg.lx;
                  const midX = cfg.side === 'left' ? lineStartX + 18 : lineStartX - 18;
                  const cls = `rhn-diagram__pill ${activeId === id ? 'is-active' : ''} ${count > 0 ? 'is-marked' : ''}`;
                  return (
                    <g key={id} className={cls} onClick={() => handleSelectPart(id)}>
                      <polyline
                        className="rhn-diagram__pill-line"
                        points={`${lineStartX},${pillMidY} ${midX},${pillMidY} ${cfg.anchorX},${cfg.anchorY}`}
                      />
                      <circle className="rhn-diagram__pill-dot" cx={cfg.anchorX} cy={cfg.anchorY} r={5.5} />
                      <rect
                        className="rhn-diagram__pill-bg"
                        x={cfg.lx}
                        y={cfg.ly}
                        width={cfg.w}
                        height={pillH}
                        rx={19}
                      />
                      <text
                        className="rhn-diagram__pill-text"
                        x={cfg.lx + cfg.w / 2}
                        y={pillMidY + 8}
                        textAnchor="middle"
                      >
                        {cfg.text ?? item.shortLabel}
                      </text>
                    </g>
                  );
                })}
              </g>
            )}

            {/* Marked Symptom Count Badges */}
            <g pointerEvents="none">
              {visibleIds.map((id) => {
                const count = markedCounts[id] ?? 0;
                const badge = geomMap[id]?.badge;
                if (count <= 0 || !badge) return null;
                return (
                  <g key={id}>
                    <circle cx={badge.x} cy={badge.y} r={17} fill="var(--color-danger)" stroke="var(--color-surface)" strokeWidth={3.5} />
                    <text
                      x={badge.x}
                      y={badge.y + 7}
                      textAnchor="middle"
                      fill="var(--color-surface)"
                      fontSize={20}
                      fontWeight={700}
                    >
                      {count}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        </div>
      </div>

      {!hideStrip && (
        <div className="rhn-diagram__strip">
          {visibleIds.map((id) => {
            const item = ANATOMY_DATA[id];
            const count = markedCounts[id] ?? 0;
            const cls = `rhn-diagram__chip ${activeId === id ? 'is-active' : count > 0 ? 'is-marked' : ''}`;
            return (
              <button key={id} type="button" className={cls} onClick={() => handleSelectPart(id)}>
                {item.shortLabel}
                {count > 0 ? ` (${count})` : ''}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
