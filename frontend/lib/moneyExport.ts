import { buildDayReport, buildMonthDayRows, inr, monthLabel, type DayReport, type MonthDayRow } from './ownerDesk';

export type MoneyExportInput = {
  salonName: string;
  monthKey: string;
  bookings: any[];
  staff?: { id: string; name: string }[];
};

function csvEscape(value: string | number): string {
  const text = String(value ?? '');
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function statusLabel(booking: any): string {
  if (booking.status === 'no_show') return 'Did not come';
  if (booking.status === 'cancelled') return 'Cancelled';
  if (booking.status === 'done') return 'Done';
  if (booking.status === 'pending_payment') return 'Pending payment';
  return 'Confirmed';
}

function paymentLabel(booking: any): string {
  if (booking.payment_status === 'collected') return 'Collected at salon';
  if (booking.payment_status === 'paid') return 'Paid online';
  if (booking.payment_status === 'due') return 'Due';
  return booking.payment_status || '';
}

export function buildMonthCsv({ salonName, monthKey, bookings }: MoneyExportInput): string {
  const report = buildDayReport(bookings);
  const days = buildMonthDayRows(bookings);
  const label = monthLabel(monthKey);
  const lines: string[] = [];
  lines.push(['Salon', 'Month', 'Taken', 'At salon', 'Online', 'Still due', 'Done', 'No show', 'Visits']
    .map(csvEscape).join(','));
  lines.push([
    salonName || 'Salon',
    label,
    report.taken,
    report.atSalon,
    report.online,
    report.stillDue,
    report.doneCount,
    report.noShowCount,
    report.visitCount,
  ].map(csvEscape).join(','));
  lines.push('');
  lines.push(['Date', 'Visits', 'Done', 'Taken', 'Still due'].map(csvEscape).join(','));
  for (const day of [...days].reverse()) {
    lines.push([day.date, day.visitCount, day.doneCount, day.taken, day.stillDue].map(csvEscape).join(','));
  }
  lines.push('');
  lines.push(['Date', 'Time IST', 'Customer', 'Phone', 'Service', 'Amount', 'Status', 'Payment', 'Source', 'Stylist']
    .map(csvEscape).join(','));
  const listed = bookings.slice().sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());
  for (const booking of listed) {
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

export function buildMonthPdfHtml({ salonName, monthKey, bookings, staff = [] }: MoneyExportInput): string {
  const report = buildDayReport(bookings, staff as any);
  const days = buildMonthDayRows(bookings);
  const label = monthLabel(monthKey);
  const listed = bookings
    .slice()
    .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());

  const dayRows = [...days].reverse().map((day) => `
    <tr>
      <td>${escapeHtml(day.label)}</td>
      <td>${day.visitCount}</td>
      <td>${day.doneCount}</td>
      <td>${escapeHtml(inr(day.taken))}</td>
      <td>${escapeHtml(inr(day.stillDue))}</td>
    </tr>`).join('');

  const visitRows = listed.map((booking) => {
    const when = booking.start_at ? new Date(booking.start_at) : null;
    const date = when
      ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }).format(when)
      : '';
    const time = when
      ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true }).format(when)
      : '';
    return `
    <tr>
      <td>${escapeHtml(date)}</td>
      <td>${escapeHtml(time)}</td>
      <td>${escapeHtml(booking.customer_name || '')}</td>
      <td>${escapeHtml(booking.service_name_snapshot || '')}</td>
      <td>${escapeHtml(inr(Number(booking.price_snapshot || 0)))}</td>
      <td>${escapeHtml(statusLabel(booking))}</td>
      <td>${escapeHtml(paymentLabel(booking))}</td>
    </tr>`;
  }).join('');

  const whoRows = report.whoRows.map((row) => `
    <tr>
      <td>${escapeHtml(row.name)}</td>
      <td>${row.visits}</td>
      <td>${escapeHtml(inr(row.amount))}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Spalon Money · ${escapeHtml(label)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1E2C26; padding: 28px; }
    h1 { font-size: 22px; margin: 0 0 4px; }
    h2 { font-size: 15px; margin: 22px 0 8px; }
    .muted { color: #5E5952; font-size: 13px; margin: 0 0 16px; }
    .cards { display: flex; gap: 10px; flex-wrap: wrap; margin: 12px 0 8px; }
    .card { background: #F7F1E8; border-radius: 12px; padding: 10px 12px; min-width: 110px; }
    .card b { display: block; font-size: 16px; }
    .card span { color: #5E5952; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border-bottom: 1px solid #E8E0D3; padding: 7px 6px; text-align: left; vertical-align: top; }
    th { color: #5E5952; font-weight: 600; }
    .footer { margin-top: 24px; color: #8A837A; font-size: 11px; }
  </style>
</head>
<body>
  <h1>Money · ${escapeHtml(label)}</h1>
  <p class="muted">${escapeHtml(salonName || 'Salon')} · Spalon month report</p>
  <div class="cards">
    <div class="card"><b>${escapeHtml(inr(report.taken))}</b><span>Taken</span></div>
    <div class="card"><b>${escapeHtml(inr(report.stillDue))}</b><span>Still due</span></div>
    <div class="card"><b>${report.doneCount}</b><span>Done</span></div>
    <div class="card"><b>${report.noShowCount}</b><span>No show</span></div>
    <div class="card"><b>${report.visitCount}</b><span>Visits</span></div>
  </div>
  <p class="muted">At salon ${escapeHtml(inr(report.atSalon))}${report.online > 0 ? ` · Online ${escapeHtml(inr(report.online))}` : ''}</p>

  <h2>Who brought money</h2>
  ${whoRows
    ? `<table><thead><tr><th>Name</th><th>Visits</th><th>Taken</th></tr></thead><tbody>${whoRows}</tbody></table>`
    : '<p class="muted">No collected money in this month.</p>'}

  <h2>By day</h2>
  ${dayRows
    ? `<table><thead><tr><th>Day</th><th>Visits</th><th>Done</th><th>Taken</th><th>Still due</th></tr></thead><tbody>${dayRows}</tbody></table>`
    : '<p class="muted">No visits in this month.</p>'}

  <h2>Visits</h2>
  ${visitRows
    ? `<table><thead><tr><th>Date</th><th>Time</th><th>Customer</th><th>Service</th><th>Amount</th><th>Status</th><th>Payment</th></tr></thead><tbody>${visitRows}</tbody></table>`
    : '<p class="muted">No visits in this month.</p>'}

  <p class="footer">Generated by Spalon · amounts in INR</p>
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function monthExportBasename(monthKey: string, salonName: string): string {
  const safeSalon = (salonName || 'salon').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'salon';
  return `spalon-money-${safeSalon}-${monthKey}`;
}

/** Browser-friendly PDF bytes (jsPDF). Prefer HTML+expo-print on native. */
export async function buildMonthPdfBytes(input: MoneyExportInput): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf');
  const report = buildDayReport(input.bookings, input.staff as any);
  const days = buildMonthDayRows(input.bookings);
  const label = monthLabel(input.monthKey);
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

  line(`Money · ${label}`, 18, 'bold');
  line(`${input.salonName || 'Salon'} · Spalon month report`, 11);
  y += 6;
  line(`Taken ${inr(report.taken)} · Still due ${inr(report.stillDue)} · Done ${report.doneCount} · No show ${report.noShowCount} · Visits ${report.visitCount}`, 11, 'bold');
  line(`At salon ${inr(report.atSalon)}${report.online > 0 ? ` · Online ${inr(report.online)}` : ''}`);
  y += 8;

  line('Who brought money', 13, 'bold');
  if (!report.whoRows.length) line('No collected money in this month.');
  for (const row of report.whoRows) {
    line(`${row.name} · ${row.visits} · ${inr(row.amount)}`);
  }
  y += 8;

  line('By day', 13, 'bold');
  if (!days.length) line('No visits in this month.');
  for (const day of [...days].reverse()) {
    line(`${day.label} · visits ${day.visitCount} · done ${day.doneCount} · taken ${inr(day.taken)} · due ${inr(day.stillDue)}`);
  }
  y += 8;

  line('Visits', 13, 'bold');
  const listed = input.bookings.slice().sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());
  if (!listed.length) line('No visits in this month.');
  for (const booking of listed) {
    const when = booking.start_at ? new Date(booking.start_at) : null;
    const date = when
      ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }).format(when)
      : '';
    const time = when
      ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true }).format(when)
      : '';
    line(`${date} ${time} · ${booking.customer_name || ''} · ${booking.service_name_snapshot || ''} · ${inr(Number(booking.price_snapshot || 0))} · ${statusLabel(booking)} · ${paymentLabel(booking)}`);
  }
  y += 10;
  line('Generated by Spalon · amounts in INR', 9);

  const buffer = doc.output('arraybuffer');
  return new Uint8Array(buffer);
}

export type { DayReport, MonthDayRow };
