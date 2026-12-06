const pacificCalendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit', day: '2-digit',
});

export const DRIVER_HISTORY_DAYS = 30;

export function driverServiceDate(now = new Date()): string {
  return pacificCalendar.format(now);
}

// Service dates are calendar values. UTC arithmetic avoids crossing a DST offset.
export function addDriverServiceDays(date: string, days: number): string {
  const day = new Date(date + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}
