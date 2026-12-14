import { IntegrationFoundations } from './modules/IntegrationFoundations';
import React, { useMemo, useRef, useState } from 'react';
import {
  ConfirmModal,
  PromptModal,
  type ConfirmDialogState,
  type PromptDialogState,
} from './components/ModalDialog';
import { Panel } from './components/Shared';
import { planningStorage, repository } from './data/repository';
import { DEPARTMENTS, WORKBOOK_REFERENCE } from './data/references';
import { botRecalculate } from './domain/bottling';
import { calendarWeeks, currentMonday, mondayOf, shiftWeek } from './domain/calendar';
import { applyConfig, defaultsForRun } from './domain/configuration';
import { buildHypotheticalWeek } from './domain/hypotheticalWeek';
import { blank, draftForDate, record } from './domain/planner';
import type {
  BottlingSettings as BottlingSettingsModel,
  Department,
  PageId,
  PlanningDatabase,
  PlanningWeek,
  PressingSettings as PressingSettingsModel,
  ScheduleRun,
  SnapshotLine,
} from './domain/types';
import { clone, formatJulianBatch, validDate } from './domain/utils';
import { Bottling, type BottlingHandle } from './modules/Bottling';
import { BottlingSettings } from './modules/BottlingSettings';
import { Dashboard } from './modules/Dashboard';
import { DepartmentPlanner } from './modules/DepartmentPlanner';
import { GoodsMaterials, PrePrepMaterials, MaterialSettings } from './modules/Materials';
import { GoodsIn, Workflow } from './modules/Foundations';
import { HppPlanner } from './modules/HppPlanner';
import { ConfigurationPage, SettingsPage, WeekHistoryPage } from './modules/Operations';
import { Pressing, type PressingHandle } from './modules/Pressing';
import { PressingSettings } from './modules/PressingSettings';
import { SupplyChain, type SupplyChainHandle } from './modules/SupplyChain';

const NAV_ITEMS: PageId[] = [
  'Dashboard',
  'Workflow',
  'Production Requirements',
  'Goods-In',
  ...DEPARTMENTS,
  'Settings',
  'Configuration',
  'Week history',
];

const NAV_LABELS: Partial<Record<PageId, string>> = {
  Dashboard: 'Master Dashboard',
  Workflow: 'Workflow & Handovers',
  'Production Requirements': 'Production Requirements',
  'Goods-In': 'Goods-In',
  Prep: 'Pressing',
  'Week history': 'Journey & History',
  Settings: 'Settings & Backup',
  Configuration: 'Configuration',
};

const NAV_SYMBOLS: Partial<Record<PageId, string>> = {
  Dashboard: '▦',
  Workflow: '⇄',
  'Production Requirements': '▤',
  'Goods-In': '❐',
  'Pre-prep': '✳',
  Prep: '◈',
  Bottling: '▱',
  HPP: '↕',
  Fulfilment: '▣',
  'Week history': '⌁',
  Settings: '☷',
  Configuration: '⚙',
};

const TITLES: Record<PageId, string> = {
  Dashboard: 'Production overview',
  Workflow: 'Cross-department workflow & handovers',
  'Production Requirements': 'Supply Chain • Weekly Requirements',
  'Goods-In': 'Goods-In stock snapshots & material review',
  'Pre-prep': 'Material readiness & pre-preparation',
  Prep: 'Pressing & cutting plan',
  'Pressing settings': 'Pressing settings',
  Bottling: 'Bottling line plan',
  'Bottling settings': 'Bottling settings',
  HPP: 'HPP workload & sequence',
  Fulfilment: 'Retail packing & e-commerce availability',
  Settings: 'Operational settings',
  Configuration: 'Configuration & administration',
  'Week history': 'Weekly plan history',
};

function initDatabase(): {
  db: PlanningDatabase;
  storageBlocked: boolean;
  loadError: string | null;
} {
  try {
    const loaded = repository.load();
    if (!loaded.configuration.revisions.length && !loaded.weeks.length) {
      applyConfig(
        loaded,
        WORKBOOK_REFERENCE,
        'Initial workbook planning reference; activity and rates unvalidated',
        'Release seed'
      );
    }
    if (!loaded.weeks.length) {
      repository.save(loaded);
    }
    return { db: loaded, storageBlocked: false, loadError: null };
  } catch (err) {
    return {
      db: blank(),
      storageBlocked: true,
      loadError: err instanceof Error ? err.message : String(err),
    };
  }
}

export default function App() {
  const initial = useMemo(() => initDatabase(), []);
  const [db, setDb] = useState<PlanningDatabase>(() => {
    const d = initial.db;
    const cm = currentMonday();
    d.active = d.weeks.find((w) => w.mondayDate === cm)?.id || null;
    return d;
  });
  const [storageBlocked, setStorageBlocked] = useState<boolean>(initial.storageBlocked);
  const [storageLabel, setStorageLabel] = useState<string>(
    planningStorage.temporary
      ? 'TEMPORARY SESSION — export backup before closing'
      : 'Local demo'
  );

  const [selectedDate, setSelectedDate] = useState<string>(() => currentMonday());
  const [showHistory, setShowHistory] = useState<boolean>(false);
  const [jumpDate, setJumpDate] = useState<string>(() => currentMonday());
  const [page, setPage] = useState<PageId>('Dashboard');
  const [weekDirty, setWeekDirty] = useState<boolean>(false);

  const [bottlingViewMode, setBottlingViewMode] = useState<'plan' | 'timeline'>('plan');
  const [bottlingActiveDay, setBottlingActiveDay] = useState<string>(() => currentMonday());
  const [pressingViewMode, setPressingViewMode] = useState<'plan' | 'timeline'>('plan');
  const [pressingActiveDay, setPressingActiveDay] = useState<string>(() => currentMonday());

  const [confirmState, setConfirmState] = useState<ConfirmDialogState | null>(null);
  const [promptState, setPromptState] = useState<PromptDialogState | null>(null);

  const supplyRef = useRef<SupplyChainHandle>(null);
  const bottlingRef = useRef<BottlingHandle>(null);
  const pressingRef = useRef<PressingHandle>(null);

  const notify = (title: string, message: string) => {
    setConfirmState({
      title,
      message,
      choices: [{ label: 'OK', primary: true }],
    });
  };

  // Current week (either stored in db.weeks or a fresh draft derived from selectedDate)
  const storedWeek = db.weeks.find((w) => w.mondayDate === selectedDate);
  const activeWeek: PlanningWeek = useMemo(() => {
    return storedWeek || draftForDate(db, selectedDate);
  }, [storedWeek, db, selectedDate]);

  const persistDatabase = (nextDb: PlanningDatabase, blockedOverride?: boolean) => {
    try {
      const blocked = blockedOverride ?? storageBlocked;
      if (blocked) {
        throw Error('Storage is protected after failed load; restore a valid backup first');
      }
      repository.save(nextDb);
      setDb(nextDb);
      setWeekDirty(false);
      setStorageLabel(
        planningStorage.temporary
          ? 'TEMPORARY SESSION — export backup before closing'
          : 'Saved locally'
      );
    } catch (err) {
      setStorageLabel('NOT SAVED — export backup');
      notify('Save warning', err instanceof Error ? err.message : String(err));
    }
  };

  const commitWeek = (
    nextWeek: PlanningWeek,
    extraDefaults?: BottlingSettingsModel,
    extraPressingDefaults?: PressingSettingsModel
  ) => {
    const nextDb = clone(db);
    if (!nextWeek.materialConfig) nextWeek = {...nextWeek, materialConfig: clone(db.materialConfig ?? {materials:[],recipes:[]})};
    if (extraDefaults) {
      nextDb.bottlingDefaults = extraDefaults;
    }
    if (extraPressingDefaults) {
      nextDb.pressingDefaults = extraPressingDefaults;
    }
    const idx = nextDb.weeks.findIndex((x) => x.mondayDate === nextWeek.mondayDate);
    if (idx >= 0) {
      nextDb.weeks[idx] = nextWeek;
    } else {
      nextDb.weeks.push(nextWeek);
    }
    nextDb.active = nextWeek.id;
    persistDatabase(nextDb);
  };

  const navigateTo = (targetPage: PageId) => {
    if (page === 'Production Requirements' && weekDirty && targetPage !== page) {
      setConfirmState({
        title: 'Discard unsaved requirements?',
        message: 'Save your requirements before leaving, or discard the changes.',
        choices: [
          { label: 'Stay here' },
          {
            label: 'Discard and continue',
            primary: true,
            onClick: () => {
              setWeekDirty(false);
              setPage(targetPage);
            },
          },
        ],
      });
      return;
    }
    setPage(targetPage);
  };

  const switchWeek = (date: string) => {
    if (date === selectedDate) return;
    const applySwitch = () => {
      setSelectedDate(date);
      setJumpDate(date);
      setWeekDirty(false);
      setDb((prev) => ({
        ...prev,
        active: prev.weeks.find((w) => w.mondayDate === date)?.id || null,
      }));
    };

    if (weekDirty) {
      setConfirmState({
        title: 'Discard unsaved changes?',
        message: 'Discard unsaved changes and switch week?',
        choices: [
          { label: 'Cancel' },
          {
            label: 'Discard and switch',
            primary: true,
            onClick: applySwitch,
          },
        ],
      });
      return;
    }
    applySwitch();
  };

  const handleStoreRecord = (
    key: 'manufacturing' | 'dispatch' | 'materials' | 'opening' | 'settings' | 'runs',
    raw: Record<string, string | number | null>,
    editingId?: string
  ) => {
    try {
      const nextWeek = clone(activeWeek);
      const old = editingId
        ? (nextWeek[key] as { id: string }[]).find((x) => x.id === editingId) || null
        : null;
      let o: Record<string, unknown> = old ? { ...old, ...raw } : { ...raw };

      if (key === 'manufacturing') {
        if (!o.skuCode || o.quantityBottles == null || !Number.isInteger(o.quantityBottles)) {
          throw Error('SKU and whole bottle quantity required');
        }
        o.skuCode = String(o.skuCode).toUpperCase();
        if (
          nextWeek.manufacturing.some(
            (r) => r.skuCode === o.skuCode && r.id !== (old as { id?: string } | null)?.id
          )
        ) {
          throw Error('SKU already exists');
        }
      }
      if (key === 'dispatch' && (!o.skuCode || o.quantity == null || !Number.isInteger(o.quantity))) {
        throw Error('SKU and whole bottle quantity required');
      }
      if (key === 'runs') {
        o.department = page as Department;
        if (!o.skuCode && !o.materialCode) throw Error('SKU or material required');
        if (o.startAt && o.finishAt && String(o.finishAt) < String(o.startAt)) {
          throw Error('Finish precedes start');
        }
      }
      if (key === 'materials' && (!o.materialCode || o.quantity == null || !o.unit)) {
        throw Error('Material, quantity and unit required');
      }
      if (key === 'opening' && (!o.itemCode || o.quantity == null || !o.unit)) {
        throw Error('Item, quantity and unit required');
      }
      if (key === 'settings' && (!o.resourceId || !o.department)) {
        throw Error('Resource and department required');
      }
      if (o.skuCode) {
        o.skuCode = String(o.skuCode).toUpperCase();
      }
      if (key === 'runs' && o.department === 'Prep') {
        const pressDate = String(o.startAt || o.runDate || '').slice(0, 10);
        if (!o.runDate && validDate(pressDate)) {
          o.runDate = pressDate;
        }
        const autoBatch = formatJulianBatch(String(o.skuCode || ''), pressDate);
        const oldRun = old as ScheduleRun | null;
        const oldAuto = oldRun
          ? formatJulianBatch(oldRun.skuCode, oldRun.startAt || oldRun.runDate)
          : null;
        if (autoBatch) {
          if (!o.batchRef) {
            o.batchRef = autoBatch;
          } else if (
            oldRun &&
            oldAuto &&
            oldRun.batchRef === oldAuto &&
            String(raw.batchRef || '') === String(oldRun.batchRef || '')
          ) {
            o.batchRef = autoBatch;
          }
        }
      }
      if (key === 'runs' && page !== 'Bottling') {
        o = defaultsForRun(db, nextWeek, o as unknown as ScheduleRun) as unknown as Record<
          string,
          unknown
        >;
      }

      const saved = record(nextWeek, o, old as { id?: string; revision?: number } | null);
      if (old) {
        (nextWeek[key] as { id: string }[]) = (nextWeek[key] as { id: string }[]).map((x) =>
          x.id === old.id ? (saved as { id: string }) : x
        );
      } else {
        (nextWeek[key] as unknown[]).push(saved);
      }
      nextWeek.events.push({
        recordId: saved.id,
        oldValue: old,
        newValue: saved,
        timestamp: saved.modifiedAt,
      });
      if (key === 'runs' && (page === 'Bottling' || page === 'Prep')) {
        botRecalculate(db, nextWeek);
      }
      commitWeek(nextWeek);
    } catch (err) {
      notify('Validation error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteRecord = (
    key: 'manufacturing' | 'dispatch' | 'materials' | 'opening' | 'settings' | 'runs',
    id: string
  ) => {
    const old = (activeWeek[key] as { id: string; department?: string }[]).find(
      (r) => r.id === id
    );
    if (!old) return;
    setConfirmState({
      title: 'Delete record?',
      message: 'Delete this record?',
      choices: [
        { label: 'Cancel' },
        {
          label: 'Delete',
          primary: true,
          onClick: () => {
            const nextWeek = clone(activeWeek);
            (nextWeek[key] as { id: string }[]) = (nextWeek[key] as { id: string }[]).filter(
              (r) => r.id !== id
            );
            nextWeek.events.push({
              recordId: id,
              oldValue: old,
              newValue: null,
              timestamp: new Date().toISOString(),
            });
            if (key === 'runs' && (old.department === 'Bottling' || old.department === 'Prep')) {
              botRecalculate(db, nextWeek);
            }
            commitWeek(nextWeek);
          },
        },
      ],
    });
  };

  const handleAdoptLatestConfig = () => {
    setConfirmState({
      title: 'Use latest product configuration?',
      message: 'Use latest configuration for this draft week?',
      choices: [
        { label: 'Cancel' },
        {
          label: 'Adopt configuration',
          primary: true,
          onClick: () => {
            try {
              if (activeWeek.status !== 'Draft') {
                throw Error('Only draft weeks can change configuration.');
              }
              const nextWeek = clone(activeWeek);
              const prior = nextWeek.configurationRevisionId;
              nextWeek.configurationRevisionId = db.configuration.activeId;
              nextWeek.events.push({
                recordId: nextWeek.id,
                oldValue: prior,
                newValue: nextWeek.configurationRevisionId,
                reason: 'Adopt latest configuration',
                timestamp: new Date().toISOString(),
              });
              commitWeek(nextWeek);
            } catch (err) {
              notify('Error', err instanceof Error ? err.message : String(err));
            }
          },
        },
      ],
    });
  };

  const handleSaveSnapshot = ({
    countedAt,
    source,
    completenessStatus,
    lines,
  }: {
    countedAt: string;
    source: string;
    completenessStatus: string;
    lines: SnapshotLine[];
  }) => {
    const nextWeek = clone(activeWeek);
    const saved = record(nextWeek, {
      countedAt,
      source,
      completenessStatus,
      lines,
      importedAt: new Date().toISOString(),
    });
    nextWeek.snapshots.push(saved);
    nextWeek.events.push({
      recordId: saved.id,
      oldValue: null,
      newValue: saved,
      timestamp: saved.modifiedAt,
    });
    commitWeek(nextWeek);
  };

  const handleLoadHypotheticalWeek = () => {
    const hasExistingData =
      activeWeek.manufacturing.length > 0 ||
      activeWeek.runs.length > 0 ||
      activeWeek.snapshots.length > 0 ||
      activeWeek.dispatch.length > 0;
    const applySample = () => {
      try {
        const nextWeek = buildHypotheticalWeek(db, selectedDate, storedWeek?.id);
        commitWeek(nextWeek);
      } catch (err) {
        notify('Hypothetical week error', err instanceof Error ? err.message : String(err));
      }
    };
    if (!hasExistingData) {
      applySample();
      return;
    }
    setConfirmState({
      title: 'Load hypothetical week?',
      message: `Replace existing plans in WC ${selectedDate} with a full sample week (151,500 bottles across all departments)?`,
      choices: [
        { label: 'Cancel' },
        { label: 'Load sample week', primary: true, onClick: applySample },
      ],
    });
  };

  const current = currentMonday();
  const weekOptions = calendarWeeks(db, current, selectedDate, showHistory);

  const showWeekCommentsBanner =
    Boolean(activeWeek.weekComments) &&
    page !== 'Production Requirements' &&
    !['Configuration', 'Week history', 'Settings'].includes(page);

  return (
    <>
      <header>
        <div className="brand">
          <span className="mark" aria-hidden="true">
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 20C6 20 4 15 4 10c5 0 8 4 8 10Zm0 0c6 0 8-5 8-10-5 0-8 4-8 10ZM12 14C8 10 10 6 12 3c2 3 4 7 0 11Z" />
            </svg>
          </span>
          <div>
            <strong>The Turmeric Co.</strong>
            <small>Production Planning</small>
          </div>
        </div>

        <div className="toolbar">
          <span className="week-label">PLANNING WEEK</span>
          <select
            id="weeks"
            aria-label="Select week"
            value={selectedDate}
            onChange={(e) => switchWeek(e.target.value)}
          >
            {weekOptions.map((date) => {
              const item = db.weeks.find((x) => x.mondayDate === date);
              const label = new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
                timeZone: 'UTC',
              });
              return (
                <option key={date} value={date}>
                  {`WC ${label}${date === current ? ' · Current week' : ''} · ${
                    item?.status || 'Not started'
                  }`}
                </option>
              );
            })}
          </select>

          <div className="week-nav">
            <button
              type="button"
              aria-label="Previous week"
              onClick={() => switchWeek(shiftWeek(selectedDate, -1))}
            >
              ‹
            </button>
            <button type="button" onClick={() => switchWeek(currentMonday())}>
              Today
            </button>
            <button
              type="button"
              aria-label="Next week"
              onClick={() => switchWeek(shiftWeek(selectedDate, 1))}
            >
              ›
            </button>
          </div>

          <details className="week-create">
            <summary>Calendar &amp; history</summary>
            <label className="history-check">
              <input
                type="checkbox"
                checked={showHistory}
                onChange={(e) => setShowHistory(e.target.checked)}
              />{' '}
              Show previous plans
            </label>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                try {
                  switchWeek(mondayOf(jumpDate));
                } catch (err) {
                  notify('Invalid date', err instanceof Error ? err.message : String(err));
                }
              }}
            >
              <input
                type="date"
                aria-label="Jump to week"
                required
                value={jumpDate}
                onChange={(e) => setJumpDate(e.target.value)}
              />
              <button type="submit">Go to week</button>
            </form>
          </details>

          <div id="weekInfo">
            {`${storedWeek ? activeWeek.status : 'Not started'} · Europe/London`}
          </div>
          <span id="saved">{storageLabel}</span>
        </div>

        <nav id="nav">
          {NAV_ITEMS.map((p) => (
            <React.Fragment key={p}>
              {p === 'Goods-In' ? <div className="nav-label">DEPARTMENT PLANNERS</div> : null}
              {p === 'Settings' ? <div className="nav-label">OPERATIONS</div> : null}
              <button
                type="button"
                aria-label={p}
                className={
                  p === page ||
                  (p === 'Bottling' && page === 'Bottling settings') ||
                  (p === 'Prep' && page === 'Pressing settings')
                    ? 'active'
                    : undefined
                }
                onClick={() => navigateTo(p)}
              >
                <span className="nav-icon">{NAV_SYMBOLS[p] || ''}</span>
                {NAV_LABELS[p] || p}
              </button>
            </React.Fragment>
          ))}
        </nav>

        <div className="sidebar-footer">Local browser demo · V0.4.5</div>
      </header>

      <div className="layout">
        <main>
          {initial.loadError ? (
            <div className="entry warn" role="alert">
              Storage unavailable: {initial.loadError}. Export or restore a valid backup before
              saving.
            </div>
          ) : null}

          <div className="page-heading">
            <div>
              <h1 id="heading">{TITLES[page]}</h1>
              <p id="sub">
                {page === 'Production Requirements'
                  ? 'Enter weekly bottles required per SKU, then add collection dates only where a SKU must go out on a specific day.'
                  : `Week commencing ${activeWeek.mondayDate} · ${activeWeek.status} · local demonstration`}
              </p>
            </div>
            <div id="pageActions">
              {page === 'Dashboard' ? (
                <button type="button" onClick={handleLoadHypotheticalWeek}>
                  Load hypothetical week
                </button>
              ) : page === 'Production Requirements' ? (
                <>
                  <button type="button" onClick={() => supplyRef.current?.togglePaste()}>
                    Paste from WPV
                  </button>{' '}
                  <button
                    type="button"
                    className="primary"
                    onClick={() => supplyRef.current?.saveRequirements()}
                  >
                    Save requirements
                  </button>
                </>
              ) : page === 'Bottling' && bottlingViewMode === 'plan' ? (
                <>
                  <button type="button" onClick={() => setPage('Bottling settings')}>
                    Bottling settings
                  </button>{' '}
                  <button type="button" onClick={() => bottlingRef.current?.recalculatePlan()}>
                    Recalculate plan
                  </button>{' '}
                  <button
                    type="button"
                    className="primary"
                    onClick={() => bottlingRef.current?.openNewRunForDay(bottlingActiveDay)}
                  >
                    + Plan bottling run
                  </button>
                </>
              ) : page === 'Prep' && pressingViewMode === 'plan' ? (
                <>
                  <button type="button" onClick={() => setPage('Pressing settings')}>
                    Pressing settings
                  </button>{' '}
                  <button type="button" onClick={() => pressingRef.current?.recalculatePlan()}>
                    Recalculate plan
                  </button>{' '}
                  <button
                    type="button"
                    className="primary"
                    onClick={() => pressingRef.current?.openNewRunForDay(pressingActiveDay)}
                  >
                    + Plan pressing run
                  </button>
                </>
              ) : null}
            </div>
          </div>

          <div id="content">
            {showWeekCommentsBanner ? (
              <Panel title="Week comments">
                <p className="week-note">{activeWeek.weekComments}</p>
              </Panel>
            ) : null}

            {page === 'Dashboard' ? (
              <Dashboard
                week={activeWeek}
                onNavigate={navigateTo}
                onLoadHypothetical={handleLoadHypotheticalWeek}
              />
            ) : null}

            {page === 'Workflow' ? (
              <Workflow week={activeWeek} onNavigate={navigateTo} />
            ) : null}

            {page === 'Goods-In' ? (
              <>
              <GoodsMaterials key={activeWeek.id} db={db} week={activeWeek} onSave={commitWeek} onSaveDb={persistDatabase}/>
              <GoodsIn
                week={activeWeek}
                onSaveSnapshot={handleSaveSnapshot}
                onNavigate={navigateTo}
                onConfirm={(d) => setConfirmState(d)}
                onNotify={notify}
              />
              </>
            ) : null}

            {page === 'Production Requirements' ? (
              <SupplyChain
                ref={supplyRef}
                db={db}
                week={activeWeek}
                storageLabel={storageLabel}
                onDirtyChange={setWeekDirty}
                onSaveWeek={(nextWeek) => commitWeek(nextWeek)}
                onStoreRecord={(key, o, editingId) => handleStoreRecord(key, o, editingId)}
                onDeleteRecord={(key, id) => handleDeleteRecord(key, id)}
                onAdoptLatestConfig={handleAdoptLatestConfig}
                onNotify={notify}
              />
            ) : null}

            {page === 'Bottling' ? (
              <Bottling
                ref={bottlingRef}
                db={db}
                week={activeWeek}
                storageLabel={storageLabel}
                temporaryStorage={planningStorage.temporary}
                onSaveWeek={(nextWeek) => commitWeek(nextWeek)}
                onOpenSettings={() => setPage('Bottling settings')}
                onConfirm={(d) => setConfirmState(d)}
                onViewModeChange={setBottlingViewMode}
                onPlanDayChange={setBottlingActiveDay}
              />
            ) : null}

            {page === 'Bottling settings' ? (
              <BottlingSettings
                db={db}
                week={activeWeek}
                onBack={() => setPage('Bottling')}
                onSave={(nextWeek, nextDefaults) => commitWeek(nextWeek, nextDefaults)}
                onNotify={notify}
              />
            ) : null}

            {page === 'HPP' ? (
              <HppPlanner
                db={db}
                week={activeWeek}
                onSaveWeek={(nextWeek) => commitWeek(nextWeek)}
                onStoreRecord={(key, o, editingId) => handleStoreRecord(key, o, editingId)}
                onDeleteRecord={(key, id) => handleDeleteRecord(key, id)}
                onNavigate={navigateTo}
                onConfirm={(d) => setConfirmState(d)}
                onNotify={notify}
              />
            ) : null}

            {page === 'Prep' ? (
              <Pressing
                ref={pressingRef}
                db={db}
                week={activeWeek}
                storageLabel={storageLabel}
                temporaryStorage={planningStorage.temporary}
                onSaveWeek={(nextWeek) => commitWeek(nextWeek)}
                onOpenSettings={() => setPage('Pressing settings')}
                onNavigate={navigateTo}
                onConfirm={(d) => setConfirmState(d)}
                onViewModeChange={setPressingViewMode}
                onPlanDayChange={setPressingActiveDay}
              />
            ) : null}

            {page === 'Pressing settings' ? (
              <PressingSettings
                db={db}
                week={activeWeek}
                onBack={() => setPage('Prep')}
                onSave={(nextWeek, nextDefaults) => commitWeek(nextWeek, undefined, nextDefaults)}
                onNotify={notify}
              />
            ) : null}

            {page === 'Pre-prep' ? <PrePrepMaterials key={activeWeek.id} db={db} week={activeWeek} onSave={commitWeek}/> : null}
            {page === 'Pre-prep' || page === 'Fulfilment' ? (
              <DepartmentPlanner
                department={page}
                week={activeWeek}
                onStoreRecord={(key, o, editingId) => handleStoreRecord(key, o, editingId)}
                onDeleteRecord={(key, id) => handleDeleteRecord(key, id)}
                onSaveSnapshot={handleSaveSnapshot}
                onNavigate={navigateTo}
                onConfirm={(d) => setConfirmState(d)}
                onNotify={notify}
              />
            ) : null}

            {page === 'Settings' ? (
              <SettingsPage
                db={db}
                week={activeWeek}
                onStoreSetting={(o, editingId) => handleStoreRecord('settings', o, editingId)}
                onDeleteSetting={(id) => handleDeleteRecord('settings', id)}
                onRestoreDatabase={(nextDb) => {
                  const updated = clone(nextDb);
                  updated.active =
                    updated.weeks.find((w) => w.mondayDate === selectedDate)?.id || null;
                  setStorageBlocked(false);
                  persistDatabase(updated, false);
                  setPage('Dashboard');
                }}
                onConfirm={(d) => setConfirmState(d)}
                onNotify={notify}
              />
            ) : null}

            {page === 'Configuration' ? (
              <> <IntegrationFoundations/><MaterialSettings db={db} onSave={persistDatabase}/>
              <ConfigurationPage
                db={db}
                onUpdateDatabase={(nextDb) => persistDatabase(nextDb)}
                onConfirm={(d) => setConfirmState(d)}
                onPrompt={(d) => setPromptState(d)}
                onNotify={notify}
              />
              </>
            ) : null}

            {page === 'Week history' ? (
              <WeekHistoryPage
                weeks={db.weeks}
                onOpenWeek={(mondayDate) => {
                  switchWeek(mondayDate);
                  setPage('Dashboard');
                }}
              />
            ) : null}
          </div>
        </main>
      </div>

      <ConfirmModal state={confirmState} onClose={() => setConfirmState(null)} />
      <PromptModal state={promptState} onClose={() => setPromptState(null)} />
    </>
  );
}
