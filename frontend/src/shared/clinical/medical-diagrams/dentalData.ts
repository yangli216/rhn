import type { DentalBrushType, DentalNotation, ToothSurfaceMap } from './types';

// 国际标准 FDI/Palmer 解剖牙位名词（静态国际编码表，非后台系统字典）
export const PERM_NAMES: Record<number, string> = Object.fromEntries([
  [1, '中切牙'], [2, '侧切牙'], [3, '尖牙'], [4, '第一前磨牙'],
  [5, '第二前磨牙'], [6, '第一磨牙（六龄齿）'], [7, '第二磨牙'], [8, '第三磨牙（智齿）']
]);

export const PRIM_NAMES: Record<number, string> = Object.fromEntries([
  [1, '乳中切牙'], [2, '乳侧切牙'], [3, '乳尖牙'], [4, '第一乳磨牙'], [5, '第二乳磨牙']
]);

export const PALMER_LETTERS: Record<number, string> = { 1: 'A', 2: 'B', 3: 'C', 4: 'D', 5: 'E' };

export const Q_NAMES: Record<number, string> = Object.fromEntries([
  [1, '右上'], [2, '左上'], [3, '左下'], [4, '右下'],
  [5, '右上'], [6, '左上'], [7, '左下'], [8, '右下']
]);

export const SUPERNUMERARY_LIST = [
  { id: 'SN_MES', code: 'SN-正中', name: '上颌正中多生牙 (Mesiodens)' },
  { id: 'SN_UR',  code: 'SN-右上', name: '右上颌额外牙' },
  { id: 'SN_UL',  code: 'SN-左上', name: '左上颌额外牙' },
  { id: 'SN_LR',  code: 'SN-右下', name: '右下颌额外牙' },
  { id: 'SN_LL',  code: 'SN-左下', name: '左下颌额外牙' },
  { id: 'SN_PM',  code: 'SN-前磨', name: '前磨牙区多生牙' }
] as const;

export const SURFACE_COLORS: Record<DentalBrushType, { fill: string; label: string; short: string }> = {
  caries:  { fill: 'var(--color-danger)', label: '龋坏', short: '龋' },
  filled:  { fill: 'var(--color-brand-primary)', label: '已充填', short: '充' },
  wedge:   { fill: 'var(--color-warning)', label: '楔缺/磨损', short: '楔' },
  sealant: { fill: 'var(--color-success)', label: '窝沟封闭', short: '封' }
};

export const STATUS_OPTIONS = [
  { id: 'normal',   label: '正常', short: '' },
  { id: 'missing',  label: '缺失', short: '缺失' },
  { id: 'residual', label: '残根/残冠', short: '残根' },
  { id: 'crown',    label: '全冠/修复体', short: '冠' },
  { id: 'implant',  label: '种植体', short: '植' },
  { id: 'impacted', label: '阻生/未萌', short: '阻生' },
  { id: 'retained', label: '乳牙滞留', short: '滞留' },
  { id: 'rct',      label: '已行根管治疗', short: 'RCT' }
] as const;

export function formatToothCode(id: string, notation: DentalNotation = 'fdi'): string {
  const sn = SUPERNUMERARY_LIST.find((s) => s.id === id);
  if (sn) return sn.code;
  if (notation === 'fdi') return id;
  const q = Number(id[0]);
  const n = Number(id[1]);
  const sym = q >= 5 ? PALMER_LETTERS[n] : String(n);
  if (q === 1 || q === 5) return `${sym}┘`;
  if (q === 2 || q === 6) return `└${sym}`;
  if (q === 3 || q === 7) return `┌${sym}`;
  return `${sym}┐`;
}

export function getToothFullName(id: string): string {
  const sn = SUPERNUMERARY_LIST.find((s) => s.id === id);
  if (sn) return sn.name;
  const q = Number(id[0]);
  const n = Number(id[1]);
  return `${Q_NAMES[q] ?? ''}${q >= 5 ? (PRIM_NAMES[n] ?? '') : (PERM_NAMES[n] ?? '')}`;
}

export function getSurfaceMap(id: string): ToothSurfaceMap {
  if (id.startsWith('SN_')) {
    return {
      top: { code: 'B', short: 'La唇' }, bottom: { code: 'L', short: 'P腭' },
      left: { code: 'D', short: 'D远' }, right: { code: 'M', short: 'M近' }, center: { code: 'O', short: 'I切' }
    };
  }
  const q = Number(id[0]);
  const n = Number(id[1]);
  const isUpper = q === 1 || q === 2 || q === 5 || q === 6;
  const isPatientRight = q === 1 || q === 4 || q === 5 || q === 8;
  const isAnterior = n <= 3;
  return {
    top:    isUpper ? { code: 'B', short: isAnterior ? 'La唇' : 'B颊' } : { code: 'L', short: 'L舌' },
    bottom: isUpper ? { code: 'L', short: 'P腭' } : { code: 'B', short: isAnterior ? 'La唇' : 'B颊' },
    left:   isPatientRight ? { code: 'D', short: 'D远' } : { code: 'M', short: 'M近' },
    right:  isPatientRight ? { code: 'M', short: 'M近' } : { code: 'D', short: 'D远' },
    center: { code: 'O', short: isAnterior ? 'I切' : 'O合' }
  };
}
