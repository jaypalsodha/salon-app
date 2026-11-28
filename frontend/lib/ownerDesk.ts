import { DayHours } from './hours';

export type StaffLeave = { id: string; start_date: string; end_date: string };
export type StaffPerson = { id: string; name: string; leaves: StaffLeave[] };
export type SalonDesk = {
  id: string;
  is_active: boolean;
  review_status: string;
  review_note: string | null;
  chairs: number;
  services: { id: string; name: string; price_inr: number; duration_min: number }[];
  hours: DayHours[];
  staff: StaffPerson[];
};

export type DayReport = {
  taken: number;
  atSalon: number;
  online: number;
  stillDue: number;
  doneCount: number;
  noShowCount: number;
  cancelledCount: number;
  leftCount: number;
  visitCount: number;
  whoRows: { id: string; name: string; amount: number; visits: number }[];
  hasMoneyActivity: boolean;
};

export type MonthDayRow = {
  date: string;
  label: string;
  taken: number;
  stillDue: number;
  doneCount: number;
  visitCount: number;
};

function asLeaves(value: unknown): StaffLeave[] {
  if (!Array.isArray(value)) return [];
  return value.filter((leave: unknown): leave is StaffLeave => (
    !!leave
    && typeof leave === 'object'
    && 'id' in leave
    && typeof leave.id === 'string'
    && 'start_date' in leave
    && typeof leave.start_date === 'string'
    && 'end_date' in leave
    && typeof leave.end_date === 'string'
  ));
}

export function asStaff(value: unknown): StaffPerson[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((person) => person && typeof person.id === 'string' && typeof person.name === 'string')
    .map((person) => ({ id: person.id, name: person.name, leaves: asLeaves(person.leaves) }));
}

export function staffOnDate(person: StaffPerson, date: string) {
  return person.leaves.some((leave) => leave.start_date <= date && date <= leave.end_date);
}

export function inr(amount: number) {
  return `₹${amount.toLocaleString('en-IN')}`;
}

export function deskClock(iso: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

export function openStarts(
  slots: { start_at: string; state: string; free: number }[],
  durationMin: number,
  ownStarts: string[] = [],
) {
  const own = new Set(ownStarts);
  const blocks = Math.max(1, Math.floor((durationMin + 29) / 30));
  return slots.filter((slot, index) => {
    for (let step = 0; step < blocks; step += 1) {
      const next = slots[index + step];
      if (!next || next.state === 'past') return false;
      if (!own.has(next.start_at) && (next.state === 'full' || next.free < 1)) return false;
      if (step > 0) {
        const gap = new Date(next.start_at).getTime() - new Date(slots[index + step - 1].start_at).getTime();
        if (gap !== 30 * 60 * 1000) return false;
      }
    }
    return slot.state === 'available' || slot.state === 'few_left' || own.has(slot.start_at);
  });
}

/** Current chair slot for a walk-in who is already here (latest free past/current grid time). */
export function walkInNowStart(
  slots: { start_at: string; state: string; free: number }[],
  nowMs = Date.now(),
): string | null {
  let best: string | null = null;
  for (const slot of slots) {
    const startMs = new Date(slot.start_at).getTime();
    if (Number.isNaN(startMs) || startMs > nowMs) continue;
    if (slot.free < 1) continue;
    best = slot.start_at;
  }
  return best;
}

export function isPaymentTaken(booking: { payment_status?: string }) {
  return booking.payment_status === 'collected' || booking.payment_status === 'paid';}

/** Money still owed for visits that already started or finished. Future bookings stay off Still due. */
export function isMoneyDue(booking: { status?: string; payment_status?: string; start_at?: string }, nowMs = Date.now()) {
  if (booking.status !== 'confirmed' && booking.status !== 'done') return false;
  if (isPaymentTaken(booking)) return false;
  if (booking.status === 'done') return true;
  if (!booking.start_at) return false;
  return new Date(booking.start_at).getTime() <= nowMs;
}

export function buildDayReport(bookings: any[], staff: StaffPerson[] = []): DayReport {
  const listed = bookings.slice().sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());
  const visible = listed.filter((booking) => booking.status !== 'cancelled');
  const amountOf = (booking: any) => Number(booking.price_snapshot || 0);
  const isTaken = (booking: any) => isPaymentTaken(booking);
  const unpaidBookings = visible.filter((booking) => isMoneyDue(booking));
  const takenBookings = visible.filter(isTaken);
  const atSalon = takenBookings
    .filter((booking) => booking.payment_status === 'collected')
    .reduce((sum, booking) => sum + amountOf(booking), 0);
  const online = takenBookings
    .filter((booking) => booking.payment_status === 'paid')
    .reduce((sum, booking) => sum + amountOf(booking), 0);
  const taken = atSalon + online;
  const stillDue = unpaidBookings.reduce((sum, booking) => sum + amountOf(booking), 0);
  const doneCount = visible.filter((booking) => booking.status === 'done').length;
  const noShowCount = visible.filter((booking) => booking.status === 'no_show').length;
  const cancelledCount = listed.filter((booking) => booking.status === 'cancelled').length;
  const leftCount = visible.filter((booking) => booking.status === 'confirmed' || booking.status === 'pending_payment').length;

  const byWho = new Map<string, { id: string; name: string; amount: number; visits: number }>();
  for (const booking of takenBookings) {
    const id = typeof booking.staff_id === 'string' && booking.staff_id ? booking.staff_id : 'none';
    const name = id === 'none'
      ? 'Not assigned'
      : (booking.staff_name || staff.find((person) => person.id === id)?.name || 'Stylist');
    const current = byWho.get(id) || { id, name, amount: 0, visits: 0 };
    current.amount += amountOf(booking);
    current.visits += 1;
    byWho.set(id, current);
  }
  const whoRows = Array.from(byWho.values()).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));

  return {
    taken,
    atSalon,
    online,
    stillDue,
    doneCount,
    noShowCount,
    cancelledCount,
    leftCount,
    visitCount: visible.length,
    whoRows,
    hasMoneyActivity: taken > 0 || stillDue > 0 || visible.length > 0 || cancelledCount > 0,
  };
}

export function istMonthString(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).format(date);
}

/** Monday–Sunday IST week containing `when` (default now). Dates are YYYY-MM-DD. */
export function istWeekBounds(when: Date = new Date()): { start: string; endExclusive: string } {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(when);
  const [y, m, d] = today.split('-').map(Number);
  // Use noon UTC so weekday math stays on the IST calendar day.
  const anchor = new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0));
  const weekday = anchor.getUTCDay(); // 0 Sun … 6 Sat
  const daysFromMonday = (weekday + 6) % 7;
  const monday = new Date(anchor);
  monday.setUTCDate(monday.getUTCDate() - daysFromMonday);
  const nextMonday = new Date(monday);
  nextMonday.setUTCDate(nextMonday.getUTCDate() + 7);
  const iso = (value: Date) => value.toISOString().slice(0, 10);
  return { start: iso(monday), endExclusive: iso(nextMonday) };
}

export function bookingIstDate(booking: { start_at?: string }): string | null {
  if (!booking.start_at) return null;
  const when = new Date(booking.start_at);
  if (Number.isNaN(when.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(when);
}

export function bookingsInIstWeek(bookings: any[], when: Date = new Date()) {
  const { start, endExclusive } = istWeekBounds(when);
  return bookings.filter((booking) => {
    const day = bookingIstDate(booking);
    return Boolean(day && day >= start && day < endExclusive);
  });
}

export function shiftMonth(yyyyMm: string, delta: number): string {
  const [yearRaw, monthRaw] = yyyyMm.split('-').map(Number);
  const year = yearRaw || 1970;
  const monthIndex = (monthRaw || 1) - 1 + delta;
  const shifted = new Date(Date.UTC(year, monthIndex, 1));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function monthLabel(yyyyMm: string, opts?: { short?: boolean }): string {
  const [year, month] = yyyyMm.split('-').map(Number);
  if (!year || !month) return yyyyMm;
  const when = new Date(Date.UTC(year, month - 1, 1));
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'UTC',
    month: opts?.short ? 'short' : 'long',
    year: 'numeric',
  }).format(when);
}

function bookingsByIstDate(bookings: any[]): Map<string, any[]> {
  const byDate = new Map<string, any[]>();
  for (const booking of bookings) {
    if (!booking?.start_at) continue;
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(booking.start_at));
    const list = byDate.get(date) || [];
    list.push(booking);
    byDate.set(date, list);
  }
  return byDate;
}

export function buildMonthDayRows(bookings: any[]): MonthDayRow[] {
  return Array.from(bookingsByIstDate(bookings).entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, dayBookings]) => {
      const report = buildDayReport(dayBookings);
      const when = new Date(`${date}T12:00:00+05:30`);
      const label = new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      }).format(when);
      return {
        date,
        label,
        taken: report.taken,
        stillDue: report.stillDue,
        doneCount: report.doneCount,
        visitCount: report.visitCount,
      };
    });
}

export type MonthCalendarCell = {
  date: string | null;
  day: number | null;
  taken: number;
  stillDue: number;
  visitCount: number;
  isToday: boolean;
  isFuture: boolean;
};

/** Mon-first weeks for an IST calendar month. Leading/trailing blanks use date null. */
export function buildMonthCalendar(yyyyMm: string, bookings: any[], todayIso = ''): MonthCalendarCell[][] {
  const [year, month] = yyyyMm.split('-').map(Number);
  if (!year || !month) return [];
  const byDate = bookingsByIstDate(bookings);
  const first = new Date(`${yyyyMm}-01T12:00:00+05:30`);
  // JS: 0=Sun … 6=Sat → Mon-first index 0=Mon
  const lead = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();
  const cells: MonthCalendarCell[] = [];
  for (let i = 0; i < lead; i += 1) {
    cells.push({ date: null, day: null, taken: 0, stillDue: 0, visitCount: 0, isToday: false, isFuture: false });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${yyyyMm}-${String(day).padStart(2, '0')}`;
    const report = buildDayReport(byDate.get(date) || []);
    cells.push({
      date,
      day,
      taken: report.taken,
      stillDue: report.stillDue,
      visitCount: report.visitCount,
      isToday: Boolean(todayIso) && date === todayIso,
      isFuture: Boolean(todayIso) && date > todayIso,
    });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ date: null, day: null, taken: 0, stillDue: 0, visitCount: 0, isToday: false, isFuture: false });
  }
  const weeks: MonthCalendarCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** Compact rupee for calendar cells, e.g. ₹1.2k */
export function inrShort(amount: number): string {
  const value = Math.round(Number(amount) || 0);
  // Keep calendar cells narrow: prefer short forms once past 3 digits.
  if (value >= 100000) {
    const lakhs = value / 100000;
    return `₹${lakhs >= 10 || value % 100000 === 0 ? Math.round(lakhs) : lakhs.toFixed(1)}L`;
  }
  if (value >= 1000) {
    const thousands = value / 1000;
    return `₹${value % 1000 === 0 || thousands >= 10 ? Math.round(thousands) : thousands.toFixed(1)}k`;
  }
  return `₹${value}`;
}
