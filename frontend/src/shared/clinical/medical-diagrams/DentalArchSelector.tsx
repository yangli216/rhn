import { useId, useMemo, useState } from 'react';
import {
  SUPERNUMERARY_LIST,
  formatToothCode,
  getSurfaceMap,
  getToothFullName
} from './dentalData';
import { DENTAL_ARCH_GEOM, DENTAL_VIEWBOX } from './dentalHotspotsGeom';
import type {
  DentalDentition,
  DentalNotation,
  DentalSelectPayload,
  DiagramClinicalCallout,
  DiagramLesionGlow
} from './types';
import './medical-diagrams.css';

export interface DentalArchSelectorProps {
  /** 静态图片根路径（默认指向 frontend/public/medical-diagrams） */
  assetBaseUrl?: string;
  /** 牙列类型：恒牙 / 双弓混合牙 / 乳牙 / 多生牙（受控） */
  dentition?: DentalDentition;
  /** 初始牙列类型（非受控） */
  defaultDentition?: DentalDentition;
  /** 牙列切换回调 */
  onDentitionChange?: (next: DentalDentition) => void;
  /** 牙位表示法：FDI 双位制 / Palmer 十字象限 */
  notation?: DentalNotation;
  /** 是否开启多牙批选 */
  multiSelect?: boolean;
  /** 当前选中牙位 ID */
  value?: string;
  /** 默认选中牙位 ID */
  defaultValue?: string;
  /** 已有临床记录或症状的牙位 ID 列表（高亮标记） */
  markedIds?: string[];
  /** 主怀疑病灶牙位 */
  lesionIds?: string[];
  /** 局部受累/邻牙提示牙位 */
  localIds?: string[];
  /** 局限性病灶柔和光晕 */
  lesionGlows?: DiagramLesionGlow[];
  /** 45° 折线高对比两行临床标注 */
  callouts?: DiagramClinicalCallout[];
  /** 恒牙优先使用透明通道底图 */
  useAlphaAsset?: boolean;
  hideToolbar?: boolean;
  hideStrip?: boolean;
  /** 选中或批选变更回调 */
  onSelect?: (payload: DentalSelectPayload) => void;
  className?: string;
}

const DENTITIONS: Array<{ key: DentalDentition; label: string }> = [
  { key: 'permanent', label: '恒牙(28+4)' },
  { key: 'mixed', label: '混合牙(双弓)' },
  { key: 'primary', label: '乳牙(20)' },
  { key: 'supernumerary', label: '多生牙' }
];

const WISDOM_IDS = ['18', '28', '48', '38'] as const;

export function resolveDentalImageSrc(
  assetBaseUrl: string,
  geomKey: 'permanent' | 'mixed' | 'primary',
  useAlphaAsset = true
): string {
  const base = assetBaseUrl.replace(/\/$/, '');
  if (geomKey === 'mixed') return `${base}/dental/mixed-arch.jpg`;
  if (geomKey === 'primary') return `${base}/dental/child-arch.jpg`;
  return useAlphaAsset ? `${base}/dental/adult-arch-alpha.png` : `${base}/dental/adult-arch.jpg`;
}

export function DentalArchSelector({
  assetBaseUrl = '/medical-diagrams',
  dentition: controlledDentition,
  defaultDentition = 'mixed',
  onDentitionChange,
  notation: controlledNotation,
  multiSelect: controlledMulti,
  value,
  defaultValue = '16',
  markedIds = [],
  lesionIds = [],
  localIds = [],
  lesionGlows = [],
  callouts = [],
  useAlphaAsset = true,
  hideToolbar = false,
  hideStrip = false,
  onSelect,
  className
}: DentalArchSelectorProps) {
  const uid = useId().replace(/:/g, '');
  const [innerDentition, setInnerDentition] = useState<DentalDentition>(controlledDentition ?? defaultDentition);
  const [innerNotation, setInnerNotation] = useState<DentalNotation>(controlledNotation ?? 'fdi');
  const [innerMulti, setInnerMulti] = useState<boolean>(controlledMulti ?? false);
  const [innerActiveId, setInnerActiveId] = useState<string>(defaultValue);
  const [selectedSet, setSelectedSet] = useState<Set<string>>(() => new Set([defaultValue]));
  const [showLabels, setShowLabels] = useState<boolean>(true);

  const dentition = controlledDentition ?? innerDentition;
  const notation = controlledNotation ?? innerNotation;
  const multiSelect = controlledMulti ?? innerMulti;
  const activeId = value ?? innerActiveId;

  const markedSet = useMemo(() => new Set(markedIds), [markedIds]);
  const lesionSet = useMemo(() => new Set(lesionIds), [lesionIds]);
  const localSet = useMemo(() => new Set(localIds), [localIds]);
  const geomKey: 'permanent' | 'mixed' | 'primary' =
    dentition === 'supernumerary' ? 'permanent' : dentition;
  const geom = DENTAL_ARCH_GEOM[geomKey];
  const visibleGlows = useMemo(
    () => lesionGlows.filter((g) => !g.targetId || Boolean(geom[g.targetId])),
    [lesionGlows, geom]
  );
  const visibleCallouts = useMemo(
    () => callouts.filter((c) => Boolean(geom[c.targetId])),
    [callouts, geom]
  );
  const imgSrc = resolveDentalImageSrc(assetBaseUrl, geomKey, useAlphaAsset);

  const handleSelectTooth = (toothId: string) => {
    setInnerActiveId(toothId);
    let nextSelected: string[];
    if (multiSelect) {
      const next = new Set(selectedSet);
      if (next.has(toothId) && next.size > 1) next.delete(toothId);
      else next.add(toothId);
      setSelectedSet(next);
      nextSelected = Array.from(next);
    } else {
      nextSelected = [toothId];
    }

    onSelect?.({
      toothId,
      displayCode: formatToothCode(toothId, notation),
      toothName: getToothFullName(toothId),
      surfaceMap: getSurfaceMap(toothId),
      selectedIds: nextSelected,
      dentition,
      notation
    });
  };

  return (
    <div className={className ? `rhn-diagram ${className}` : 'rhn-diagram'}>
      {!hideToolbar && (
        <div className="rhn-diagram__toolbar">
          <div className="rhn-diagram__seg" role="tablist" aria-label="牙列类型切换">
            {DENTITIONS.map((d) => (
              <button
                key={d.key}
                type="button"
                role="tab"
                aria-selected={dentition === d.key}
                className={`rhn-diagram__seg-btn ${dentition === d.key ? 'is-active--dental' : ''}`}
                onClick={() => {
                  setInnerDentition(d.key);
                  setSelectedSet(new Set());
                  onDentitionChange?.(d.key);
                }}
              >
                {d.label}
              </button>
            ))}
          </div>

          <div className="rhn-diagram__seg" role="group" aria-label="牙位表示法">
            <button
              type="button"
              className={`rhn-diagram__seg-btn ${notation === 'fdi' ? 'is-active' : ''}`}
              onClick={() => setInnerNotation('fdi')}
            >
              FDI
            </button>
            <button
              type="button"
              className={`rhn-diagram__seg-btn ${notation === 'palmer' ? 'is-active' : ''}`}
              onClick={() => setInnerNotation('palmer')}
            >
              十字象限
            </button>
          </div>

          <label className="rhn-diagram__toggle">
            <input
              type="checkbox"
              checked={multiSelect}
              onChange={(e) => {
                setInnerMulti(e.target.checked);
                setSelectedSet(e.target.checked ? new Set([activeId]) : new Set());
              }}
            />
            <span>多选</span>
          </label>

          <label className="rhn-diagram__toggle">
            <input
              type="checkbox"
              checked={showLabels}
              onChange={(e) => setShowLabels(e.target.checked)}
            />
            <span>牙位号</span>
          </label>
        </div>
      )}

      <div className="rhn-diagram__stage-wrap">
        <div className="rhn-diagram__stage">
          <img className="rhn-diagram__img" src={imgSrc} alt={`3D${dentition}牙床图`} />
          <svg
            className="rhn-diagram__svg"
            viewBox={DENTAL_VIEWBOX}
            xmlns="http://www.w3.org/2000/svg"
            aria-label="口腔3D牙位热区图"
          >
            <defs>
              <radialGradient id={`${uid}-dental-lesion`} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="var(--color-danger)" stopOpacity={0.34} />
                <stop offset="55%" stopColor="var(--color-danger)" stopOpacity={0.14} />
                <stop offset="100%" stopColor="var(--color-danger)" stopOpacity={0} />
              </radialGradient>
              <radialGradient id={`${uid}-dental-local`} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="var(--color-warning)" stopOpacity={0.28} />
                <stop offset="55%" stopColor="var(--color-warning)" stopOpacity={0.1} />
                <stop offset="100%" stopColor="var(--color-warning)" stopOpacity={0} />
              </radialGradient>
            </defs>

            <g pointerEvents="none" opacity={0.65}>
              <line x1={512} y1={30} x2={512} y2={994} stroke="var(--color-border-strong)" strokeWidth={2} strokeDasharray="8 8" />
              <line x1={80} y1={512} x2={944} y2={512} stroke="var(--color-border-strong)" strokeWidth={2} strokeDasharray="8 8" />
            </g>

            {visibleGlows.length > 0 && (
              <g pointerEvents="none">
                {visibleGlows.map((glow) => (
                  <ellipse
                    key={glow.id}
                    cx={glow.cx}
                    cy={glow.cy}
                    rx={glow.rx}
                    ry={glow.ry}
                    fill={`url(#${uid}-dental-${glow.tone === 'local' ? 'local' : 'lesion'})`}
                  />
                ))}
              </g>
            )}

            <g>
              {Object.entries(geom).map(([fdi, g]) => {
                const isSel = multiSelect ? selectedSet.has(fdi) : activeId === fdi;
                const isMarked = markedSet.has(fdi);
                const toneCls = lesionSet.has(fdi)
                  ? 'is-tone-lesion'
                  : localSet.has(fdi)
                    ? 'is-tone-local'
                    : '';
                return (
                  <path
                    key={fdi}
                    data-testid={`tooth-hotspot-${fdi}`}
                    className={`rhn-diagram__tooth ${isSel ? 'is-active' : ''} ${isMarked ? 'is-marked' : ''} ${toneCls}`}
                    d={g.d}
                    onClick={() => handleSelectTooth(fdi)}
                  >
                    <title>{`${formatToothCode(fdi, notation)} ${getToothFullName(fdi)}`}</title>
                  </path>
                );
              })}
            </g>

            {showLabels && (
              <g>
                {Object.entries(geom).map(([fdi, g]) => {
                  const isSel = multiSelect ? selectedSet.has(fdi) : activeId === fdi;
                  const isMarked = markedSet.has(fdi) || lesionSet.has(fdi);
                  const isInner = geomKey === 'mixed' && Number(fdi[0]) >= 5;
                  return (
                    <text
                      key={fdi}
                      className={`rhn-diagram__fdi ${isInner ? 'is-inner' : ''} ${isSel ? 'is-active' : isMarked ? 'is-marked' : ''}`}
                      x={g.lx}
                      y={g.ly + 6}
                      textAnchor="middle"
                    >
                      {formatToothCode(fdi, notation)}
                    </text>
                  );
                })}
              </g>
            )}

            {visibleCallouts.length > 0 && (
              <g>
                {visibleCallouts.map((c) => {
                  const width = c.boxWidth ?? 232;
                  const height = c.subtitle ? 64 : 42;
                  const bendX = c.bendX ?? (c.side === 'left' ? c.anchorX - 58 : c.anchorX + 58);
                  const bendY = c.bendY ?? (c.anchorY - 48);
                  const boxX = c.boxX ?? (c.side === 'left' ? Math.max(12, bendX - width) : Math.min(1024 - width - 12, bendX));
                  const boxY = c.boxY ?? (bendY - height);
                  const shelfEnd = c.side === 'left' ? boxX : boxX + width;
                  const linePts = `${c.anchorX},${c.anchorY} ${bendX},${bendY} ${shelfEnd},${bendY}`;
                  const isActive = activeId === c.targetId;
                  return (
                    <g
                      key={c.id}
                      className={`rhn-diagram__callout rhn-diagram__callout--${c.tone} ${isActive ? 'is-active' : ''}`}
                      data-testid={`dental-callout-${c.id}`}
                      onClick={() => handleSelectTooth(c.targetId)}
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
          </svg>
        </div>
      </div>

      {!hideStrip && (dentition === 'permanent' || dentition === 'mixed') && (
        <div className="rhn-diagram__strip">
          {WISDOM_IDS.map((id) => {
            const isSel = multiSelect ? selectedSet.has(id) : activeId === id;
            const isMarked = markedSet.has(id) || lesionSet.has(id);
            const cls = `rhn-diagram__chip ${isSel ? 'is-active--dental' : isMarked ? 'is-marked' : ''}`;
            return (
              <button key={id} type="button" className={cls} onClick={() => handleSelectTooth(id)}>
                {formatToothCode(id, notation)} {getToothFullName(id)}
              </button>
            );
          })}
        </div>
      )}

      {!hideStrip && dentition === 'supernumerary' && (
        <div className="rhn-diagram__strip">
          {SUPERNUMERARY_LIST.map((sn) => {
            const isSel = multiSelect ? selectedSet.has(sn.id) : activeId === sn.id;
            const cls = `rhn-diagram__chip ${isSel ? 'is-active--dental' : markedSet.has(sn.id) ? 'is-marked' : ''}`;
            return (
              <button key={sn.id} type="button" className={cls} onClick={() => handleSelectTooth(sn.id)}>
                {sn.code} {sn.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
