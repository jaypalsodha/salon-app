import { createElement, useCallback, useMemo, useState, type ChangeEvent, type CSSProperties } from 'react';
import { ActivityIndicator, Platform, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { api, bearer } from '../../lib/api';
import { clearSecret } from '../../lib/session';
import { useScreenHeader } from '../../lib/screenHeader';
import { font } from '../../lib/theme';
import { Banner } from '../../components/Banner';
import { ScreenHeader } from '../../components/ScreenHeader';
import { inr, istMonthString, monthLabel, shiftMonth } from '../../lib/ownerDesk';
import {
  AdminReportResponse,
  AdminReportTrendPoint,
  adminReportBasename,
  buildAdminReportCsv,
  buildAdminReportPdfBytes,
} from '../../lib/adminReports';
import { savePdfBytes, saveTextExport } from '../../lib/saveExport';

function TrendChart({ points }: { points: AdminReportTrendPoint[] }) {
  const maxTaken = Math.max(1, ...points.map((point) => point.taken));
  const maxVisits = Math.max(1, ...points.map((point) => point.visit_count));
  return (
    <View style={styles.chartCard}>
      <Text style={styles.sectionTitle}>Last 6 months</Text>
      <Text style={styles.help}>Dark bars = Taken. Light bars = visits (scaled).</Text>
      <View style={styles.chartRow}>
        {points.map((point) => {
          const takenHeight = Math.max(6, Math.round((point.taken / maxTaken) * 110));
          const visitHeight = Math.max(4, Math.round((point.visit_count / maxVisits) * 110));
          const short = monthLabel(point.month).split(' ')[0]?.slice(0, 3) || point.month;
          return (
            <View key={point.month} style={styles.chartCol}>
              <View style={styles.chartBars}>
                <View style={[styles.chartBarTaken, { height: takenHeight }]} />
                <View style={[styles.chartBarVisits, { height: visitHeight }]} />
              </View>
              <Text style={styles.chartLabel}>{short}</Text>
              <Text style={styles.chartValue}>{point.taken ? inr(point.taken) : '—'}</Text>
              <Text style={styles.chartMeta}>{point.visit_count}v</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function WebMonthInput({ value, max, onChange }: { value: string; max: string; onChange: (value: string) => void }) {
  return createElement('input', {
    type: 'month',
    value,
    max,
    'aria-label': 'Choose month',
    onChange: (event: ChangeEvent<HTMLInputElement>) => onChange(event.currentTarget.value),
    style: {
      position: 'absolute',
      inset: 0,
      width: '100%',
      height: '100%',
      opacity: 0,
      cursor: 'pointer',
      zIndex: 1,
      border: 'none',
      background: 'transparent',
    } as CSSProperties,
  });
}

export default function AdminReports() {
  const router = useRouter();
  const thisMonth = istMonthString();
  const [monthKey, setMonthKey] = useState(thisMonth);
  const [report, setReport] = useState<AdminReportResponse | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState<'csv' | 'pdf' | ''>('');
  useScreenHeader({ headerShown: false, title: 'Platform reports', headerTitle: 'Platform reports' });

  const load = useCallback(async (key: string) => {
    setLoading(true);
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const res = await api<AdminReportResponse>(`/api/admin/reports?month=${encodeURIComponent(key)}`, { headers });
    if (res.status === 401) {
      await clearSecret('owner_token');
      router.replace('/owner/login');
      return;
    }
    if (!res.ok || !res.data?.summary) {
      setError(res.error || 'Could not load platform report');
      setReport(null);
      setLoading(false);
      return;
    }
    setError('');
    setReport(res.data);
    setLoading(false);
  }, [router]);

  useFocusEffect(useCallback(() => {
    load(monthKey);
  }, [load, monthKey]));

  const changeMonth = (next: string) => {
    if (!/^\d{4}-\d{2}$/.test(next) || next > thisMonth) return;
    setMonthKey(next);
    setNotice('');
  };

  const exportReport = async (kind: 'csv' | 'pdf') => {
    if (!report || exporting) return;
    setExporting(kind);
    setError('');
    try {
      const base = adminReportBasename(report.month);
      if (kind === 'csv') {
        await saveTextExport(`${base}.csv`, buildAdminReportCsv(report), 'text/csv;charset=utf-8');
        setNotice(Platform.OS === 'web' ? 'CSV downloaded' : 'CSV ready to share');
      } else {
        await savePdfBytes(`${base}.pdf`, await buildAdminReportPdfBytes(report));
        setNotice(Platform.OS === 'web' ? 'PDF downloaded' : 'PDF ready to share');
      }
    } catch (err) {
      setNotice('');
      setError(err instanceof Error ? err.message : 'Could not export this report');
    } finally {
      setExporting('');
    }
  };

  const label = useMemo(() => monthLabel(monthKey), [monthKey]);
  const summary = report?.summary;

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader
        kicker="SPALON ADMIN"
        title="Platform reports"
        backLabel="Back to admin dashboard"
        fallback="/owner/admin"
        markSize={34}
      />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(monthKey); setRefreshing(false); }} />}
      >
        <Text style={styles.lede}>Month totals across live and pending non-demo salons. CSV includes phones for ops; PDF omits phones.</Text>

        <View style={styles.monthRow}>
          <TouchableOpacity style={styles.dayNav} onPress={() => changeMonth(shiftMonth(monthKey, -1))} accessibilityRole="button" accessibilityLabel="Previous month">
            <Ionicons name="chevron-back" size={20} color="#1E2C26" />
          </TouchableOpacity>
          <View style={[styles.monthBanner, Platform.OS === 'web' && styles.monthBannerWeb]}>
            <Text style={styles.monthBannerText}>{label}</Text>
            {Platform.OS === 'web' ? (
              <>
                <Ionicons name="calendar-outline" size={18} color="#1E2C26" />
                <WebMonthInput value={monthKey} max={thisMonth} onChange={changeMonth} />
              </>
            ) : null}
          </View>
          <TouchableOpacity
            style={[styles.dayNav, monthKey >= thisMonth && styles.disabled]}
            onPress={() => changeMonth(shiftMonth(monthKey, 1))}
            disabled={monthKey >= thisMonth}
            accessibilityRole="button"
            accessibilityLabel="Next month"
          >
            <Ionicons name="chevron-forward" size={20} color={monthKey >= thisMonth ? '#B0A89E' : '#1E2C26'} />
          </TouchableOpacity>
          {monthKey !== thisMonth ? (
            <TouchableOpacity style={styles.todayButton} onPress={() => changeMonth(thisMonth)} accessibilityRole="button">
              <Text style={styles.todayButtonText}>This month</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.chipRow}>
          <TouchableOpacity style={[styles.chip, monthKey === thisMonth && styles.chipOn]} onPress={() => changeMonth(thisMonth)} accessibilityRole="button">
            <Text style={[styles.chipText, monthKey === thisMonth && styles.chipTextOn]}>This month</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.chip, monthKey === shiftMonth(thisMonth, -1) && styles.chipOn]}
            onPress={() => changeMonth(shiftMonth(thisMonth, -1))}
            accessibilityRole="button"
          >
            <Text style={[styles.chipText, monthKey === shiftMonth(thisMonth, -1) && styles.chipTextOn]}>Last month</Text>
          </TouchableOpacity>
        </View>

        <Banner message={error} />
        <Banner message={notice} tone="success" />
        {loading ? <ActivityIndicator color="#1E2C26" style={{ marginTop: 16 }} /> : null}

        {!loading && summary ? (
          <>
            <View style={styles.exportRow}>
              <TouchableOpacity
                style={[styles.exportBtn, Boolean(exporting) && styles.disabled]}
                disabled={Boolean(exporting)}
                onPress={() => exportReport('csv')}
                accessibilityRole="button"
                accessibilityLabel="Export CSV"
              >
                <Ionicons name="download-outline" size={18} color="#1E2C26" />
                <Text style={styles.exportBtnText}>{exporting === 'csv' ? 'CSV…' : 'Export CSV'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.exportBtn, styles.exportBtnPrimary, Boolean(exporting) && styles.disabled]}
                disabled={Boolean(exporting)}
                onPress={() => exportReport('pdf')}
                accessibilityRole="button"
                accessibilityLabel="Export PDF"
              >
                <Ionicons name="document-text-outline" size={18} color="#F7F1E8" />
                <Text style={styles.exportBtnTextOn}>{exporting === 'pdf' ? 'PDF…' : 'Export PDF'}</Text>
              </TouchableOpacity>
            </View>

            {report?.trend?.length ? <TrendChart points={report.trend} /> : null}

            <View style={styles.poster}>
              <Text style={styles.posterLabel}>Taken · {label}</Text>
              <Text style={styles.posterAmount}>{inr(summary.taken)}</Text>
              <Text style={styles.posterSplit}>
                At salon {inr(summary.at_salon)}
                {summary.online > 0 ? ` · Online ${inr(summary.online)}` : ''}
              </Text>
              <View style={styles.posterRow}>
                <View style={styles.posterChip}>
                  <Text style={styles.posterChipValue}>{inr(summary.still_due)}</Text>
                  <Text style={styles.posterChipLabel}>Still due</Text>
                </View>
                <View style={styles.posterChip}>
                  <Text style={styles.posterChipValue}>{summary.done_count}</Text>
                  <Text style={styles.posterChipLabel}>Done</Text>
                </View>
                <View style={styles.posterChip}>
                  <Text style={styles.posterChipValue}>{summary.no_show_count}</Text>
                  <Text style={styles.posterChipLabel}>No show</Text>
                </View>
                <View style={styles.posterChip}>
                  <Text style={styles.posterChipValue}>{summary.cancelled_count}</Text>
                  <Text style={styles.posterChipLabel}>Cancelled</Text>
                </View>
              </View>
              <Text style={styles.help}>{summary.visit_count} visits this month{report?.truncated ? ' · list may be truncated' : ''}</Text>
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>By salon</Text>
              {!report?.salons.length ? <Text style={styles.help}>No visits in this month.</Text> : null}
              {report?.salons.map((salon) => (
                <TouchableOpacity
                  key={salon.salon_id}
                  style={styles.row}
                  onPress={() => router.push({ pathname: '/owner/admin-salon', params: { id: salon.salon_id } })}
                  accessibilityRole="button"
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{salon.salon_name}</Text>
                    <Text style={styles.help}>{salon.visit_count} visits · Due {inr(salon.still_due)}</Text>
                  </View>
                  <Text style={styles.rowAmount}>{inr(salon.taken)}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>By day</Text>
              {!report?.days.length ? <Text style={styles.help}>No visits in this month.</Text> : null}
              {report?.days.map((day) => (
                <View key={day.date} style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{day.date}</Text>
                    <Text style={styles.help}>{day.visit_count} visits · Cancelled {day.cancelled_count}</Text>
                  </View>
                  <Text style={styles.rowAmount}>{inr(day.taken)}</Text>
                </View>
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  content: { padding: 20, paddingTop: 8, paddingBottom: 40, gap: 14 },
  lede: { color: '#5E5952', fontFamily: font.regular, lineHeight: 21 },
  monthRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dayNav: { width: 42, height: 42, borderRadius: 16, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', alignItems: 'center', justifyContent: 'center' },
  monthBanner: { flex: 1, minHeight: 42, borderRadius: 16, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', paddingHorizontal: 12, justifyContent: 'center', gap: 4 },
  monthBannerWeb: { position: 'relative', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthBannerText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 15 },
  todayButton: { backgroundColor: '#D5E6D8', borderRadius: 14, paddingHorizontal: 12, minHeight: 42, justifyContent: 'center' },
  todayButtonText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  chipRow: { flexDirection: 'row', gap: 8 },
  chip: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 16, paddingHorizontal: 14, minHeight: 40, justifyContent: 'center' },
  chipOn: { backgroundColor: '#1E2C26', borderColor: '#1E2C26' },
  chipText: { color: '#1E2C26', fontFamily: font.semibold },
  chipTextOn: { color: '#F7F1E8' },
  exportRow: { flexDirection: 'row', gap: 8 },
  exportBtn: { flex: 1, minHeight: 48, borderRadius: 16, borderWidth: 1, borderColor: '#E8E0D3', backgroundColor: '#FFFEFB', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  exportBtnPrimary: { backgroundColor: '#1E2C26', borderColor: '#1E2C26' },
  exportBtnText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  exportBtnTextOn: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 14 },
  chartCard: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 22, padding: 16, gap: 10 },
  chartRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 6, minHeight: 160 },
  chartCol: { flex: 1, alignItems: 'center', gap: 4 },
  chartBars: { height: 120, width: '100%', flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', gap: 3 },
  chartBarTaken: { width: 10, borderRadius: 6, backgroundColor: '#1E2C26' },
  chartBarVisits: { width: 10, borderRadius: 6, backgroundColor: '#D5E6D8' },
  chartLabel: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 11 },
  chartValue: { color: '#5E5952', fontFamily: font.medium, fontSize: 10 },
  chartMeta: { color: '#8A837A', fontFamily: font.regular, fontSize: 10 },
  poster: { backgroundColor: '#1E2C26', borderRadius: 22, padding: 18, gap: 8 },
  posterLabel: { color: '#D5E6D8', fontFamily: font.semibold, fontSize: 13 },
  posterAmount: { color: '#F7F1E8', fontFamily: font.extrabold, fontSize: 34, letterSpacing: -0.8 },
  posterSplit: { color: '#D5E6D8', fontFamily: font.regular },
  posterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  posterChip: { backgroundColor: '#2A3B33', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, minWidth: '45%', flexGrow: 1 },
  posterChipValue: { color: '#F7F1E8', fontFamily: font.bold, fontSize: 16 },
  posterChipLabel: { color: '#B7C4BC', fontFamily: font.medium, fontSize: 12, marginTop: 2 },
  section: { backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#E8E0D3', borderRadius: 22, padding: 16, gap: 10 },
  sectionTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 18 },
  help: { color: '#5E5952', fontFamily: font.regular, lineHeight: 19 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#F0EAE0' },
  rowTitle: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 15 },
  rowAmount: { color: '#1E2C26', fontFamily: font.bold, fontSize: 15 },
  disabled: { opacity: 0.45 },
});
