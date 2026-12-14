import { DEPARTMENTS } from '../data/references';
import type {
  ConfigData,
  ConfigRevision,
  ConfigSettingKey,
  Department,
  PlanningDatabase,
  PlanningWeek,
  ScheduleRun,
} from './types';
import { clone, plainText, uid } from './utils';

export const CONFIG_SCHEMA: Record<
  ConfigSettingKey,
  [Department | '*', string, number, number]
> = {
  bpm: ['Bottling', 'bottles/min', 0.001, 10000],
  fillMl: ['Bottling', 'ml', 0.001, 100000],
  changeover: ['Bottling', 'min', 0, 1440],
  basketsPerCycle: ['HPP', 'baskets/cycle', 1, 100],
  cycleSeconds: ['HPP', 's', 1, 86400],
  exchangeSeconds: ['HPP', 's', 0, 86400],
  cleanMinutes: ['HPP', 'min', 0, 1440],
  packRate: ['Fulfilment', 'bottles/hour', 1, 1000000],
  pressRate: ['Prep', 'litres/hour', 1, 1000000],
  rfRate: ['Pre-prep', 'kg/hour', 1, 1000000],
  availableHours: ['*', 'h', 0, 24],
  breakMinutes: ['*', 'min', 0, 1440],
  labour: ['*', 'people', 0, 1000],
  warningThreshold: ['*', '%', 0, 100],
};

export function emptyConfig(): ConfigData {
  return { products: [], resources: [], values: [], mappings: [] };
}

export function validateConfig(c: ConfigData): ConfigData {
  if (!c || Object.keys(c).some((k) => !['products', 'resources', 'values', 'mappings'].includes(k))) {
    throw Error('Unsupported configuration');
  }
  for (const k of ['products', 'resources', 'values', 'mappings'] as const) {
    if (!Array.isArray(c[k])) throw Error('Missing ' + k);
  }
  const unique = <T>(arr: T[], key: (item: T) => string) => {
    const s = new Set<string>();
    for (const r of arr) {
      const v = key(r);
      if (s.has(v)) throw Error('Duplicate ' + v);
      s.add(v);
    }
  };
  unique(c.products, (r) => r.skuCode);
  unique(c.resources, (r) => r.id);
  unique(c.values, (r) => [r.settingKey, r.resourceId, r.skuCode].join('|'));
  unique(c.mappings, (r) => r.sourceType);

  for (const p of c.products) {
    if (
      !plainText(p.skuCode) ||
      !plainText(p.description) ||
      typeof p.active !== 'boolean' ||
      (p.nominalMl != null && (!Number.isFinite(p.nominalMl) || p.nominalMl <= 0))
    ) {
      throw Error('Invalid product');
    }
  }
  for (const r of c.resources) {
    if (
      !plainText(r.id) ||
      !plainText(r.name) ||
      !DEPARTMENTS.includes(r.department) ||
      typeof r.active !== 'boolean'
    ) {
      throw Error('Invalid resource');
    }
  }
  for (const v of c.values) {
    const s = CONFIG_SCHEMA[v.settingKey];
    const r = c.resources.find((x) => x.id === v.resourceId);
    if (
      !s ||
      !r ||
      (s[0] !== '*' && s[0] !== r.department) ||
      v.unit !== s[1] ||
      !Number.isFinite(v.typedValue) ||
      v.typedValue < s[2] ||
      v.typedValue > s[3] ||
      (['basketsPerCycle', 'labour'].includes(v.settingKey) && !Number.isInteger(v.typedValue)) ||
      !['Unvalidated', 'Validated'].includes(v.validationStatus) ||
      !plainText(v.provenance) ||
      (v.skuCode && !c.products.some((p) => p.skuCode === v.skuCode))
    ) {
      throw Error('Invalid setting ' + v.settingKey);
    }
  }
  for (const m of c.mappings) {
    if (
      m.sourceType !== 'WPV extract' ||
      !plainText(m.skuHeader) ||
      !plainText(m.quantityHeader) ||
      m.skuHeader.toLowerCase() === m.quantityHeader.toLowerCase()
    ) {
      throw Error('Invalid import mapping');
    }
  }
  return c;
}

export function currentConfig(db: PlanningDatabase): ConfigData {
  return db.configuration.revisions.find((r) => r.id === db.configuration.activeId)?.data || emptyConfig();
}

export function applyConfig(
  db: PlanningDatabase,
  data: ConfigData,
  reason: string,
  actor: string,
  restoreId: string | null = null
): ConfigRevision {
  validateConfig(data);
  if (!plainText(reason) || !plainText(actor)) throw Error('Actor and reason required');
  const old = currentConfig(db);
  for (const p of old.products) {
    if (!data.products.some((x) => x.skuCode === p.skuCode)) {
      throw Error('Retire products instead of deleting');
    }
  }
  for (const r of old.resources) {
    if (!data.resources.some((x) => x.id === r.id)) {
      throw Error('Retire resources instead of deleting');
    }
  }
  const rev: ConfigRevision = {
    id: uid(),
    schemaVersion: 1,
    parentId: db.configuration.activeId,
    createdAt: new Date().toISOString(),
    createdBy: actor,
    reason,
    restoreId,
    data: clone(data),
  };
  db.configuration.revisions.push(rev);
  db.configuration.activeId = rev.id;
  return rev;
}

export function restoreConfig(
  db: PlanningDatabase,
  id: string,
  reason: string,
  actor: string
): ConfigRevision {
  const prior = db.configuration.revisions.find((r) => r.id === id);
  if (!prior) throw Error('Revision not found');
  const data = clone(prior.data);
  const now = currentConfig(db);
  for (const p of now.products) {
    if (!data.products.some((x) => x.skuCode === p.skuCode)) data.products.push({ ...p, active: false });
  }
  for (const r of now.resources) {
    if (!data.resources.some((x) => x.id === r.id)) data.resources.push({ ...r, active: false });
  }
  return applyConfig(db, data, reason, actor, id);
}

export function configForWeek(db: PlanningDatabase, w: Pick<PlanningWeek, 'configurationRevisionId'>): ConfigData {
  return (
    db.configuration.revisions.find((r) => r.id === w.configurationRevisionId)?.data || emptyConfig()
  );
}

const RUN_DEFAULT_KEYS = [
  'bpm',
  'fillMl',
  'changeover',
  'basketsPerCycle',
  'cycleSeconds',
  'exchangeSeconds',
  'cleanMinutes',
  'packRate',
] as const;

export function defaultsForRun(
  db: PlanningDatabase,
  w: Pick<PlanningWeek, 'configurationRevisionId'>,
  r: ScheduleRun
): ScheduleRun {
  const c = configForWeek(db, w);
  const resource = c.resources.find((x) => x.id === r.resourceId);
  if (
    !resource?.active ||
    resource.department !== r.department ||
    c.products.some((p) => p.skuCode === r.skuCode && !p.active)
  ) {
    return r;
  }
  const result: ScheduleRun = { ...r };
  const matching = c.values
    .filter(
      (v) =>
        v.resourceId === r.resourceId &&
        v.validationStatus === 'Validated' &&
        (!v.skuCode || v.skuCode === r.skuCode)
    )
    .sort((a, b) => Number(!!a.skuCode) - Number(!!b.skuCode));

  for (const v of matching) {
    if (
      (RUN_DEFAULT_KEYS as readonly string[]).includes(v.settingKey) &&
      (r as unknown as Record<string, unknown>)[v.settingKey] == null
    ) {
      (result as unknown as Record<string, unknown>)[v.settingKey] = v.typedValue;
    }
  }
  return result;
}

export function migrate(d: PlanningDatabase): PlanningDatabase {
  if (d?.version === 1) {
    const next = clone(d);
    next.version = 2;
    next.configuration = { activeId: null, revisions: [] };
    for (const w of next.weeks) w.configurationRevisionId = null;
    return next;
  }
  return d;
}

export function validateConfigurationStore(d: PlanningDatabase): PlanningDatabase {
  const c = d.configuration;
  if (!c || !Array.isArray(c.revisions)) throw Error('Missing configuration history');
  const ids = new Set<string>();
  for (const r of c.revisions) {
    if (
      !r.id ||
      ids.has(r.id) ||
      r.schemaVersion !== 1 ||
      !plainText(r.createdBy) ||
      !plainText(r.reason) ||
      (r.parentId !== null && !ids.has(r.parentId)) ||
      (r.restoreId != null && !ids.has(r.restoreId))
    ) {
      throw Error('Invalid configuration revision');
    }
    validateConfig(r.data);
    ids.add(r.id);
  }
  if (c.activeId !== null && !ids.has(c.activeId)) throw Error('Invalid active configuration');
  for (const w of d.weeks) {
    if (w.configurationRevisionId !== null && !ids.has(w.configurationRevisionId)) {
      throw Error('Invalid week configuration reference');
    }
  }
  return d;
}
