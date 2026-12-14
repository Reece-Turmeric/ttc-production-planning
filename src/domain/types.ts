import type { MaterialConfig, Delivery, PrepTask } from './materials';
export type Department = 'Pre-prep' | 'Prep' | 'Bottling' | 'HPP' | 'Fulfilment';

export type PageId =
  | 'Dashboard'
  | 'Workflow'
  | 'Goods-In'
  | 'Production Requirements'
  | Department
  | 'Bottling settings'
  | 'Pressing settings'
  | 'Settings'
  | 'Configuration'
  | 'Week history';

export type ConfirmationStatus = 'Confirmed' | 'Provisional';
export type ValidationStatus = 'Unvalidated' | 'Validated';
export type WeekStatus = 'Draft' | 'Published' | 'Closed' | string;
export type RunStatus = 'Draft' | 'Planned' | 'Complete' | 'Blocked' | string;
export type EligibilityStatus = 'Unknown' | 'Eligible' | 'Not eligible';
export type BbdBase = '' | 'pressing' | 'bottling';

export interface BaseRecord {
  id: string;
  weekId: string;
  revision: number;
  modifiedAt: string;
  modifiedBy: string;
}

export interface ManufacturingRecord extends BaseRecord {
  skuCode: string;
  quantityBottles: number;
  confirmationStatus?: ConfirmationStatus | null;
  comments?: string | null;
  importId?: string | null;
  demoSample?: boolean;
}

export interface DispatchRecord extends BaseRecord {
  skuCode: string;
  quantity: number;
  unit?: string | null;
  dueAt?: string | null;
  priority?: 'High' | 'Normal' | string | null;
  channel?: string | null;
  source?: string | null;
  notes?: string | null;
  demoSample?: boolean;
}

export interface MaterialRecord extends BaseRecord {
  materialCode: string;
  quantity: number;
  unit: string;
  requiredDate?: string | null;
  /** Optional description, e.g. from an imported ingredient sheet. */
  description?: string | null;
  /** Set when the line came from an ingredient sheet import (ImportRecord.id). */
  importId?: string | null;
  /** File name or other source of the line. */
  source?: string | null;
}

export interface SnapshotLine {
  id?: string;
  materialCode: string;
  batch?: string;
  bestBefore?: string;
  quantity: number;
  unit: string;
  eligibility?: EligibilityStatus | string;
}

export interface SnapshotRecord {
  id: string;
  weekId?: string;
  revision?: number;
  modifiedAt?: string;
  modifiedBy?: string;
  countedAt: string;
  source: string;
  completenessStatus?: 'Unconfirmed' | 'Confirmed' | string;
  lines: SnapshotLine[];
  importedAt?: string;
  /** Set when the count came from a file import, e.g. "Stock count import". */
  importType?: string;
}

export interface ActualRecord {
  id: string;
  weekId: string;
  runId: string;
  actualQuantity: number;
  unit: 'bottles';
  actualFinish: string | null;
  source: string;
}

export interface ScheduleRun extends BaseRecord {
  department: Department;
  skuCode?: string | null;
  materialCode?: string | null;
  batchRef?: string | null;
  resourceId?: string | null;
  activityType?: string | null;
  inputQuantity?: number | null;
  outputQuantity?: number | null;
  unit?: string | null;
  requiredBy?: string | null;
  bbd?: string | null;
  asm?: string | null;
  linkedTo?: string | null;
  claim?: string | null;
  unitsPlanned?: number | null;
  juiceLitres?: number | null;
  ibcs?: number | null;
  quantityBottles?: number | null;
  bpm?: number | null;
  rateLph?: number | null;
  fillMl?: number | null;
  changeover?: number | null;
  changeOverride?: number | null;
  juiceAvailable?: string | null;
  dolavGroup?: string | null;
  baskets?: number | null;
  basketsPerCycle?: number | null;
  cycleSeconds?: number | null;
  exchangeSeconds?: number | null;
  cleanMinutes?: number | null;
  carryover?: number | null;
  orderRef?: string | null;
  channel?: string | null;
  cases?: number | null;
  pallets?: number | null;
  packRate?: number | null;
  dispatchAt?: string | null;
  eligibility?: EligibilityStatus | string | null;
  startAt?: string | null;
  finishAt?: string | null;
  runDate?: string | null;
  sequence?: number | null;
  autoSchedule?: boolean;
  prepRunId?: string | null;
  upstreamRunId?: string | null;
  carryFrom?: string | null;
  productionOperators?: number | null;
  leadOperators?: number | null;
  ibcLitres?: number | null;
  pressingDate?: string | null;
  planningWarning?: string | null;
  actualRecord?: ActualRecord | null;
  status?: RunStatus | null;
  notes?: string | null;
}

export interface OpeningRecord extends BaseRecord {
  itemCode: string;
  stage: Department;
  quantity: number;
  unit: string;
  batchRef?: string | null;
  availableAt?: string | null;
  eligibility?: EligibilityStatus | string | null;
}

export interface ImportRecord extends BaseRecord {
  type: string;
  sourceFilename: string;
  sheet: string;
  rowCount: number;
  importedAt: string;
  status: string;
}

export interface WeekSettingRecord extends BaseRecord {
  resourceId: string;
  department: Department;
  date?: string | null;
  availableHours?: number | null;
  downtimeHours?: number | null;
  source?: string | null;
}

export interface AuditEvent {
  recordId: string;
  oldValue: unknown;
  newValue: unknown;
  timestamp: string;
  reason?: string;
  day?: string;
  resourceId?: string;
  skuCode?: string;
}

export interface BottlingLineSetting {
  start: string;
  end: string;
  change: number | null;
  nonvegan: number | null;
  format: number | null;
  staff: number | null;
  lead: number | null;
  breaks: string;
}

export interface BottlingProductSetting {
  fillMl?: number | null;
  fillSource?: string;
  claim?: string | null;
  claimSource?: string;
  bbdDays?: number | null;
  bbdSource?: string;
}

export interface BottlingSettings {
  lines: Record<string, BottlingLineSetting>;
  rates: Record<string, number | null>;
  products: Record<string, BottlingProductSetting>;
  ibcLitres: number | null;
  bbdBase: BbdBase;
  validated?: boolean;
}

export interface BottlingShiftOverride {
  start: string;
  end: string;
  lead?: number | null;
}

export interface PressingLineSetting {
  start: string;
  end: string;
  change: number | null;
  nonvegan: number | null;
  staff: number | null;
  lead: number | null;
  breaks: string;
}

export interface PressingSettings {
  lines: Record<string, PressingLineSetting>;
  rates: Record<string, number | null>;
  ibcLitres: number | null;
  validated?: boolean;
}

export interface PressingShiftOverride {
  start: string;
  end: string;
  lead?: number | null;
}

export type HppTransferMode = 'each' | 'group' | 'run';
export type HppLoadMode = 'mixed' | 'run' | 'dolav';
export type HppOrderMode = 'manual' | 'fifo' | 'sku' | 'priority';
export type HppClaimKind = 'vegan' | 'nonvegan' | 'unknown';
export type HppSize = 60 | 250 | 420 | 750;

export interface HppPlannedBlock {
  day: number | null;
  type: 'break' | 'clean';
  start: number;
  end: number;
}

export interface HppShiftWindow {
  start: number;
  end: number;
  startupMin?: number;
  endCleanMin?: number;
}

export interface HppRunOverride {
  bpm?: number;
  priority?: number;
  kind?: HppClaimKind;
}

export interface HppConfigSnapshot {
  cap: Record<HppSize, number>;
  basket: Record<HppSize, number>;
  lag: number;
  group: number;
  transferMode: HppTransferMode;
  order: HppOrderMode;
  days: number[];
  shiftStart: number;
  shiftEnd: number;
  startupMin?: number;
  endCleanMin?: number;
  perCycle: number;
  pace: number;
  clean: number;
  loadMode: HppLoadMode;
  mixWait: number;
}

export interface HppWeekPlanState {
  sourceMode: 'shared' | 'paste';
  paste: string;
  settings: HppConfigSnapshot;
  shifts: [number, HppShiftWindow | null][];
  blocks: HppPlannedBlock[];
  overrides: [number, HppRunOverride][];
  prioritySkus: string[];
  selectedDay?: number | null;
  interval?: number;
}

export interface PlanningWeek {
  materialConfig?: MaterialConfig;
  deliveries?: Delivery[];
  prepTasks?: PrepTask[];
  prepCapacity?: Record<string,number>;
  id: string;
  mondayDate: string;
  status: WeekStatus;
  configurationRevisionId: string | null;
  manufacturing: ManufacturingRecord[];
  dispatch: DispatchRecord[];
  materials: MaterialRecord[];
  snapshots: SnapshotRecord[];
  runs: ScheduleRun[];
  opening: OpeningRecord[];
  imports: ImportRecord[];
  settings: WeekSettingRecord[];
  events: AuditEvent[];
  weekComments?: string;
  bottlingSettings?: BottlingSettings;
  bottlingShifts?: Record<string, Record<string, BottlingShiftOverride>>;
  bottlingClosedDays?: string[];
  pressingSettings?: PressingSettings;
  pressingShifts?: Record<string, Record<string, PressingShiftOverride>>;
  pressingClosedDays?: string[];
  hppPlan?: HppWeekPlanState;
}

export interface ConfigProduct {
  skuCode: string;
  description: string;
  nominalMl: number | null;
  active: boolean;
  provenance?: string;
  validationStatus?: ValidationStatus;
}

export interface ConfigResource {
  id: string;
  name: string;
  department: Department;
  active: boolean;
}

export type ConfigSettingKey =
  | 'bpm'
  | 'fillMl'
  | 'changeover'
  | 'basketsPerCycle'
  | 'cycleSeconds'
  | 'exchangeSeconds'
  | 'cleanMinutes'
  | 'packRate'
  | 'pressRate'
  | 'rfRate'
  | 'availableHours'
  | 'breakMinutes'
  | 'labour'
  | 'warningThreshold';

export interface ConfigValue {
  settingKey: ConfigSettingKey;
  resourceId: string;
  skuCode?: string | null;
  typedValue: number;
  unit: string;
  validationStatus: ValidationStatus;
  provenance: string;
}

export interface ConfigMapping {
  sourceType: 'WPV extract';
  skuHeader: string;
  quantityHeader: string;
}

export interface ConfigData {
  products: ConfigProduct[];
  resources: ConfigResource[];
  values: ConfigValue[];
  mappings: ConfigMapping[];
}

export interface ConfigRevision {
  id: string;
  schemaVersion: number;
  parentId: string | null;
  createdAt: string;
  createdBy: string;
  reason: string;
  restoreId?: string | null;
  data: ConfigData;
}

export interface ConfigurationStore {
  activeId: string | null;
  revisions: ConfigRevision[];
}

export interface PlanningDatabase {
  materialConfig?: MaterialConfig;
  version: number;
  weeks: PlanningWeek[];
  active: string | null;
  settings: WeekSettingRecord[];
  configuration: ConfigurationStore;
  bottlingDefaults?: BottlingSettings;
  pressingDefaults?: PressingSettings;
}

export interface WpvRow {
  skuCode: string;
  quantityBottles: number;
}

export interface WpvPreview {
  out: WpvRow[];
  warnings: string[];
}

export interface DemandGridRowInput {
  skuCode: string;
  quantityBottles: string | number | null;
  dispatchQuantity?: string | number | null;
  dueAt?: string | null;
  priority?: boolean;
  channel?: string | null;
  confirmationStatus?: ConfirmationStatus;
  comments?: string;
}

export interface SimpleDemandRowInput {
  skuCode: string;
  quantityBottles: string | number | null;
  day: string;
  preserveDispatch: boolean;
  confirmationStatus: ConfirmationStatus;
  comments: string;
}

export interface BottlingBalanceItem {
  skuCode: string;
  requirement: ManufacturingRecord | undefined;
  planned: number | null;
  produced: number;
  futurePlanned: number | null;
  remaining: number | null;
}

export interface PressingBalanceItem {
  skuCode: string;
  requirement: ManufacturingRecord | undefined;
  fillMl: number | null;
  requiredLitres: number | null;
  pressPlanned: number | null;
  pressProduced: number;
  pressFuturePlanned: number | null;
  pressRemaining: number | null;
  cutPlanned: number | null;
  cutProduced: number;
  cutFuturePlanned: number | null;
  cutRemaining: number | null;
}

export interface DispatchReviewItem extends DispatchRecord {
  cutoff: string | null;
  required?: number;
  covered?: number;
  short?: number;
  state: 'unknown' | 'covered' | 'short';
  margin?: number | null;
  completion?: string | null;
}

export interface BottlingSplit {
  achievable: number;
  remaining: number;
}

export interface FieldSpec {
  key: string;
  label: string;
  type: string;
}
