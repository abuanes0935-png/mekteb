const ADDIS_ABABA_TIME_ZONE = 'Africa/Addis_Ababa';

/**
 * Return the calendar date used by Al-Falah staff attendance.
 * The date is derived from an absolute instant, never the browser's timezone.
 */
export function getStaffAttendanceDate(value: Date | string | number): string | null {
  const instant = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(instant.getTime())) return null;

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: ADDIS_ABABA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);

  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const year = fields.year;
  const month = fields.month;
  const day = fields.day;

  if (!year || !month || !day) return null;
  return `${year}-${month}-${day}`;
}
