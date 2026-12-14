import { blank, validateBackup } from '../domain/planner';
import type { PlanningDatabase } from '../domain/types';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface PlanningRepository {
  key: string;
  load(): PlanningDatabase;
  save(db: PlanningDatabase): void;
}

export function makeLocalRepository(
  storage: StorageLike,
  key: string = 'ttc-planning-rebuild-01'
): PlanningRepository {
  return {
    key,
    load(): PlanningDatabase {
      const s = storage.getItem(key);
      return s ? validateBackup(JSON.parse(s) as PlanningDatabase) : blank();
    },
    save(db: PlanningDatabase): void {
      const checked = validateBackup(db);
      storage.setItem(key, JSON.stringify(checked));
    },
  };
}

export function selectPlanningStorage(): { storage: StorageLike; temporary: boolean } {
  try {
    const s = globalThis.localStorage;
    const probe = 'ttc-planning-storage-probe';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return { storage: s, temporary: false };
  } catch {
    const data = new Map<string, string>();
    return {
      storage: {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => {
          data.set(k, v);
        },
      },
      temporary: true,
    };
  }
}

export const planningStorage = selectPlanningStorage();
export const repository = makeLocalRepository(planningStorage.storage);

// Future shared-storage contract. Implementations must enforce revision checks atomically.
// The existing local repository remains the active adapter until multi-user storage is tested.
export interface AsyncWeekRepository {
  listWeeks(): Promise<Array<{id:string; mondayDate:string; revision:string}>>;
  loadWeek(id:string): Promise<{week:import('../domain/types').PlanningWeek; revision:string}|null>;
  saveWeek(week:import('../domain/types').PlanningWeek, expectedRevision:string|null): Promise<{revision:string}>;
}
