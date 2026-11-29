import { View, Text, StyleSheet, Animated, TouchableOpacity, Image, ActivityIndicator, TextInput, RefreshControl, Platform, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../../lib/api';
import { readSecret } from '../../lib/session';
import { colors, font } from '../../lib/theme';
import { asWaitBadge, floatWaitLabel, WAIT_BADGE_COLORS, type WaitInfo } from '../../lib/waitBadge';
import { setEntryRole } from '../../lib/entryRole';
import { useLocale } from '../../lib/i18n';
import { Banner } from '../../components/Banner';
import { ChipRow } from '../../components/ChipRow';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { LegalFooter } from '../../components/LegalFooter';
import { SalonMark } from '../../components/SalonMark';

type DiscoverSort = 'near' | 'rated';

const CATEGORY_CHIPS = [
  { id: 'All', labelKey: 'discover.catAll' },
  { id: 'Saved', labelKey: 'discover.catSaved' },
  { id: 'Haircut', labelKey: 'discover.catHaircut' },
  { id: 'Beard', labelKey: 'discover.catBeard' },
  { id: 'Color', labelKey: 'discover.catColor' },
  { id: 'Styling', labelKey: 'discover.catStyling' },
  { id: 'Spa', labelKey: 'discover.catSpa' },
] as const;

export default function Discover() {
  const router = useRouter();
  const { t } = useLocale();
  const insets = useSafeAreaInsets();
  const [salons, setSalons] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [location, setLocation] = useState({ lat: 23.185, lng: 72.618 });
  const [category, setCategory] = useState('All');
  const [sortMode, setSortMode] = useState<DiscoverSort>('near');
  const [saved, setSaved] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [located, setLocated] = useState(false);
  const [locating, setLocating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [brandHeight, setBrandHeight] = useState(72);
  const [toolsHeight, setToolsHeight] = useState(140);
  const scrollY = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    AsyncStorage.getItem('saved_salons').then((value) => {
      if (!value) return;
      try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed)) setSaved(parsed.filter((id) => typeof id === 'string'));
      } catch {
        setSaved([]);
      }
    });
    AsyncStorage.getItem('discover_sort').then((value) => {
      if (value === 'rated' || value === 'near') setSortMode(value);
    });
  }, []);

  useEffect(() => {
    load();
  }, [category, location, sortMode]);

  const load = async () => {
    setLoading(true);
    setError('');
    const sort = sortMode === 'rated' ? 'rating' : 'near';
    const res = await api<any[]>(
      `/api/salons?lat=${location.lat}&lng=${location.lng}&category=${encodeURIComponent(category)}&sort=${sort}`,
    );
    if (!res.ok) {
      setError(res.error);
      setSalons([]);
    } else {
      setSalons(Array.isArray(res.data) ? res.data : []);
    }
    setLoading(false);
  };

  const chooseSort = async (next: DiscoverSort) => {
    setSortMode(next);
    await AsyncStorage.setItem('discover_sort', next);
  };

  const requestLocation = async () => {
    setError('');
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setError('Location is off. Showing salons around Gandhinagar.');
        return;
      }
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setLocated(true);
      setLocation({ lat: loc.coords.latitude, lng: loc.coords.longitude });
    } catch {
      setError('Could not get your location. Showing salons around Gandhinagar.');
    } finally {
      setLocating(false);
    }
  };

  const toggleSave = async (id: string) => {
    const next = saved.includes(id) ? saved.filter(s => s !== id) : [...saved, id];
    setSaved(next);
    await AsyncStorage.setItem('saved_salons', JSON.stringify(next));
  };

  const openCount = salons.filter((salon) => salon.is_open_now && Number(salon.distance_km) <= 40).length;
  const place = located ? t('discover.placeYou') : t('discover.placeDefault');
  const lede = openCount > 0
    ? t('discover.ledeOpen', { n: openCount, place })
    : t('discover.ledeNear', { place });
  const needle = query.trim().toLowerCase();
  const filtered = salons.filter((salon) => {
    if (category === 'Saved') {
      if (!saved.includes(salon.id)) return false;
    } else if (category !== 'All') {
      const cats = Array.isArray(salon.categories)
        ? salon.categories.map((c: unknown) => String(c).toLowerCase())
        : [];
      const want = category.toLowerCase();
      if (!cats.some((c: string) => c === want || c.includes(want) || want.includes(c))) {
        return false;
      }
    }
    if (!needle) return true;
    const searchable = [
      String(salon.name || ''),
      String(salon.area || ''),
      ...(Array.isArray(salon.categories) ? salon.categories.map(String) : []),
    ].join(' ').toLowerCase();
    return searchable.includes(needle);
  }).slice().sort((a, b) => {
    // Match backend discover_sort_key so Saved/search filters keep the chosen order.
    if (sortMode === 'rated') {
      const aRated = typeof a.rating === 'number';
      const bRated = typeof b.rating === 'number';
      if (aRated !== bRated) return aRated ? -1 : 1;
      if (aRated && bRated && a.rating !== b.rating) return b.rating - a.rating;
      const ac = Number(a.review_count) || 0;
      const bc = Number(b.review_count) || 0;
      if (ac !== bc) return bc - ac;
      return (Number(a.distance_km) || 0) - (Number(b.distance_km) || 0);
    }
    const aw = (a.wait || {}) as WaitInfo;
    const bw = (b.wait || {}) as WaitInfo;
    const ad = Number(a.distance_km) || 0;
    const bd = Number(b.distance_km) || 0;
    if (ad !== bd) return ad - bd;
    const aJoin = aw.accept_joins ? 0 : 1;
    const bJoin = bw.accept_joins ? 0 : 1;
    if (aJoin !== bJoin) return aJoin - bJoin;
    const aWait = typeof aw.wait_min === 'number' ? aw.wait_min : 10_000;
    const bWait = typeof bw.wait_min === 'number' ? bw.wait_min : 10_000;
    return aWait - bWait;
  });
  const emptyTitle = category === 'Saved'
    ? 'Your shortlist starts here'
    : needle
      ? 'No salons found'
      : category === 'All'
        ? 'No salons here just yet'
        : `No ${category.toLowerCase()} salons yet`;
  const emptyDescription = category === 'Saved'
    ? 'Tap the heart on a salon you like and it will be saved here for later.'
    : needle
      ? 'Try another salon name or area, or clear your search to browse nearby.'
      : category === 'All'
        ? 'We’re bringing local salons to Spalon. Check back soon.'
        : `Try another service or browse all salons near ${place}.`;
  const emptyIcon = category === 'Saved' ? 'heart-outline' : needle ? 'search-outline' : 'cut-outline';
  const emptyAction = category === 'Saved'
    ? t('discover.explore')
    : needle
      ? 'Clear search'
      : category === 'All'
        ? 'Try again'
        : 'See all salons';

  const handleEmptyAction = () => {
    if (category === 'Saved') {
      setCategory('All');
      setQuery('');
    } else if (needle) {
      setQuery('');
    } else if (category !== 'All') {
      setCategory('All');
    } else {
      void load();
    }
  };

  const goToSalonOwner = async () => {
    await setEntryRole('owner');
    const token = await readSecret('owner_token');
    router.replace(token ? '/owner/desk' : '/owner/login');
  };

  const onBrandLayout = useCallback((event: LayoutChangeEvent) => {
    const next = Math.ceil(event.nativeEvent.layout.height);
    if (next > 0) setBrandHeight(next);
  }, []);

  const onToolsLayout = useCallback((event: LayoutChangeEvent) => {
    const next = Math.ceil(event.nativeEvent.layout.height);
    if (next > 0) setToolsHeight(next);
  }, []);

  // Native driver keeps the sticky dock in lockstep with rubber-band / pull-to-refresh
  // (JS-thread `top` updates were desyncing and shaking search + cards).
  const onScroll = useMemo(
    () => Animated.event(
      [{ nativeEvent: { contentOffset: { y: scrollY } } }],
      { useNativeDriver: true },
    ),
    [scrollY],
  );

  const brandOffset = Math.max(brandHeight, 1);
  // Rest under the brand (top: brandOffset). Translate up as the brand scrolls away;
  // extend left so pull-down moves the dock with the header instead of covering it.
  const toolsTranslateY = useMemo(
    () => scrollY.interpolate({
      inputRange: [0, brandOffset],
      outputRange: [0, -brandOffset],
      extrapolateLeft: 'extend',
      extrapolateRight: 'clamp',
    }),
    [scrollY, brandOffset],
  );

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: insets.top,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      {/* Shell shares one top origin for ScrollView content and the absolute
          tools dock (below the status-bar inset). iOS must not also add a
          ScrollView safe-area content inset or the dock covers Spalon / For salons. */}
      <View style={styles.shell}>
      <Animated.ScrollView
        style={styles.list}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={onScroll}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        contentInset={Platform.OS === 'ios' ? { top: 0, left: 0, right: 0, bottom: 0 } : undefined}
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            progressViewOffset={brandOffset}
            onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }}
          />
        )}
      >
        <View style={styles.header} onLayout={onBrandLayout}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={styles.brandRow}>
              <SalonMark size={28} />
              <Text style={styles.wordmark}>{t('discover.wordmark')}</Text>
            </View>
            <Text style={styles.lede}>{lede}</Text>
          </View>
          <View style={styles.headerRight}>
            <TouchableOpacity
              style={styles.forSalons}
              onPress={() => { void goToSalonOwner(); }}
              accessibilityRole="button"
              accessibilityLabel={t('discover.switchRole')}
              hitSlop={8}
            >
              <Text style={styles.forSalonsText}>{t('discover.forSalons')}</Text>
              <Ionicons name="chevron-forward" size={13} color="#5E5952" />
            </TouchableOpacity>
            <LanguageSwitcher />
          </View>
        </View>
        <View style={{ height: toolsHeight }} collapsable={false} />
        {loading ? <ActivityIndicator style={{ marginTop: 16 }} color="#1E2C26" /> : null}
        {error ? <View style={{ paddingHorizontal: 16 }}><Banner message={error} /></View> : null}
        {!loading && filtered.length > 0 ? (
          <View style={styles.sectionHeading}>
            <Text style={styles.sectionMeta}>
              {(() => {
                const count = filtered.length === 1
                  ? t('discover.placeOne')
                  : t('discover.places', { n: filtered.length });
                if (category === 'Saved') return `${t('discover.saved')} · ${count}`;
                if (category !== 'All') {
                  const chip = CATEGORY_CHIPS.find((c) => c.id === category);
                  return `${chip ? t(chip.labelKey) : category} · ${count}`;
                }
                if (sortMode === 'rated') return `${t('discover.bestRated')} · ${count}`;
                return count;
              })()}
            </Text>
          </View>
        ) : null}
        {!loading && filtered.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIcon}>
              <Ionicons name={emptyIcon} size={26} color="#1E2C26" />
            </View>
            <Text style={styles.emptyTitle}>{emptyTitle}</Text>
            <Text style={styles.emptyDescription}>{emptyDescription}</Text>
            <TouchableOpacity style={styles.emptyButton} onPress={handleEmptyAction} accessibilityRole="button">
              <Text style={styles.emptyButtonText}>{emptyAction}</Text>
              <Ionicons name="arrow-forward" size={16} color="#F7F1E8" />
            </TouchableOpacity>
          </View>
        ) : null}
        {filtered.map(s => {
          const wait = (s.wait || null) as WaitInfo | null;
          const badge = asWaitBadge(wait?.badge);
          const badgeColors = WAIT_BADGE_COLORS[badge];
          const floatText = wait
            ? floatWaitLabel(wait, s.is_open_now ? `${s.chairs_free_now} free now` : `Opens ${s.opens_label || s.open_time}`)
            : (s.is_open_now ? `${s.chairs_free_now} free now` : `Opens ${s.opens_label || s.open_time}`);
          return (
          <View key={s.id} style={styles.card}>
            <TouchableOpacity
              onPress={() => router.push(`/salon/${s.id}`)}
              accessibilityRole="button"
              accessibilityLabel={wait ? t('discover.viewSalonWait', { name: s.name, wait: floatText }) : t('discover.viewSalon', { name: s.name })}
            >
              <Image source={{ uri: s.photo_url }} style={styles.photo} accessibilityLabel={`${s.name} salon`} />
              <View style={[styles.float, { backgroundColor: badgeColors.bg, borderColor: badgeColors.border, borderWidth: 1 }, badge === 'grey' && !wait?.accept_joins && styles.floatClosed]}>
                <Text style={[styles.floatText, { color: badgeColors.fg }]}>{floatText}</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.photoHeart}
              onPress={() => toggleSave(s.id)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={saved.includes(s.id) ? `Remove ${s.name} from saved salons` : `Save ${s.name}`}
            >
              <Ionicons name={saved.includes(s.id) ? 'heart' : 'heart-outline'} size={20} color={saved.includes(s.id) ? '#9C4034' : '#1E2C26'} />
            </TouchableOpacity>
            <View style={styles.body}>
              <View style={styles.titleRow}>
                <TouchableOpacity style={{ flex: 1, minWidth: 0 }} onPress={() => router.push(`/salon/${s.id}`)}>
                  <Text style={styles.name} numberOfLines={1}>{s.name}</Text>
                </TouchableOpacity>
                {s.rating ? (
                  <View style={styles.rating}>
                    <Ionicons name="star" size={13} color="#9A5724" />
                    <Text style={styles.ratingText}>{s.rating}</Text>
                  </View>
                ) : null}
              </View>
              <TouchableOpacity onPress={() => router.push(`/salon/${s.id}`)}>
                <View style={styles.metaRow}>
                  <Ionicons name="location-outline" size={13} color="#8A837A" />
                  <Text style={styles.meta} numberOfLines={1}>{s.area} · {s.distance_km} km</Text>
                  <Text style={styles.metaDot}>·</Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {s.rating ? t('discover.ratings', { n: s.review_count }) : t('discover.newOnSpalon')}
                  </Text>
                </View>
              </TouchableOpacity>
              {Array.isArray(s.categories) && s.categories.length > 0 ? (
                <View style={styles.specialties}>
                  <Ionicons name="sparkles-outline" size={13} color="#9A5724" />
                  <Text style={styles.specialtyText} numberOfLines={1}>{s.categories.slice(0, 3).join(' · ')}</Text>
                </View>
              ) : null}
              <View style={styles.priceRow}>
                <View>
                  <Text style={styles.priceHint}>{t('discover.startingAt')}</Text>
                  <Text style={styles.price}>₹{s.starting_price}</Text>
                </View>
                <TouchableOpacity
                  style={styles.exploreButton}
                  onPress={() => router.push(`/salon/${s.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('discover.explore')} ${s.name}`}
                  hitSlop={6}
                >
                  <Text style={styles.exploreText}>{t('discover.explore')}</Text>
                  <Ionicons name="chevron-forward" size={14} color="#5E5952" />
                </TouchableOpacity>
              </View>
            </View>
          </View>
          );
        })}
        <View style={styles.footerPad}>
          <TouchableOpacity
            style={styles.switchRole}
            onPress={() => { void goToSalonOwner(); }}
            accessibilityRole="button"
            accessibilityLabel={t('discover.switchRole')}
          >
            <Text style={styles.switchRoleText}>{t('discover.salonOwners')}</Text>
            <Ionicons name="chevron-forward" size={16} color="#5E5952" />
          </TouchableOpacity>
          <LegalFooter />
        </View>
      </Animated.ScrollView>
      <Animated.View
        style={[
          styles.toolsDock,
          {
            top: brandOffset,
            transform: [{ translateY: toolsTranslateY }],
          },
        ]}
        onLayout={onToolsLayout}
        pointerEvents="box-none"
      >
        <View style={styles.tools}>
          <View style={styles.searchRow}>
            <View style={styles.searchWrap}>
              <Ionicons name="search" size={16} color="#8A837A" />
              <TextInput
                style={styles.search}
                placeholder={t('discover.search')}
                placeholderTextColor="#8A837A"
                value={query}
                onChangeText={setQuery}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                accessibilityLabel={t('discover.search')}
              />
              {query ? (
                <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
                  <Ionicons name="close" size={16} color="#5E5952" />
                </TouchableOpacity>
              ) : null}
            </View>
            <TouchableOpacity
              style={[styles.locBtn, located && styles.locBtnOn]}
              onPress={requestLocation}
              disabled={locating}
              accessibilityRole="button"
              accessibilityLabel={locating ? t('discover.finding') : t('discover.nearMe')}
              accessibilityState={{ selected: located, busy: locating }}
            >
              {locating ? (
                <ActivityIndicator size="small" color={located ? '#F7F1E8' : '#1E2C26'} />
              ) : (
                <Ionicons name={located ? 'location' : 'location-outline'} size={18} color={located ? '#F7F1E8' : '#5E5952'} />
              )}
            </TouchableOpacity>
          </View>
          <View style={styles.filters}>
            <ChipRow dense>
              {CATEGORY_CHIPS.map((c) => (
                <TouchableOpacity
                  key={c.id}
                  onPress={() => setCategory(c.id)}
                  style={[styles.chip, category === c.id && styles.chipActive]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: category === c.id }}
                >
                  <Text style={category === c.id ? styles.chipTextActive : styles.chipText}>{t(c.labelKey)}</Text>
                </TouchableOpacity>
              ))}
              <View style={styles.chipDivider} accessible={false} />
              {([
                { id: 'near' as const, label: t('discover.sortNear'), icon: 'navigate-outline' as const },
                { id: 'rated' as const, label: t('discover.sortRated'), icon: 'star-outline' as const },
              ]).map((item) => {
                const on = sortMode === item.id;
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={[styles.chip, styles.sortChip, on && styles.chipActive]}
                    onPress={() => { void chooseSort(item.id); }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={item.label}
                  >
                    <Ionicons name={item.icon} size={12} color={on ? '#1E2C26' : '#8A837A'} />
                    <Text style={on ? styles.chipTextActive : styles.chipText}>{item.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </ChipRow>
          </View>
        </View>
      </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  shell: { flex: 1, position: 'relative' },
  header: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 6, alignItems: 'flex-start', gap: 10 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wordmark: { fontSize: 22, fontFamily: font.extrabold, color: '#1E2C26', letterSpacing: -0.6 },
  lede: { color: '#5E5952', fontFamily: font.regular, fontSize: 12, marginTop: 2, paddingRight: 4 },
  headerRight: { alignItems: 'flex-end', gap: 6, flexShrink: 0, paddingTop: 4 },
  forSalons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
    paddingLeft: 4,
  },
  forSalonsText: { color: '#5E5952', fontFamily: font.medium, fontSize: 12 },
  switchRole: {
    marginTop: 22,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
  },
  switchRoleText: { color: '#5E5952', fontFamily: font.semibold, fontSize: 14 },
  tools: {
    backgroundColor: '#F7F1E8',
    paddingTop: 0,
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E8E0D3',
  },
  toolsDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 5,
    elevation: 5,
    backgroundColor: '#F7F1E8',
  },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 6 },
  searchWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFEFB',
    borderRadius: 12,
    paddingHorizontal: 11,
    height: 38,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#E8E0D3',
  },
  search: { flex: 1, minWidth: 0, fontFamily: font.regular, color: '#1E2C26', fontSize: 14, paddingVertical: 0 },
  locBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#FFFEFB',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#E8E0D3',
  },
  locBtnOn: { backgroundColor: '#1E2C26', borderColor: '#1E2C26' },
  filters: { marginBottom: 2 },
  chipDivider: {
    width: StyleSheet.hairlineWidth,
    height: 16,
    backgroundColor: '#D5CBBC',
    marginHorizontal: 6,
    alignSelf: 'center',
  },
  sortChip: {
    flexDirection: 'row',
    gap: 4,
  },
  list: { flex: 1 },
  listContent: { paddingBottom: 28 },
  footerPad: { paddingHorizontal: 16, paddingBottom: 8 },
  emptyCard: { alignItems: 'center', backgroundColor: '#FFFEFB', borderWidth: 1, borderColor: '#EEE8DE', borderRadius: 24, marginHorizontal: 16, marginTop: 12, paddingHorizontal: 22, paddingVertical: 22 },
  emptyIcon: { width: 58, height: 58, borderRadius: 20, backgroundColor: '#D5E6D8', alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { color: '#1E2C26', fontFamily: font.bold, fontSize: 20, letterSpacing: -0.3, marginTop: 16, textAlign: 'center' },
  emptyDescription: { color: '#5E5952', fontFamily: font.regular, fontSize: 14, lineHeight: 21, marginTop: 7, textAlign: 'center' },
  emptyButton: { backgroundColor: '#1E2C26', borderRadius: 16, minHeight: 46, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 18 },
  emptyButtonText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 14 },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 4,
    marginBottom: 4,
  },
  sectionMeta: { color: '#8A837A', fontFamily: font.medium, fontSize: 12 },
  chip: {
    backgroundColor: 'transparent',
    paddingHorizontal: 10,
    height: 28,
    borderRadius: 14,
    marginRight: 2,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  chipActive: { backgroundColor: 'rgba(30, 44, 38, 0.1)' },
  chipText: { color: '#8A837A', fontFamily: font.medium, fontSize: 12 },
  chipTextActive: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 12 },
  card: {
    backgroundColor: '#FFFEFB',
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#E8E0D3',
  },
  photo: { width: '100%', height: 100, backgroundColor: '#D5E6D8' },
  float: { position: 'absolute', left: 10, bottom: 10, backgroundColor: '#F7F1E8', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 5 },
  floatClosed: { backgroundColor: '#1E2C26' },
  floatText: { fontFamily: font.semibold, color: '#1E2C26', fontSize: 11 },
  floatTextOn: { color: '#F7F1E8' },
  photoHeart: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.94)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  name: { fontSize: 16, fontFamily: font.bold, color: '#1E2C26', letterSpacing: -0.2 },
  rating: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: '#F4E0C8', borderRadius: 10, paddingHorizontal: 6, paddingVertical: 3 },
  ratingText: { color: '#1E2C26', fontFamily: font.bold, fontSize: 11 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 3, minWidth: 0 },
  specialties: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
  specialtyText: { flex: 1, color: '#9A5724', fontFamily: font.medium, fontSize: 12 },
  meta: { flexShrink: 1, color: '#5E5952', fontFamily: font.regular, fontSize: 12 },
  metaDot: { color: '#8A837A', marginHorizontal: 1, fontSize: 12 },
  priceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 },
  priceHint: { fontFamily: font.medium, color: '#8A837A', fontSize: 10 },
  price: { fontFamily: font.bold, color: colors.copper, fontSize: 14, marginTop: 1 },
  exploreButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 6,
    paddingLeft: 8,
  },
  exploreText: { color: '#5E5952', fontFamily: font.semibold, fontSize: 13 },
});
