/**
 * Checks shared by the config file parsers (deviceLadders.ts, themes.ts): each refuses a bad
 * field with an error that starts with `where`, which names the file and the place in it.
 */

export const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Refuses `obj`'s fields that are not in `allowed`, naming them after `where`. */
export function onlyFields(obj: Record<string, unknown>, allowed: readonly string[], where: string): void {
  const extra = Object.keys(obj).filter((k) => !allowed.includes(k));
  if (extra.length) throw new Error(`${where}: unknown field${extra.length > 1 ? 's' : ''} ${extra.map((k) => `"${k}"`).join(', ')}`);
}

/**
 * `obj[key]`, or undefined when the field is absent and not `required`. Refuses an absent required
 * field, naming it after `where`.
 */
export function field(obj: Record<string, unknown>, key: string, where: string, required: boolean): unknown {
  const v = obj[key];
  if ((v === undefined || v === null) && required) throw new Error(`${where}: missing required field "${key}"`);
  return v ?? undefined;
}

export function text(obj: Record<string, unknown>, key: string, where: string, required: true): string;
export function text(obj: Record<string, unknown>, key: string, where: string, required: false): string | undefined;
export function text(obj: Record<string, unknown>, key: string, where: string, required: boolean): string | undefined {
  const v = field(obj, key, where, required);
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.trim() === '') throw new Error(`${where}: "${key}" must be non-empty text`);
  return v;
}

/** A number field: finite, and at least `min` (or above it when `above`). */
export function num(
  obj: Record<string, unknown>,
  key: string,
  where: string,
  { required, min = 0, above = false, integer = false }: { required: boolean; min?: number; above?: boolean; integer?: boolean },
): number | undefined {
  const v = field(obj, key, where, required);
  if (v === undefined) return undefined;
  const ok = typeof v === 'number' && Number.isFinite(v) && (above ? v > min : v >= min) && (!integer || Number.isInteger(v));
  if (!ok) {
    const kind = integer ? 'a whole number' : 'a number';
    throw new Error(`${where}: "${key}" must be ${kind} ${above ? 'above' : 'of at least'} ${min}, not ${JSON.stringify(v)}`);
  }
  return v as number;
}

