import React, { useEffect, useRef, useState } from 'react';

export interface DialogChoice {
  label: string;
  primary?: boolean;
  onClick?: () => void;
}

export interface ConfirmDialogState {
  title: string;
  message: string;
  choices: DialogChoice[];
}

export interface PromptDialogState {
  title: string;
  message: string;
  fields: { name: string; label: string; placeholder?: string; required?: boolean }[];
  submitLabel: string;
  onSubmit: (values: Record<string, string>) => void;
}

export function AppDialog({
  open,
  title,
  onClose,
  className = '',
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      className={`bot-dialog ${className}`.trim()}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}

export function ConfirmModal({
  state,
  onClose,
}: {
  state: ConfirmDialogState | null;
  onClose: () => void;
}) {
  if (!state) return null;
  return (
    <AppDialog open={!!state} title={state.title} onClose={onClose}>
      <p>{state.message}</p>
      <div className="bot-dialog-actions">
        {state.choices.map((c, idx) => (
          <button
            key={idx}
            type="button"
            className={c.primary ? 'primary' : undefined}
            onClick={() => {
              onClose();
              c.onClick?.();
            }}
          >
            {c.label}
          </button>
        ))}
      </div>
    </AppDialog>
  );
}

export function PromptModal({
  state,
  onClose,
}: {
  state: PromptDialogState | null;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>('');

  useEffect(() => {
    if (state) {
      setValues(Object.fromEntries(state.fields.map((f) => [f.name, ''])));
      setError('');
    }
  }, [state]);

  if (!state) return null;

  return (
    <AppDialog open={!!state} title={state.title} onClose={onClose}>
      <p>{state.message}</p>
      <div className="formgrid">
        {state.fields.map((f) => (
          <label key={f.name}>
            {f.label}
            <input
              type="text"
              value={values[f.name] ?? ''}
              placeholder={f.placeholder}
              onChange={(e) =>
                setValues((prev) => ({ ...prev, [f.name]: e.target.value }))
              }
            />
          </label>
        ))}
      </div>
      {error ? (
        <p className="warn" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bot-dialog-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            for (const f of state.fields) {
              if (f.required && !(values[f.name] || '').trim()) {
                setError(`${f.label} is required.`);
                return;
              }
            }
            try {
              state.onSubmit(values);
              onClose();
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            }
          }}
        >
          {state.submitLabel}
        </button>
      </div>
    </AppDialog>
  );
}
