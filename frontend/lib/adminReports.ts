import { inr, monthLabel } from './ownerDesk';

export type AdminReportSummary = {
  taken: number;
  at_salon: number;
  online: number;
  still_due: number;
  done_count: number;
  no_show_count: number;
  cancelled_count: number;
  visit_count: number;
};

export type AdminReportDay = AdminReportSummary & { date: string };

export type AdminReportSalon = AdminReportSummary & {
  salon_id: string;
  salon_name: string;
};

export type AdminReportBooking = {
  id: string;
  salon_id?: string;
  start_at?: string;
  customer_name?: string;
  customer_phone?: string;
  service_name_snapshot?: string;
  price_snapshot?: number;
  status?: string;
  payment_status?: string;
  source?: string;
  staff_name?: string;
};

export type AdminReportTrendPoint = AdminReportSummary & { month: string };

export type AdminReportResponse = {
  month: string;
  summary: AdminReportSummary;
  days: AdminReportDay[];
  salons: AdminReportSalon[];
  bookings: AdminReportBooking[];
  trend?: AdminReportTrendPoint[];
  truncated?: boolean;
};

function csvEscape(value: string | number): string {
  const text = String(value ?? '');
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function statusLabel(booking: AdminReportBooking): string {
  if (booking.status === 'no_show') return 'Did not come';
  if (booking.status === 'cancelled') return 'Cancelled';
  if (booking.status === 'done') return 'Done';
  if (booking.status === 'pending_payment') return 'Pending payment';
  return 'Confirmed';
}

function paymentLabel(booking: AdminReportBooking): string {
  if (booking.payment_status === 'collected') return 'Collected at salon';
  if (booking.payment_status === 'paid') return 'Paid online';
  if (booking.payment_status === 'due') return 'Due';
  return booking.payment_status || '';
}

function salonNameFor(booking: AdminReportBooking, salons: AdminReportSalon[]): string {
  const match = salons.find((row) => row.salon_id === booking.salon_id);
  return match?.salon_name || 'Salon';
}

export function adminReportBasename(monthKey: string): string {
  return `spalon-admin-report-${monthKey}`;
}

export function buildAdminReportCsv(report: AdminReportResponse): string {
  const label = monthLabel(report.month);
  const lines: string[] = [];
  lines.push(['Scope', 'Month', 'Taken', 'At salon', 'Online', 'Still due', 'Done', 'No show', 'Cancelled', 'Visits']
    .map(csvEscape).join(','));
  lines.push([
    'All salons (non-demo)',
    label,
    report.summary.taken,
    report.summary.at_salon,
    report.summary.online,
    report.summary.still_due,
    report.summary.done_count,
    report.summary.no_show_count,
    report.summary.cancelled_count,
    report.summary.visit_count,
  ].map(csvEscape).join(','));
  lines.push('');
  lines.push(['Date', 'Visits', 'Done', 'Taken', 'Still due', 'Cancelled'].map(csvEscape).join(','));
  for (const day of [...report.days].reverse()) {
    lines.push([
      day.date,
      day.visit_count,
      day.done_count,
      day.taken,
      day.still_due,
      day.cancelled_count,
    ].map(csvEscape).join(','));
  }
  lines.push('');
  lines.push(['Salon', 'Visits', 'Done', 'Taken', 'Still due', 'Cancelled'].map(csvEscape).join(','));
  for (const salon of report.salons) {
    lines.push([
      salon.salon_name,
      salon.visit_count,
      salon.done_count,
      salon.taken,
      salon.still_due,
      salon.cancelled_count,
    ].map(csvEscape).join(','));
  }
  lines.push('');
  lines.push(['Date', 'Time IST', 'Salon', 'Customer', 'Phone', 'Service', 'Amount', 'Status', 'Payment', 'Source', 'Stylist']
    .map(csvEscape).join(','));
  for (const booking of report.bookings) {
    const when = booking.start_at ? new Date(booking.start_at) : null;
    const date = when
      ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(when)
      : '';
    const time = when
      ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true }).format(when)
      : '';
    lines.push([
      date,
      time,
      salonNameFor(booking, report.salons),
      booking.customer_name || '',
      booking.customer_phone || '',
      booking.service_name_snapshot || '',
      Number(booking.price_snapshot || 0),
      statusLabel(booking),
      paymentLabel(booking),
      booking.source === 'walk_in' ? 'Walk-in' : 'Booking',
      booking.staff_name || '',
    ].map(csvEscape).join(','));
  }
  return `\uFEFF${lines.join('\n')}`;
}

export async function buildAdminReportPdfBytes(report: AdminReportResponse): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf');
  const label = monthLabel(report.month);
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const margin = 40;
  const width = doc.internal.pageSize.getWidth();
  let y = margin;

  const line = (text: string, size = 11, style: 'normal' | 'bold' = 'normal') => {
    if (y > doc.internal.pageSize.getHeight() - margin) {
      doc.addPage();
      y = margin;
    }
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    const wrapped = doc.splitTextToSize(text, width - margin * 2);
    doc.text(wrapped, margin, y);
    y += wrapped.length * (size + 3);
  };

  line(`Spalon ops · ${label}`, 18, 'bold');
  line('Platform report · non-demo salons', 11);
  y += 6;
  line(
    `Taken ${inr(report.summary.taken)} · Still due ${inr(report.summary.still_due)} · Done ${report.summary.done_count} · No show ${report.summary.no_show_count} · Cancelled ${report.summary.cancelled_count} · Visits ${report.summary.visit_count}`,
    11,
    'bold',
  );
  line(`At salon ${inr(report.summary.at_salon)}${report.summary.online > 0 ? ` · Online ${inr(report.summary.online)}` : ''}`);
  if (report.truncated) line('Note: visit list may be truncated at the report cap.');
  y += 8;

  line('By salon', 13, 'bold');
  if (!report.salons.length) line('No visits in this month.');
  for (const salon of report.salons.slice(0, 40)) {
    line(`${salon.salon_name} · visits ${salon.visit_count} · taken ${inr(salon.taken)} · due ${inr(salon.still_due)}`);
  }
  y += 8;

  line('By day', 13, 'bold');
  if (!report.days.length) line('No visits in this month.');
  for (const day of [...report.days].reverse()) {
    line(`${day.date} · visits ${day.visit_count} · taken ${inr(day.taken)} · due ${inr(day.still_due)} · cancelled ${day.cancelled_count}`);
  }
  y += 8;

  line('Visits (no phone on PDF)', 13, 'bold');
  if (!report.bookings.length) line('No visits in this month.');
  for (const booking of report.bookings) {
    const when = booking.start_at ? new Date(booking.start_at) : null;
    const date = when
      ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }).format(when)
      : '';
    const time = when
      ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true }).format(when)
      : '';
    line(`${date} ${time} · ${salonNameFor(booking, report.salons)} · ${booking.customer_name || ''} · ${booking.service_name_snapshot || ''} · ${inr(Number(booking.price_snapshot || 0))} · ${statusLabel(booking)}`);
  }
  y += 10;
  line('Generated by Spalon admin · amounts in INR · internal ops use', 9);

  const buffer = doc.output('arraybuffer');
  return new Uint8Array(buffer);
}
