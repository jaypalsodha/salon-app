export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type DayKey = (typeof DAY_KEYS)[number];
export type DayHours = { day: DayKey; closed: boolean; open_time: string; close_time: string };

export const DAY_LABEL: Record<DayKey, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

export function weekFrom(openTime = '10:00', closeTime = '20:00', hours?: Partial<DayHours>[] | null): DayHours[] {
  return DAY_KEYS.map((day) => {
    const row = hours?.find((item) => item.day === day);
    return {
      day,
      closed: Boolean(row?.closed),
      open_time: row?.open_time || openTime,
      close_time: row?.close_time || closeTime,
    };
  });
}

export function dayKeyFromDate(isoDate: string): DayKey {
  const [year, month, day] = isoDate.split('-').map(Number);
  const weekday = new Date(year, month - 1, day).getDay();
  return DAY_KEYS[(weekday + 6) % 7];
}

export function isClosedOn(hours: DayHours[] | undefined, isoDate: string): boolean {
  if (!hours?.length) return false;
  return Boolean(hours.find((row) => row.day === dayKeyFromDate(isoDate))?.closed);
}

export function hoursSummary(hours: DayHours[]): string[] {
  if (hours.length === 7 && hours.every((row) => !row.closed && row.open_time === hours[0].open_time && row.close_time === hours[0].close_time)) {
    return [`Every day ${hours[0].open_time}–${hours[0].close_time}`];
  }
  const lines: string[] = [];
  let index = 0;
  while (index < hours.length) {
    const row = hours[index];
    let end = index + 1;
    while (end < hours.length && hours[end].closed === row.closed && hours[end].open_time === row.open_time && hours[end].close_time === row.close_time) {
      end += 1;
    }
    const label = index === end - 1 ? DAY_LABEL[row.day] : `${DAY_LABEL[row.day]}–${DAY_LABEL[hours[end - 1].day]}`;
    lines.push(row.closed ? `${label} closed` : `${label} ${row.open_time}–${row.close_time}`);
    index = end;
  }
  return lines;
}
