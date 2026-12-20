/**
 * Reads optional public form text without coercing objects/arrays into strings.
 * Returns null for a malformed non-string value.
 */
export function readBoundedPublicText(value: unknown, maxLength: number): string | null {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || !Number.isInteger(maxLength) || maxLength < 0) return null;
  return value.trim().slice(0, maxLength);
}
