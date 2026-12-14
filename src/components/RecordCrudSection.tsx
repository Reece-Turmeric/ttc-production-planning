import React, { useEffect, useState } from 'react';
import type { FieldSpec } from '../domain/types';
import { DataTable, type TableCell } from './Shared';

export function fieldValuesFromRecord(
  fields: FieldSpec[],
  record: Record<string, unknown> | null | undefined
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const raw = record?.[f.key];
    if (raw == null) {
      out[f.key] = '';
    } else if (f.type === 'datetime-local') {
      out[f.key] = String(raw).slice(0, 16);
    } else {
      out[f.key] = String(raw);
    }
  }
  return out;
}

export function parseFieldValues(
  fields: FieldSpec[],
  values: Record<string, string>
): Record<string, string | number | null> {
  const o: Record<string, string | number | null> = {};
  for (const f of fields) {
    const v = (values[f.key] ?? '').trim();
    if (f.type === 'number') {
      if (v === '') {
        o[f.key] = null;
      } else {
        const num = Number(v);
        if (!Number.isFinite(num) || num < 0) {
          throw Error(`Invalid number for ${f.label}`);
        }
        o[f.key] = num;
      }
    } else {
      o[f.key] = v || null;
    }
  }
  return o;
}

export function RecordForm({
  fields,
  editingRecord,
  onSubmit,
  onCancel,
  onFieldChange,
}: {
  fields: FieldSpec[];
  editingRecord: Record<string, unknown> | null;
  onSubmit: (parsed: Record<string, string | number | null>) => void;
  onCancel: () => void;
  onFieldChange?: (
    fieldKey: string,
    nextValues: Record<string, string>,
    prevValues: Record<string, string>
  ) => Record<string, string>;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    fieldValuesFromRecord(fields, editingRecord)
  );
  const [error, setError] = useState<string>('');

  useEffect(() => {
    setValues(fieldValuesFromRecord(fields, editingRecord));
    setError('');
  }, [fields, editingRecord]);

  const updateField = (fieldKey: string, val: string) => {
    setValues((prev) => {
      const next = { ...prev, [fieldKey]: val };
      return onFieldChange ? onFieldChange(fieldKey, next, prev) : next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const parsed = parseFieldValues(fields, values);
      onSubmit(parsed);
      if (!editingRecord) {
        setValues(fieldValuesFromRecord(fields, null));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <form className="entry" onSubmit={handleSubmit}>
      <div className="formgrid">
        {fields.map((f) => {
          const val = values[f.key] ?? '';
          if (f.type.startsWith('select:')) {
            const options = f.type.slice(7).split('|');
            return (
              <label key={f.key}>
                {f.label}
                <select
                  name={f.key}
                  value={val}
                  onChange={(e) => updateField(f.key, e.target.value)}
                >
                  <option value="">Unknown / not set</option>
                  {options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </label>
            );
          }
          return (
            <label key={f.key}>
              {f.label}
              <input
                name={f.key}
                type={f.type}
                min={f.type === 'number' ? '0' : undefined}
                step={f.type === 'number' ? 'any' : undefined}
                value={val}
                onChange={(e) => updateField(f.key, e.target.value)}
              />
            </label>
          );
        })}
      </div>
      {error ? (
        <p className="warn" role="alert">
          {error}
        </p>
      ) : null}
      <button className="primary" type="submit">
        {editingRecord ? 'Save changes' : 'Add record'}
      </button>{' '}
      {editingRecord ? (
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      ) : null}
    </form>
  );
}

export function RecordTable<T extends { id: string }>({
  fields,
  records,
  onEdit,
  onDelete,
}: {
  fields: FieldSpec[];
  records: T[];
  onEdit: (rec: T) => void;
  onDelete: (rec: T) => void;
}) {
  const headers = [...fields.map((f) => f.label), 'Actions'];
  const rows: TableCell[][] = records.map((r) => [
    ...fields.map((f) => {
      const v = (r as unknown as Record<string, unknown>)[f.key];
      return v == null || v === '' ? '—' : String(v);
    }),
    <>
      <button type="button" onClick={() => onEdit(r)}>
        Edit
      </button>{' '}
      <button type="button" onClick={() => onDelete(r)}>
        Delete
      </button>
    </>,
  ]);

  return <DataTable headers={headers} rows={rows} />;
}
