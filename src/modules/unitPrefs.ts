// Per-browser memory of unit choices made when importing Unleashed sheets.
// Shared by the ingredient sheet and stock count imports so a material keeps
// the same unit in both. Light convenience only: falls back silently if
// browser storage is unavailable.
const UNIT_KEY = 'ttc-unleashed-unit-overrides';

export function loadUnitPrefs(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(UNIT_KEY) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export function saveUnitPrefs(u: Record<string, string>): void {
  try {
    localStorage.setItem(UNIT_KEY, JSON.stringify(u));
  } catch {
    /* storage unavailable: choices last for this session only */
  }
}

export const UNIT_OPTIONS = ['kg', 'g', 'L', 'mL', 'each'];
