import React, { useEffect, useRef, useState } from 'react';
import { type ConfirmDialogState, type PromptDialogState } from '../components/ModalDialog';
import { RecordForm, RecordTable } from '../components/RecordCrudSection';
import { DataTable, Panel, type TableCell } from '../components/Shared';
import { DEPARTMENTS, WORKBOOK_REFERENCE } from '../data/references';
import {
  applyConfig,
  CONFIG_SCHEMA,
  currentConfig,
  defaultsForRun,
  restoreConfig,
  validateConfig,
} from '../domain/configuration';
import { validateBackup, workload } from '../domain/planner';
import type {
  ConfigData,
  ConfigSettingKey,
  Department,
  FieldSpec,
  PlanningDatabase,
  PlanningWeek,
  WeekSettingRecord,
} from '../domain/types';
import { clone, fmt } from '../domain/utils';

const WEEK_SETTING_FIELDS: FieldSpec[] = [
  { key: 'resourceId', label: 'Resource', type: 'text' },
  { key: 'department', label: 'Department', type: 'select:' + DEPARTMENTS.join('|') },
  { key: 'date', label: 'Date', type: 'date' },
  { key: 'availableHours', label: 'Available hours', type: 'number' },
  { key: 'downtimeHours', label: 'Downtime hours', type: 'number' },
  { key: 'source', label: 'Source / reason', type: 'text' },
];

export function SettingsPage({
  db,
  week,
  onStoreSetting,
  onDeleteSetting,
  onRestoreDatabase,
  onConfirm,
  onNotify,
}: {
  db: PlanningDatabase;
  week: PlanningWeek;
  onStoreSetting: (o: Record<string, string | number | null>, editingId?: string) => void;
  onDeleteSetting: (id: string) => void;
  onRestoreDatabase: (nextDb: PlanningDatabase) => void;
  onConfirm: (dialog: ConfirmDialogState) => void;
  onNotify: (title: string, message: string) => void;
}) {
  const [editingSetting, setEditingSetting] = useState<WeekSettingRecord | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setEditingSetting(null);
  }, [week.id]);

  const handleBackup = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' })
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'TTC-planning-backup.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = validateBackup(JSON.parse(await file.text()) as PlanningDatabase);
      onConfirm({
        title: 'Restore backup?',
        message: 'Replace all local plans with backup?',
        choices: [
          { label: 'Cancel' },
          {
            label: 'Restore backup',
            primary: true,
            onClick: () => onRestoreDatabase(parsed),
          },
        ],
      });
    } catch (err) {
      onNotify('Invalid backup file', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <>
      <Panel title="Week resource settings">
        <RecordForm
          fields={WEEK_SETTING_FIELDS}
          editingRecord={editingSetting as unknown as Record<string, unknown> | null}
          onSubmit={(o) => {
            onStoreSetting(o, editingSetting?.id);
            setEditingSetting(null);
          }}
          onCancel={() => setEditingSetting(null)}
        />
        <RecordTable
          fields={WEEK_SETTING_FIELDS}
          records={week.settings}
          onEdit={(r) => setEditingSetting(r)}
          onDelete={(r) => onDeleteSetting(r.id)}
        />
      </Panel>

      <Panel title="Backup & recovery">
        <p>Export or restore local planning data when needed.</p>
        <button type="button" onClick={handleBackup}>
          Backup
        </button>{' '}
        <button type="button" onClick={() => fileRef.current?.click()}>
          Restore
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json"
          hidden
          onChange={handleFileChange}
        />
      </Panel>

      <Panel title="System boundaries">
        <p>
          Manual inputs only. Local single-user storage; no live ERP or SharePoint connection. No
          default rates have been assumed.
        </p>
      </Panel>
    </>
  );
}

export function ConfigurationPage({
  db,
  onUpdateDatabase,
  onConfirm,
  onPrompt,
  onNotify,
}: {
  db: PlanningDatabase;
  onUpdateDatabase: (nextDb: PlanningDatabase) => void;
  onConfirm: (dialog: ConfirmDialogState) => void;
  onPrompt: (dialog: PromptDialogState) => void;
  onNotify: (title: string, message: string) => void;
}) {
  const [draft, setDraft] = useState<ConfigData>(() => clone(currentConfig(db)));
  const [parentId, setParentId] = useState<string | null>(db.configuration.activeId);
  const [impactRows, setImpactRows] = useState<TableCell[][] | null>(null);

  // Form states
  const [prodSku, setProdSku] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodMl, setProdMl] = useState('');

  const [resId, setResId] = useState('');
  const [resName, setResName] = useState('');
  const [resDept, setResDept] = useState<Department>('Pre-prep');

  const [valKey, setValKey] = useState<ConfigSettingKey>('bpm');
  const [valRes, setValRes] = useState<string>(draft.resources[0]?.id || '');
  const [valSku, setValSku] = useState<string>('');
  const [valNum, setValNum] = useState<string>('');
  const [valStatus, setValStatus] = useState<'Unvalidated' | 'Validated'>('Unvalidated');
  const [valProv, setValProv] = useState<string>('');

  const [mapSku, setMapSku] = useState('');
  const [mapQty, setMapQty] = useState('');

  const [applyActor, setApplyActor] = useState('');
  const [applyReason, setApplyReason] = useState('');

  useEffect(() => {
    setValRes((prev) =>
      draft.resources.some((r) => r.id === prev) ? prev : draft.resources[0]?.id || ''
    );
  }, [draft.resources]);

  const discardDraft = () => {
    setDraft(clone(currentConfig(db)));
    setParentId(db.configuration.activeId);
    setImpactRows(null);
  };

  const seedWorkbook = () => {
    try {
      const c = clone(draft);
      const existingProducts = new Set(c.products.map((x) => x.skuCode));
      for (const item of WORKBOOK_REFERENCE.products) {
        if (!existingProducts.has(item.skuCode)) c.products.push(clone(item));
      }
      const existingResources = new Set(c.resources.map((x) => x.id));
      for (const item of WORKBOOK_REFERENCE.resources) {
        if (!existingResources.has(item.id)) c.resources.push(clone(item));
      }
      const existingValues = new Set(
        c.values.map((x) => [x.settingKey, x.resourceId, x.skuCode].join('|'))
      );
      for (const item of WORKBOOK_REFERENCE.values) {
        const key = [item.settingKey, item.resourceId, item.skuCode].join('|');
        if (!existingValues.has(key)) c.values.push(clone(item));
      }
      validateConfig(c);
      setDraft(c);
      setImpactRows(null);
    } catch (err) {
      onNotify('Configuration error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddProduct = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const c = clone(draft);
      const skuCode = prodSku.trim().toUpperCase();
      const old = c.products.find((x) => x.skuCode === skuCode);
      c.products = c.products.filter((x) => x.skuCode !== skuCode);
      c.products.push({
        ...old,
        skuCode,
        description: prodDesc.trim(),
        nominalMl: prodMl.trim() === '' ? null : Number(prodMl),
        active: old?.active ?? true,
      });
      validateConfig(c);
      setDraft(c);
      setProdSku('');
      setProdDesc('');
      setProdMl('');
    } catch (err) {
      onNotify('Invalid product', err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddResource = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const c = clone(draft);
      const id = resId.trim();
      const old = c.resources.find((x) => x.id === id);
      if (old && old.department !== resDept) {
        throw Error('Use a new resource ID when changing department');
      }
      c.resources = c.resources.filter((x) => x.id !== id);
      c.resources.push({
        id,
        name: resName.trim(),
        department: resDept,
        active: old?.active ?? true,
      });
      validateConfig(c);
      setDraft(c);
      setResId('');
      setResName('');
    } catch (err) {
      onNotify('Invalid resource', err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddValue = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const c = clone(draft);
      const v = {
        settingKey: valKey,
        resourceId: valRes,
        skuCode: valSku || null,
        typedValue: Number(valNum),
        unit: CONFIG_SCHEMA[valKey][1],
        validationStatus: valStatus,
        provenance: valProv.trim(),
      };
      c.values = c.values.filter(
        (x) =>
          !(
            x.settingKey === v.settingKey &&
            x.resourceId === v.resourceId &&
            (x.skuCode || null) === (v.skuCode || null)
          )
      );
      c.values.push(v);
      validateConfig(c);
      setDraft(c);
      setValNum('');
      setValProv('');
    } catch (err) {
      onNotify('Invalid parameter', err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddMapping = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const c = clone(draft);
      c.mappings = [
        {
          sourceType: 'WPV extract',
          skuHeader: mapSku.trim(),
          quantityHeader: mapQty.trim(),
        },
      ];
      validateConfig(c);
      setDraft(c);
      setMapSku('');
      setMapQty('');
    } catch (err) {
      onNotify('Invalid mapping', err instanceof Error ? err.message : String(err));
    }
  };

  const handlePreviewImpact = () => {
    try {
      validateConfig(draft);
      const temp = clone(db);
      temp.configuration.revisions.push({
        id: 'preview',
        schemaVersion: 1,
        parentId: db.configuration.activeId,
        createdAt: new Date().toISOString(),
        createdBy: 'Preview',
        reason: 'Preview',
        data: draft,
      });
      const changes: TableCell[][] = [];
      for (const w of db.weeks) {
        for (const r of w.runs) {
          const before = workload(defaultsForRun(db, w, r));
          const after = workload(
            defaultsForRun(temp, { ...w, configurationRevisionId: 'preview' }, r)
          );
          if (before !== after) {
            changes.push([
              w.mondayDate,
              r.skuCode || r.materialCode || '—',
              r.department,
              fmt(before),
              fmt(after),
            ]);
          }
        }
      }
      setImpactRows(changes);
    } catch (err) {
      onNotify('Preview error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (parentId !== db.configuration.activeId) {
        throw Error('Configuration changed; discard and retry');
      }
      validateConfig(draft);
      const actor = applyActor.trim();
      const reason = applyReason.trim();
      if (!actor || !reason) throw Error('Actor and reason required');

      onConfirm({
        title: 'Apply configuration?',
        message: 'Apply configuration for future weeks?',
        choices: [
          { label: 'Cancel' },
          {
            label: 'Apply configuration',
            primary: true,
            onClick: () => {
              const nextDb = clone(db);
              const rev = applyConfig(nextDb, draft, reason, actor);
              onUpdateDatabase(nextDb);
              setParentId(rev.id);
              setApplyActor('');
              setApplyReason('');
              setImpactRows(null);
            },
          },
        ],
      });
    } catch (err) {
      onNotify('Cannot apply configuration', err instanceof Error ? err.message : String(err));
    }
  };

  const handleRestoreRevision = (revId: string) => {
    onPrompt({
      title: 'Restore configuration revision',
      message: 'Restore this revision as a new configuration revision for future weeks.',
      fields: [
        { name: 'actor', label: 'Your name', required: true },
        { name: 'reason', label: 'Reason for restore', required: true },
      ],
      submitLabel: 'Restore as new revision',
      onSubmit: ({ actor, reason }) => {
        const nextDb = clone(db);
        const rev = restoreConfig(nextDb, revId, reason.trim(), actor.trim());
        onUpdateDatabase(nextDb);
        setDraft(clone(rev.data));
        setParentId(rev.id);
        setImpactRows(null);
      },
    });
  };

  const history = db.configuration.revisions.slice().reverse();

  return (
    <>
      <Panel title="Operational configuration">
        <p>
          Company settings are separate from weekly plans. Drafts are not used until applied.
          Existing weeks retain their original configuration. Local demo: identity is
          self-declared, not authenticated.
        </p>
        <p>
          Active revision: {db.configuration.activeId || 'None'} · {draft.products.length}{' '}
          products · {draft.resources.length} resources
        </p>
        <button type="button" onClick={discardDraft}>
          Discard draft
        </button>{' '}
        <button type="button" onClick={seedWorkbook}>
          Load workbook references into draft
        </button>
      </Panel>

      <Panel title="Product reference">
        <DataTable
          headers={['SKU', 'Description', 'ml', 'State', 'Action']}
          rows={draft.products.map((p, i) => [
            p.skuCode,
            p.description,
            fmt(p.nominalMl),
            p.active ? 'Active' : 'Retired',
            <button
              key={p.skuCode}
              type="button"
              onClick={() =>
                setDraft((prev) => {
                  const next = clone(prev);
                  next.products[i].active = !next.products[i].active;
                  return next;
                })
              }
            >
              {p.active ? 'Retire' : 'Reactivate'}
            </button>,
          ])}
        />
        <form className="entry" onSubmit={handleAddProduct} style={{ marginTop: 12 }}>
          <div className="formgrid">
            <label>
              SKU
              <input value={prodSku} onChange={(e) => setProdSku(e.target.value)} />
            </label>
            <label>
              Description
              <input value={prodDesc} onChange={(e) => setProdDesc(e.target.value)} />
            </label>
            <label>
              Bottle volume (ml)
              <input
                type="number"
                step="any"
                value={prodMl}
                onChange={(e) => setProdMl(e.target.value)}
              />
            </label>
          </div>
          <button type="submit">Save to draft</button>
        </form>
      </Panel>

      <Panel title="Resources">
        <DataTable
          headers={['ID', 'Name', 'Department', 'State', 'Action']}
          rows={draft.resources.map((r, i) => [
            r.id,
            r.name,
            r.department,
            r.active ? 'Active' : 'Retired',
            <button
              key={r.id}
              type="button"
              onClick={() =>
                setDraft((prev) => {
                  const next = clone(prev);
                  next.resources[i].active = !next.resources[i].active;
                  return next;
                })
              }
            >
              {r.active ? 'Retire' : 'Reactivate'}
            </button>,
          ])}
        />
        <form className="entry" onSubmit={handleAddResource} style={{ marginTop: 12 }}>
          <div className="formgrid">
            <label>
              Stable resource ID
              <input value={resId} onChange={(e) => setResId(e.target.value)} />
            </label>
            <label>
              Display name
              <input value={resName} onChange={(e) => setResName(e.target.value)} />
            </label>
            <label>
              Department
              <select
                value={resDept}
                onChange={(e) => setResDept(e.target.value as Department)}
              >
                {DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button type="submit">Save to draft</button>
        </form>
      </Panel>

      <Panel title="Planning parameters">
        <p>
          Only validated parameters are used as defaults for new or edited runs, where the run
          field is blank. Press/RF, labour, shifts and threshold values can be recorded but are not
          yet connected to calculations.
        </p>
        <DataTable
          headers={['Parameter', 'Resource', 'SKU', 'Value', 'Unit', 'Status', 'Source']}
          rows={draft.values.map((v) => [
            v.settingKey,
            v.resourceId,
            v.skuCode || 'All',
            fmt(v.typedValue),
            v.unit,
            v.validationStatus,
            v.provenance,
          ])}
        />
        <form className="entry" onSubmit={handleAddValue} style={{ marginTop: 12 }}>
          <div className="formgrid">
            <label>
              Parameter
              <select
                value={valKey}
                onChange={(e) => setValKey(e.target.value as ConfigSettingKey)}
              >
                {Object.entries(CONFIG_SCHEMA).map(([k, v]) => (
                  <option key={k} value={k}>
                    {`${k} (${v[1]})`}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Resource
              <select value={valRes} onChange={(e) => setValRes(e.target.value)}>
                {draft.resources.map((r) => (
                  <option key={r.id} value={r.id}>
                    {`${r.name} / ${r.department}`}
                  </option>
                ))}
              </select>
            </label>
            <label>
              SKU
              <select value={valSku} onChange={(e) => setValSku(e.target.value)}>
                <option value="">All</option>
                {draft.products.map((p) => (
                  <option key={p.skuCode} value={p.skuCode}>
                    {p.skuCode}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Value
              <input
                type="number"
                step="any"
                value={valNum}
                onChange={(e) => setValNum(e.target.value)}
              />
            </label>
            <label>
              Validation
              <select
                value={valStatus}
                onChange={(e) =>
                  setValStatus(e.target.value as 'Unvalidated' | 'Validated')
                }
              >
                <option value="Unvalidated">Unvalidated</option>
                <option value="Validated">Validated</option>
              </select>
            </label>
            <label>
              Evidence / source
              <input value={valProv} onChange={(e) => setValProv(e.target.value)} />
            </label>
          </div>
          <button type="submit">Save to draft</button>
        </form>
      </Panel>

      <Panel title="WPV extract mapping">
        <p>
          Optional mapping for a simple two-column extract. Native dated WPV layout is unchanged.
          Week-specific mapping applies only to newly created weeks.
        </p>
        <DataTable
          headers={['SKU header', 'Quantity header']}
          rows={draft.mappings.map((m) => [m.skuHeader, m.quantityHeader])}
        />
        <form className="entry" onSubmit={handleAddMapping} style={{ marginTop: 12 }}>
          <div className="formgrid">
            <label>
              SKU column heading
              <input value={mapSku} onChange={(e) => setMapSku(e.target.value)} />
            </label>
            <label>
              Quantity column heading
              <input value={mapQty} onChange={(e) => setMapQty(e.target.value)} />
            </label>
          </div>
          <button type="submit">Save to draft</button>
        </form>
      </Panel>

      <Panel title="Review and apply">
        <p>
          Existing weeks will not change. New weeks use the applied revision. Preview shows the
          difference for matching existing runs if their missing fields were filled by each
          configuration; it does not mutate those runs.
        </p>
        <button type="button" onClick={handlePreviewImpact}>
          Preview calculation impact
        </button>
        {impactRows !== null ? (
          <div style={{ marginTop: 12 }}>
            {impactRows.length > 0 ? (
              <DataTable
                headers={['Week', 'Item', 'Department', 'Current hours', 'Hypothetical hours']}
                rows={impactRows}
              />
            ) : (
              <p>
                No matching workload changes in existing runs. Explicit run values always take
                precedence.
              </p>
            )}
          </div>
        ) : null}
        <form className="entry" onSubmit={handleApply} style={{ marginTop: 12 }}>
          <div className="formgrid">
            <label>
              Your name
              <input value={applyActor} onChange={(e) => setApplyActor(e.target.value)} />
            </label>
            <label>
              Reason for change
              <input value={applyReason} onChange={(e) => setApplyReason(e.target.value)} />
            </label>
          </div>
          <button type="submit" className="primary">
            Save to draft &amp; apply
          </button>
        </form>
      </Panel>

      <Panel title="Configuration history">
        <DataTable
          headers={['Date', 'Actor', 'Reason', 'Revision', 'Restore']}
          rows={history.map((r) => [
            r.createdAt,
            r.createdBy,
            r.reason,
            r.id,
            <button key={r.id} type="button" onClick={() => handleRestoreRevision(r.id)}>
              Restore as new revision
            </button>,
          ])}
        />
      </Panel>
    </>
  );
}

export function WeekHistoryPage({
  weeks,
  onOpenWeek,
}: {
  weeks: PlanningWeek[];
  onOpenWeek: (mondayDate: string) => void;
}) {
  return (
    <Panel title="Weekly records">
      <DataTable
        headers={['Week', 'Status', 'WPV SKUs', 'Runs', 'Open']}
        rows={weeks.map((x) => [
          x.mondayDate,
          x.status,
          x.manufacturing.length,
          x.runs.length,
          <button key={x.id} type="button" onClick={() => onOpenWeek(x.mondayDate)}>
            Open
          </button>,
        ])}
      />
    </Panel>
  );
}
