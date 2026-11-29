import { View, Text, StyleSheet, ScrollView, RefreshControl, TouchableOpacity, ActivityIndicator, Platform, Modal, Pressable, TextInput, Keyboard, useWindowDimensions, InputAccessoryView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { createElement, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ComponentRef, type CSSProperties } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useScreenHeader } from '../../../lib/screenHeader';
import { api, bearer } from '../../../lib/api';
import { font } from '../../../lib/theme';
import { istDateString } from '../../../lib/time';
import {
  asStaff,
  buildDayReport,
  buildMonthCalendar,
  buildMonthDayRows,
  deskClock,
  inr,
  inrShort,
  isMoneyDue,
  isPaymentTaken,
  istMonthString,
  monthLabel,
  shiftMonth,
  type SalonDesk,
} from '../../../lib/ownerDesk';
import { buildMonthCsv, buildMonthPdfBytes, buildMonthPdfHtml, monthExportBasename } from '../../../lib/moneyExport';
import { saveHtmlPdfExport, savePdfBytes, saveTextExport } from '../../../lib/saveExport';
import { Banner } from '../../../components/Banner';
import { OwnerDateTimeField } from '../../../components/OwnerDateTimeField';
import { ScreenHeader } from '../../../components/ScreenHeader';

const COLLECT_AMOUNT_ACCESSORY = 'spalon-money-collect-amount-done';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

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

type RangeMode = 'day' | 'month';

/**
 * Day close = end-of-day cash check, past days, and any past/current month totals.
 * Big number first. Details below.
 */
export default function DayClose() {
  const router = useRouter();
  const todayDate = istDateString(new Date());
  const thisMonth = istMonthString(new Date());
  const [range, setRange] = useState<RangeMode>('day');
  const [date, setDate] = useState(todayDate);
  const [monthKey, setMonthKey] = useState(thisMonth);
  const [bookings, setBookings] = useState<any[]>([]);
  const [salonName, setSalonName] = useState('');
  const [salon, setSalon] = useState<Pick<SalonDesk, 'id' | 'staff'> | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [moneyOnly, setMoneyOnly] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [exporting, setExporting] = useState<'csv' | 'pdf' | ''>('');
  const [collectBooking, setCollectBooking] = useState<any | null>(null);
  const [collectAmount, setCollectAmount] = useState('');
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const request = useRef(0);
  const amountRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  useScreenHeader({ headerShown: false, title: 'Money', headerTitle: 'Money' });

  const hasTeam = Boolean(salon && salon.staff.length > 0);
  const isDay = range === 'day';
  const isToday = isDay && date === todayDate;
  const isThisMonth = !isDay && monthKey === thisMonth;
  const activeMonthLabel = monthLabel(monthKey, { short: true });

  const load = useCallback(async () => {
    const ticket = ++request.current;
    const { token, headers } = await bearer('owner_token');
    if (!token) {
      router.replace('/owner/login');
      return;
    }
    const query = range === 'day' ? `date=${date}` : `month=${monthKey}`;
    const [res, me] = await Promise.all([
      api<any[]>(`/api/owner/bookings?${query}`, { headers }),
      api<{ salon?: { id?: string; name?: string; staff?: unknown } }>('/api/owner/me', { headers }),
    ]);
    if (ticket !== request.current) return;
    if (res.status === 401 || me.status === 401) {
      router.replace('/owner/login');
      return;
    }
    if (!res.ok || !me.ok) {
      setError(!res.ok ? res.error : me.error);
      setLoading(false);
      return;
    }
    if (!Array.isArray(res.data) || !me.data || typeof me.data !== 'object') {
      setError('The server sent an unexpected response. Try again.');
      setLoading(false);
      return;
    }
    setError('');
    const found = me.data.salon;
    setSalonName(found?.name || '');
    setSalon(found?.id ? { id: found.id, staff: asStaff(found.staff) } : null);
    setBookings(Array.isArray(res.data) ? res.data : []);
    setLoading(false);
  }, [router, date, range, monthKey]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  useEffect(() => {
    if (!collectBooking) {
      setKeyboardHeight(0);
      return;
    }
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    const focusTimer = setTimeout(() => amountRef.current?.focus(), 280);
    return () => {
      showSub.remove();
      hideSub.remove();
      clearTimeout(focusTimer);
      setKeyboardHeight(0);
    };
  }, [collectBooking]);

  const openCollect = (booking: any) => {
    setCollectBooking(booking);
    setCollectAmount(String(booking.price_snapshot ?? 0));
  };

  const confirmCollect = async () => {
    if (!collectBooking) return;
    const parsed = Number(String(collectAmount).replace(/[^\d]/g, ''));
    if (!Number.isFinite(parsed) || parsed < 0) {
      setError('Enter a valid amount');
      return;
    }
    setBusyId(collectBooking.id);
    const { headers } = await bearer('owner_token');
    const res = await api(`/api/owner/bookings/${collectBooking.id}/collect`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount_inr: parsed }),
    });
    setBusyId('');
    if (!res.ok) {
      setError(res.error);
      setNotice('');
      return;
    }
    setCollectBooking(null);
    setCollectAmount('');
    Keyboard.dismiss();
    setError('');
    setNotice('Money recorded · Taken updated above');
    await load();
  };

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 3200);
    return () => clearTimeout(timer);
  }, [notice]);

  const dayReport = useMemo(
    () => buildDayReport(bookings, salon?.staff || []),
    [bookings, salon?.staff],
  );
  const monthDays = useMemo(() => (isDay ? [] : buildMonthDayRows(bookings)), [bookings, isDay]);
  const monthWeeks = useMemo(
    () => (isDay ? [] : buildMonthCalendar(monthKey, bookings, todayDate)),
    [bookings, isDay, monthKey, todayDate],
  );

  const visible = bookings
    .slice()
    .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime())
    .filter((booking) => booking.status !== 'cancelled');

  const unpaid = visible.filter((booking) => isMoneyDue(booking));
  const finished = visible.filter((booking) => booking.status === 'done' || booking.status === 'no_show');
  const list = moneyOnly ? unpaid : finished;

  const changeDate = (nextDate: string) => {
    if (nextDate > todayDate) return;
    setRange('day');
    setDate(nextDate);
    setBookings([]);
    setMoneyOnly(false);
    setNotice('');
    setLoading(true);
  };

  const shiftDate = (daysDelta: number) => {
    const base = new Date(`${date}T12:00:00+05:30`);
    base.setDate(base.getDate() + daysDelta);
    changeDate(istDateString(base));
  };

  const selectRange = (next: RangeMode) => {
    if (next === range) return;
    setRange(next);
    setBookings([]);
    setMoneyOnly(false);
    setNotice('');
    setError('');
    setLoading(true);
    if (next === 'day' && !date) setDate(todayDate);
    if (next === 'month') setMonthKey(thisMonth);
  };

  const changeMonth = (nextMonth: string) => {
    if (nextMonth > thisMonth) return;
    setRange('month');
    setMonthKey(nextMonth);
    setBookings([]);
    setMoneyOnly(false);
    setNotice('');
    setLoading(true);
  };

  const shiftMonthKey = (delta: number) => {
    changeMonth(shiftMonth(monthKey, delta));
  };

  const openDay = (day: string) => {
    changeDate(day);
  };

  const exportPayload = useMemo(() => ({
    salonName,
    monthKey,
    bookings,
    staff: salon?.staff || [],
  }), [salonName, monthKey, bookings, salon?.staff]);

  const exportMonth = async (kind: 'csv' | 'pdf') => {
    if (exporting) return;
    setExporting(kind);
    setError('');
    try {
      const base = monthExportBasename(monthKey, salonName);
      if (kind === 'csv') {
        await saveTextExport(`${base}.csv`, buildMonthCsv(exportPayload), 'text/csv;charset=utf-8');
        setNotice(Platform.OS === 'web' ? 'CSV downloaded' : 'CSV ready to share');
      } else if (Platform.OS === 'web') {
        await savePdfBytes(`${base}.pdf`, await buildMonthPdfBytes(exportPayload));
        setNotice('PDF downloaded');
      } else {
        await saveHtmlPdfExport(`${base}.pdf`, buildMonthPdfHtml(exportPayload));
        setNotice('PDF ready to share');
      }
    } catch (err) {
      setNotice('');
      setError(err instanceof Error ? err.message : 'Could not export this month');
    } finally {
      setExporting('');
    }
  };

  const takenLabel = isDay
    ? (isToday ? 'Taken today' : 'Taken this day')
    : (isThisMonth ? 'Taken this month' : `Taken · ${activeMonthLabel}`);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        {...(Platform.OS === 'ios' ? { contentInset: { top: 0, left: 0, bottom: 0, right: 0 } } : null)}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
        contentContainerStyle={styles.pageContent}
      >
        <ScreenHeader
          padded={false}
          showBack={false}
          markSize={28}
          compact
          kicker={isDay ? 'DAY TOTAL' : 'MONTH TOTAL'}
          title="Money"
          subtitle={salonName || undefined}
        />

        <View style={styles.rangeSegment}>
          {([
            { id: 'day' as const, label: 'Day' },
            { id: 'month' as const, label: 'Month' },
          ]).map((chip) => (
            <TouchableOpacity
              key={chip.id}
              style={[styles.rangeSegBtn, range === chip.id && styles.rangeSegOn]}
              onPress={() => selectRange(chip.id)}
              accessibilityRole="button"
              accessibilityState={{ selected: range === chip.id }}
              accessibilityLabel={chip.label === 'Day' ? 'Day totals' : 'Month totals'}
            >
              <Text style={[styles.rangeSegText, range === chip.id && styles.rangeSegTextOn]}>{chip.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {isDay ? (
          <View style={styles.datePickerRow}>
            <TouchableOpacity style={styles.dayNav} onPress={() => shiftDate(-1)} accessibilityLabel="Previous day">
              <Ionicons name="chevron-back" size={20} color="#1E2C26" />
            </TouchableOpacity>
            <OwnerDateTimeField mode="date" value={date} onChange={changeDate} placeholder="Choose date" compact style={styles.datePicker} />
            <TouchableOpacity
              style={[styles.dayNav, date >= todayDate && styles.dayNavDisabled]}
              onPress={() => shiftDate(1)}
              disabled={date >= todayDate}
              accessibilityLabel="Next day"
            >
              <Ionicons name="chevron-forward" size={20} color={date >= todayDate ? '#B0A89E' : '#1E2C26'} />
            </TouchableOpacity>
            {!isToday ? (
              <TouchableOpacity style={styles.todayButton} onPress={() => changeDate(todayDate)}>
                <Text style={styles.todayButtonText}>Today</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : (
          <View style={styles.datePickerRow}>
            <TouchableOpacity style={styles.dayNav} onPress={() => shiftMonthKey(-1)} accessibilityLabel="Previous month">
              <Ionicons name="chevron-back" size={20} color="#1E2C26" />
            </TouchableOpacity>
            <View
              style={styles.monthBanner}
              accessibilityLabel={monthLabel(monthKey)}
            >
              <Text style={styles.monthBannerText} numberOfLines={1}>{activeMonthLabel}</Text>
              {Platform.OS === 'web' ? (
                <>
                  <View style={styles.monthBannerIcon} pointerEvents="none">
                    <Ionicons name="calendar-outline" size={18} color="#1E2C26" />
                  </View>
                  <WebMonthInput value={monthKey} max={thisMonth} onChange={changeMonth} />
                </>
              ) : null}
            </View>
            <TouchableOpacity
              style={[styles.dayNav, monthKey >= thisMonth && styles.dayNavDisabled]}
              onPress={() => shiftMonthKey(1)}
              disabled={monthKey >= thisMonth}
              accessibilityLabel="Next month"
            >
              <Ionicons name="chevron-forward" size={20} color={monthKey >= thisMonth ? '#B0A89E' : '#1E2C26'} />
            </TouchableOpacity>
            {!isThisMonth ? (
              <TouchableOpacity style={styles.todayButton} onPress={() => changeMonth(thisMonth)}>
                <Text style={styles.todayButtonText}>This month</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        )}

        <Banner message={error} />
        <Banner message={notice} tone="success" />
        {loading ? <ActivityIndicator color="#1E2C26" style={{ marginTop: 20 }} /> : null}

        {!loading && !isDay ? (
          <View style={styles.exportRow}>
            <TouchableOpacity
              style={[styles.exportBtn, Boolean(exporting) && styles.exportBtnDisabled]}
              disabled={Boolean(exporting)}
              onPress={() => exportMonth('csv')}
              accessibilityRole="button"
              accessibilityLabel="Export CSV"
            >
              <Ionicons name="download-outline" size={18} color="#1E2C26" />
              <Text style={styles.exportBtnText}>{exporting === 'csv' ? 'CSV…' : 'Export CSV'}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.exportBtn, styles.exportBtnPrimary, Boolean(exporting) && styles.exportBtnDisabled]}
              disabled={Boolean(exporting)}
              onPress={() => exportMonth('pdf')}
              accessibilityRole="button"
              accessibilityLabel="Export PDF"
            >
              <Ionicons name="document-text-outline" size={18} color="#F7F1E8" />
              <Text style={styles.exportBtnTextOn}>{exporting === 'pdf' ? 'PDF…' : 'Export PDF'}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {!loading ? (
          <View style={styles.poster}>
            <Text style={styles.posterLabel}>{takenLabel}</Text>
            <Text style={styles.posterAmount}>{inr(dayReport.taken)}</Text>
            <Text style={styles.posterSplit}>
              At salon {inr(dayReport.atSalon)}
              {dayReport.online > 0 ? ` · Online ${inr(dayReport.online)}` : ''}
            </Text>
            <View style={styles.posterRow}>
              <View style={styles.posterChip}>
                <Text style={styles.posterChipValue}>{inr(dayReport.stillDue)}</Text>
                <Text style={styles.posterChipLabel}>Still due</Text>
              </View>
              <View style={styles.posterChip}>
                <Text style={styles.posterChipValue}>{dayReport.doneCount}</Text>
                <Text style={styles.posterChipLabel}>Done</Text>
              </View>
              <View style={styles.posterChip}>
                <Text style={styles.posterChipValue}>{dayReport.noShowCount}</Text>
                <Text style={styles.posterChipLabel}>No show</Text>
              </View>
            </View>
            {dayReport.stillDue > 0 ? (
              <TouchableOpacity
                style={styles.dueBtn}
                onPress={() => setMoneyOnly((on) => !on)}
              >
                <Text style={styles.dueBtnText}>
                  {moneyOnly ? (isDay ? 'Show finished visits' : 'Show calendar') : `See unpaid · ${inr(dayReport.stillDue)}`}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {!loading && dayReport.whoRows.length > 0 ? (
          <View style={styles.whoCard}>
            <Text style={styles.sectionTitle}>
              {hasTeam || dayReport.whoRows.some((row) => row.id !== 'none') ? 'Who brought money' : 'Money taken'}
            </Text>
            {dayReport.whoRows.map((row) => (
              <View key={row.id} style={styles.whoRow}>
                <Text style={styles.whoName} numberOfLines={1}>{row.name}</Text>
                <Text style={styles.whoVisits}>{row.visits}</Text>
                <Text style={styles.whoAmount}>{inr(row.amount)}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {!loading && !isDay && !moneyOnly ? (
          <View style={styles.listBlock}>
            <Text style={styles.sectionTitle}>Month calendar</Text>
            <View style={styles.calCard}>
              <View style={styles.calWeek}>
                {WEEKDAYS.map((label) => (
                  <Text key={label} style={styles.calDow}>{label}</Text>
                ))}
              </View>
              {monthWeeks.map((week, weekIndex) => (
                <View key={`w-${weekIndex}`} style={styles.calWeek}>
                  {week.map((cell, cellIndex) => {
                    if (!cell.date || cell.day == null) {
                      return <View key={`e-${weekIndex}-${cellIndex}`} style={styles.calCellEmpty} />;
                    }
                    const disabled = cell.isFuture;
                    const hasTaken = cell.taken > 0;
                    const hasDue = cell.stillDue > 0;
                    return (
                      <TouchableOpacity
                        key={cell.date}
                        style={[
                          styles.calCell,
                          cell.isToday && styles.calCellToday,
                          hasTaken && styles.calCellMoney,
                          disabled && styles.calCellFuture,
                        ]}
                        disabled={disabled}
                        onPress={() => openDay(cell.date!)}
                        accessibilityRole="button"
                        accessibilityState={{ disabled }}
                        accessibilityLabel={
                          hasTaken
                            ? `${cell.day} ${activeMonthLabel}, taken ${inr(cell.taken)}`
                            : hasDue
                              ? `${cell.day} ${activeMonthLabel}, still due ${inr(cell.stillDue)}`
                              : `${cell.day} ${activeMonthLabel}`
                        }
                      >
                        <Text style={[styles.calDayNum, cell.isToday && styles.calDayNumToday, disabled && styles.calMuted]}>
                          {cell.day}
                        </Text>
                        {hasTaken ? (
                          <Text style={styles.calTaken} numberOfLines={1}>{inrShort(cell.taken)}</Text>
                        ) : hasDue ? (
                          <Text style={styles.calDue} numberOfLines={1}>Due</Text>
                        ) : cell.visitCount > 0 ? (
                          <Text style={styles.calVisits} numberOfLines={1}>{cell.visitCount}</Text>
                        ) : (
                          <Text style={styles.calPlaceholder}> </Text>
                        )}
                        {hasDue && hasTaken ? <View style={styles.calDueDot} /> : null}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ))}
            </View>
            {monthDays.length === 0 ? (
              <View style={styles.emptyTight}>
                <Text style={styles.emptyBody}>
                  {isThisMonth
                    ? 'No money days yet this month. Tap a day to open its detail.'
                    : 'No visits in this month. Tap a day or try another month.'}
                </Text>
              </View>
            ) : (
              <View style={styles.busyBlock}>
                <Text style={styles.sectionTitle}>Days with visits · {monthDays.length}</Text>
                {monthDays.map((row) => {
                  const amountFocus = row.taken > 0 ? row.taken : row.stillDue;
                  const amountIsDue = row.taken <= 0 && row.stillDue > 0;
                  return (
                    <TouchableOpacity
                      key={row.date}
                      style={styles.dayRow}
                      onPress={() => openDay(row.date)}
                      accessibilityRole="button"
                      accessibilityLabel={`${row.label}, taken ${inr(row.taken)}${row.stillDue > 0 ? `, due ${inr(row.stillDue)}` : ''}`}
                    >
                      <View style={styles.rowBody}>
                        <Text style={styles.rowName}>{row.label}</Text>
                        <Text style={styles.rowMeta}>
                          {row.visitCount} visit{row.visitCount === 1 ? '' : 's'}
                          {row.doneCount ? ` · ${row.doneCount} done` : ''}
                          {row.taken > 0 ? ` · taken ${inr(row.taken)}` : ''}
                          {row.stillDue > 0 ? ` · due ${inr(row.stillDue)}` : ''}
                        </Text>
                      </View>
                      <Text style={[styles.rowAmount, amountIsDue && styles.rowAmountDue]}>
                        {inr(amountFocus)}
                      </Text>
                      <Ionicons name="chevron-forward" size={18} color="#8A837A" />
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>
        ) : null}

        {!loading && isDay && bookings.length === 0 ? (
          <View style={styles.emptyWrap}>
            <View style={styles.emptyIcon}>
              <Ionicons name="wallet-outline" size={22} color="#8A837A" />
            </View>
            <Text style={styles.emptyTitle}>No visits on this day</Text>
            <Text style={styles.emptyBody}>
              {isToday
                ? 'Taken and still due appear here after visits finish and you tap Got money.'
                : 'Pick another day, or jump back to Today.'}
            </Text>
          </View>
        ) : null}

        {!loading && (isDay || moneyOnly) && bookings.length > 0 && list.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Text style={styles.emptyTitle}>
              {moneyOnly ? 'Nothing to collect' : isToday ? 'Nothing finished yet' : 'No finished visits'}
            </Text>
            <Text style={styles.emptyBody}>
              {moneyOnly
                ? dayReport.stillDue > 0
                  ? `Still due shows ${inr(dayReport.stillDue)}. Finish the visit on Today, then tap Got money.`
                  : 'Finish a visit on Today, then tap Got money here or on the desk.'
                : 'Upcoming visits stay on the Today tab until you mark Done or Didn’t come.'}
            </Text>
          </View>
        ) : null}

        {!loading && (isDay || moneyOnly) && list.length > 0 ? (
          <View style={styles.listBlock}>
            <Text style={styles.sectionTitle}>
              {moneyOnly
                ? `Unpaid · ${list.length}`
                : `${isToday ? 'Done today' : 'Finished'} · ${list.length}`}
            </Text>
            {list.map((booking) => {
              const paid = isPaymentTaken(booking);
              const canCollect = isMoneyDue(booking);
              const amount = inr(Number(booking.price_snapshot || 0));
              return (
                <View key={booking.id} style={styles.row}>
                  <Text style={styles.rowTime}>{deskClock(booking.start_at)}</Text>
                  <View style={styles.rowBody}>
                    <Text style={styles.rowName} numberOfLines={1}>{booking.customer_name}</Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>
                      {booking.service_name_snapshot}
                      {booking.status === 'no_show' ? ' · Didn’t come' : ''}
                      {booking.status === 'done' && !paid ? ' · Needs money' : ''}
                    </Text>
                  </View>
                  {canCollect ? (
                    <TouchableOpacity
                      style={styles.collectBtn}
                      disabled={busyId === booking.id}
                      onPress={() => openCollect(booking)}
                      accessibilityLabel={`Got money ${amount}`}
                    >
                      <Text style={styles.collectText} numberOfLines={2}>
                        {busyId === booking.id ? '…' : 'Got money'}
                      </Text>
                      {busyId === booking.id ? null : <Text style={styles.collectAmount}>{amount}</Text>}
                    </TouchableOpacity>
                  ) : (
                    <Text style={styles.rowAmount}>{paid ? `Taken · ${amount}` : amount}</Text>
                  )}
                </View>
              );
            })}
          </View>
        ) : null}
      </ScrollView>

      <Modal
        visible={Boolean(collectBooking)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          Keyboard.dismiss();
          setCollectBooking(null);
        }}
      >
        <View style={styles.sheetBg}>
          <Pressable
            style={styles.sheetBackdrop}
            onPress={() => {
              if (keyboardHeight > 0) {
                Keyboard.dismiss();
                return;
              }
              setCollectBooking(null);
            }}
          />
          <View
            style={[
              styles.sheet,
              {
                marginBottom: keyboardHeight,
                paddingBottom: keyboardHeight > 0 ? 12 : Math.max(16, insets.bottom + 8),
                maxHeight: Math.max(280, windowHeight - keyboardHeight - 24),
              },
            ]}
          >
            <ScrollView keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={styles.collectSheetContent}>
              <Text style={styles.sheetTitle}>Got money</Text>
              <Text style={styles.sheetHint}>Booked amount is a start. Edit if they added hair, color, beard, or extras.</Text>
              {collectBooking ? (
                <>
                  <Text style={styles.collectName}>{collectBooking.customer_name}</Text>
                  <Text style={styles.collectMeta}>
                    {collectBooking.service_name_snapshot} · booked {inr(Number(collectBooking.price_snapshot || 0))}
                  </Text>
                </>
              ) : null}
              <Text style={styles.amountLabel}>Amount received (₹)</Text>
              <TextInput
                ref={amountRef}
                style={styles.amountInput}
                value={collectAmount}
                onChangeText={setCollectAmount}
                keyboardType="number-pad"
                inputMode="numeric"
                accessibilityLabel="Amount received"
                inputAccessoryViewID={Platform.OS === 'ios' ? COLLECT_AMOUNT_ACCESSORY : undefined}
                returnKeyType="done"
                blurOnSubmit
                onSubmitEditing={() => Keyboard.dismiss()}
              />
              <TouchableOpacity
                style={[styles.sheetCollectBtn, Boolean(busyId) && styles.disabled]}
                onPress={() => {
                  Keyboard.dismiss();
                  void confirmCollect();
                }}
                disabled={Boolean(busyId)}
                accessibilityRole="button"
                accessibilityLabel="Got money"
              >
                <Ionicons name="cash-outline" size={18} color="#8A5A32" />
                <Text style={styles.sheetCollectBtnText}>
                  {busyId ? '…' : `Got money · ₹${String(collectAmount).replace(/[^\d]/g, '') || '0'}`}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.sheetCancel}
                onPress={() => {
                  Keyboard.dismiss();
                  setCollectBooking(null);
                }}
                accessibilityRole="button"
                accessibilityLabel="Cancel"
              >
                <Text style={styles.sheetCancelText}>Cancel</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
        {Platform.OS === 'ios' ? (
          <InputAccessoryView nativeID={COLLECT_AMOUNT_ACCESSORY}>
            <View style={styles.keyboardBar}>
              <TouchableOpacity onPress={() => Keyboard.dismiss()} accessibilityRole="button" accessibilityLabel="Done" hitSlop={8}>
                <Text style={styles.keyboardBarDone}>Done</Text>
              </TouchableOpacity>
            </View>
          </InputAccessoryView>
        ) : null}
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  pageContent: { width: '100%', maxWidth: 720, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40 },
  rangeSegment: {
    flexDirection: 'row',
    backgroundColor: 'rgba(30, 44, 38, 0.06)',
    borderRadius: 12,
    padding: 2,
    marginTop: 10,
    marginBottom: 2,
  },
  rangeSegBtn: { flex: 1, minHeight: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  rangeSegOn: { backgroundColor: '#FFFEFB' },
  rangeSegText: { color: '#8A837A', fontFamily: font.medium, fontSize: 13 },
  rangeSegTextOn: { color: '#1E2C26', fontFamily: font.semibold },
  datePickerRow: { marginTop: 10, flexDirection: 'row', alignItems: 'center' },
  exportRow: { marginTop: 10, flexDirection: 'row', gap: 8 },
  exportBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#D0C6B6',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  exportBtnPrimary: { backgroundColor: '#1E2C26', borderColor: '#1E2C26' },
  exportBtnDisabled: { opacity: 0.55 },
  exportBtnText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  exportBtnTextOn: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 13 },
  monthBanner: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    marginRight: 6,
    borderRadius: 12,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#D0C6B6',
    paddingHorizontal: 28,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  monthBannerText: {
    width: '100%',
    color: '#1E2C26',
    fontFamily: font.semibold,
    fontSize: 15,
    lineHeight: 20,
    textAlign: 'center',
  },
  monthBannerIcon: {
    position: 'absolute',
    right: 10,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  dayNav: { width: 36, height: 36, borderRadius: 11, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#D0C6B6', alignItems: 'center', justifyContent: 'center', marginRight: 6 },
  dayNavDisabled: { opacity: 0.45 },
  datePicker: { flex: 1, minWidth: 0, minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  todayButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 10, marginLeft: 6, borderRadius: 11, backgroundColor: 'rgba(30, 44, 38, 0.08)', flexShrink: 0 },
  todayButtonText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  poster: { marginTop: 12, backgroundColor: '#1E2C26', borderRadius: 22, paddingVertical: 18, paddingHorizontal: 18 },
  posterLabel: { color: '#D5E6D8', fontFamily: font.semibold, fontSize: 12, letterSpacing: 0.6 },
  posterAmount: { marginTop: 6, color: '#F7F1E8', fontFamily: font.extrabold, fontSize: 36, letterSpacing: -1 },
  posterSplit: { marginTop: 4, color: '#D5E6D8', fontFamily: font.medium, fontSize: 13 },
  posterRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  posterChip: { flex: 1, backgroundColor: 'rgba(247,241,232,0.1)', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 8 },
  posterChipValue: { color: '#F7F1E8', fontFamily: font.bold, fontSize: 15 },
  posterChipLabel: { color: '#D5E6D8', fontFamily: font.medium, fontSize: 11, marginTop: 2 },
  dueBtn: { marginTop: 14, minHeight: 44, borderRadius: 12, backgroundColor: '#F4E0C8', alignItems: 'center', justifyContent: 'center' },
  dueBtnText: { color: '#1E2C26', fontFamily: font.bold, fontSize: 14 },
  whoCard: { marginTop: 12, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 16, padding: 12 },
  sectionTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 15, marginBottom: 8 },
  whoRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E8E0D3' },
  whoName: { flex: 1, minWidth: 0, color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  whoVisits: { color: '#746E65', fontFamily: font.medium, fontSize: 12 },
  whoAmount: { color: '#1E2C26', fontFamily: font.bold, fontSize: 14 },
  listBlock: { marginTop: 14 },
  busyBlock: { marginTop: 14 },
  calCard: {
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#D0C6B6',
    borderRadius: 16,
    padding: 8,
    width: '100%',
    maxWidth: '100%',
    overflow: 'hidden',
  },
  calWeek: { flexDirection: 'row', gap: 3, marginBottom: 3, width: '100%' },
  calDow: {
    flex: 1,
    minWidth: 0,
    textAlign: 'center',
    color: '#8A837A',
    fontFamily: font.semibold,
    fontSize: 10,
    paddingVertical: 4,
  },
  calCellEmpty: { flex: 1, minWidth: 0, minHeight: 56 },
  calCell: {
    flex: 1,
    minWidth: 0,
    minHeight: 56,
    borderRadius: 10,
    backgroundColor: '#F7F4EE',
    paddingHorizontal: 2,
    paddingTop: 5,
    paddingBottom: 5,
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  calCellToday: { borderWidth: 1.5, borderColor: '#1E2C26' },
  calCellMoney: { backgroundColor: '#D5E6D8' },
  calCellFuture: { opacity: 0.4 },
  calDayNum: { color: '#1E2C26', fontFamily: font.bold, fontSize: 12, width: '100%', textAlign: 'center' },
  calDayNumToday: { color: '#1E2C26' },
  calMuted: { color: '#8A837A' },
  calTaken: {
    color: '#1E2C26',
    fontFamily: font.extrabold,
    fontSize: 10,
    width: '100%',
    textAlign: 'center',
    paddingHorizontal: 1,
  },
  calDue: {
    color: '#9C5724',
    fontFamily: font.bold,
    fontSize: 10,
    width: '100%',
    textAlign: 'center',
  },
  calVisits: {
    color: '#746E65',
    fontFamily: font.medium,
    fontSize: 10,
    width: '100%',
    textAlign: 'center',
  },
  calPlaceholder: { fontSize: 10, color: 'transparent' },
  calDueDot: { position: 'absolute', top: 5, right: 4, width: 5, height: 5, borderRadius: 3, backgroundColor: '#C47A2C' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 14, padding: 11, marginBottom: 8 },
  dayRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#D0C6B6', borderRadius: 14, padding: 11, marginBottom: 8, width: '100%', maxWidth: '100%' },
  rowTime: { width: 70, color: '#1E2C26', fontFamily: font.bold, fontSize: 13 },
  rowBody: { flex: 1, minWidth: 0 },
  rowName: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14 },
  rowMeta: { color: '#746E65', fontFamily: font.regular, fontSize: 12, marginTop: 2 },
  rowAmount: { color: '#1E2C26', fontFamily: font.bold, fontSize: 13, flexShrink: 0 },
  rowAmountDue: { color: '#9A5724' },
  collectBtn: { minWidth: 88, maxWidth: 110, minHeight: 40, borderRadius: 12, backgroundColor: '#F4E0C8', paddingHorizontal: 10, paddingVertical: 6, alignItems: 'center', justifyContent: 'center' },
  collectText: { color: '#704B14', fontFamily: font.bold, fontSize: 12 },
  collectAmount: { color: '#704B14', fontFamily: font.extrabold, fontSize: 13, marginTop: 1 },
  emptyWrap: {
    alignItems: 'center',
    paddingTop: 18,
    paddingHorizontal: 16,
    paddingBottom: 16,
    backgroundColor: '#F7F4EE',
    borderRadius: 16,
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    gap: 6,
  },
  emptyIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#FFFEFB',
    borderWidth: 1,
    borderColor: '#D0C6B6',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyTight: { marginTop: 12, paddingHorizontal: 4 },
  emptyTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 16, textAlign: 'center' },
  emptyBody: { color: '#5E5952', fontFamily: font.regular, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  sheetBg: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(30,44,38,0.35)' },
  sheetBackdrop: { flex: 1 },
  sheet: {
    backgroundColor: '#F7F1E8',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 20,
    gap: 8,
  },
  collectSheetContent: { paddingBottom: 8, gap: 4 },
  sheetTitle: { color: '#1E2C26', fontFamily: font.extrabold, fontSize: 22 },
  sheetHint: { color: '#5E5952', fontFamily: font.regular, marginBottom: 8 },
  collectName: { color: '#1E2C26', fontFamily: font.extrabold, fontSize: 18, marginBottom: 2 },
  collectMeta: { color: '#5E5952', fontFamily: font.medium, fontSize: 13 },
  amountLabel: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 14, marginTop: 14, marginBottom: 6 },
  amountInput: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D0C6B6',
    backgroundColor: '#FFFEFB',
    paddingHorizontal: 14,
    color: '#1E2C26',
    fontFamily: font.bold,
    fontSize: 20,
    marginBottom: 12,
  },
  sheetCollectBtn: {
    minHeight: 44,
    borderRadius: 14,
    backgroundColor: '#EFE2D0',
    borderWidth: 1,
    borderColor: '#D4B896',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 7,
    paddingHorizontal: 12,
  },
  sheetCollectBtnText: { color: '#8A5A32', fontFamily: font.bold, fontSize: 15 },
  sheetCancel: { marginTop: 8, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  sheetCancelText: { color: '#5E5952', fontFamily: font.semibold, fontSize: 15 },
  disabled: { opacity: 0.45 },
  keyboardBar: {
    backgroundColor: '#EBE3D6',
    borderTopWidth: 1,
    borderTopColor: '#E8E0D3',
    paddingHorizontal: 16,
    paddingVertical: 10,
    alignItems: 'flex-end',
  },
  keyboardBarDone: { color: '#1E2C26', fontFamily: font.bold, fontSize: 16 },
});
