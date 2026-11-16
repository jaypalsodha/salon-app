import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Image, ActivityIndicator, TextInput, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useState, useEffect } from 'react';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../../lib/api';
import { colors, font } from '../../lib/theme';
import { Banner } from '../../components/Banner';
import { ChipRow } from '../../components/ChipRow';

export default function Discover() {
  const router = useRouter();
  const [salons, setSalons] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [location, setLocation] = useState({ lat: 12.9784, lng: 77.6408 });
  const [category, setCategory] = useState('All');
  const [saved, setSaved] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [located, setLocated] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem('saved_salons').then(s => s && setSaved(JSON.parse(s)));
    load();
  }, [category, location]);

  const load = async () => {
    setLoading(true);
    setError('');
    const res = await api<any[]>(`/api/salons?lat=${location.lat}&lng=${location.lng}&category=${encodeURIComponent(category)}`);
    if (!res.ok) {
      setError(res.error);
      setSalons([]);
    } else {
      setSalons(Array.isArray(res.data) ? res.data : []);
    }
    setLoading(false);
  };

  const requestLocation = async () => {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      setError('Location is off. Showing salons around Indiranagar.');
      return;
    }
    const loc = await Location.getCurrentPositionAsync({});
    setLocated(true);
    setLocation({ lat: loc.coords.latitude, lng: loc.coords.longitude });
  };

  const toggleSave = async (id: string) => {
    const next = saved.includes(id) ? saved.filter(s => s !== id) : [...saved, id];
    setSaved(next);
    await AsyncStorage.setItem('saved_salons', JSON.stringify(next));
  };

  const openCount = salons.filter((salon) => salon.is_open_now && Number(salon.distance_km) <= 40).length;
  const place = located ? 'you' : 'Indiranagar';
  const lede = openCount > 0 ? `${openCount} open near ${place}` : `Salons near ${place}`;
  const needle = query.trim().toLowerCase();
  const filtered = salons.filter((salon) => {
    if (category === 'Saved' && !saved.includes(salon.id)) return false;
    if (!needle) return true;
    return salon.name.toLowerCase().includes(needle) || String(salon.area).toLowerCase().includes(needle);
  });
  const emptyCopy = category === 'Saved'
    ? 'No saved salons yet. Tap the heart on one you want to keep.'
    : needle
      ? 'No salons match that search.'
      : 'No salons in this category yet.';

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.wordmark}>Open Chair</Text>
          <Text style={styles.lede}>{lede}</Text>
        </View>
        <TouchableOpacity style={styles.ownerPill} onPress={() => router.push('/owner/login')}>
          <Text style={styles.ownerPillText}>For salons</Text>
        </TouchableOpacity>
      </View>
      <View style={styles.searchRow}>
        <View style={styles.searchWrap}>
          <Ionicons name="search" size={18} color="#5E5952" />
          <TextInput
            style={styles.search}
            placeholder="Search name or area"
            placeholderTextColor="#8A837A"
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
          {query ? (
            <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
              <Ionicons name="close" size={18} color="#5E5952" />
            </TouchableOpacity>
          ) : null}
        </View>
        <TouchableOpacity style={[styles.locBtn, located && styles.locBtnOn]} onPress={requestLocation} accessibilityLabel="Salons near me">
          <Ionicons name="location" size={16} color={located ? '#F7F1E8' : '#1E2C26'} />
          <Text style={[styles.locText, located && styles.locTextOn]}>Near me</Text>
        </TouchableOpacity>
      </View>
      <View style={styles.filters}>
        <ChipRow>
          {['All','Saved','Haircut','Beard','Color','Styling','Spa'].map(c => (
            <TouchableOpacity key={c} onPress={() => setCategory(c)} style={[styles.chip, category===c && styles.chipActive]}>
              <Text style={category===c ? styles.chipTextActive : styles.chipText}>{c}</Text>
            </TouchableOpacity>
          ))}
        </ChipRow>
      </View>
      {loading ? <ActivityIndicator style={{ marginTop: 24 }} color="#1E2C26" /> : null}
      {error ? <View style={{ paddingHorizontal: 16 }}><Banner message={error} /></View> : null}
      <ScrollView
        style={styles.list}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      >
        {!loading && filtered.length === 0 ? <Text style={styles.empty}>{emptyCopy}</Text> : null}
        {filtered.map(s => (
          <View key={s.id} style={styles.card}>
            <TouchableOpacity onPress={() => router.push(`/salon/${s.id}`)}>
              <Image source={{ uri: s.photo_url }} style={styles.photo} />
              <View style={[styles.float, !s.is_open_now && styles.floatClosed]}>
                <Text style={[styles.floatText, !s.is_open_now && styles.floatTextOn]}>{s.is_open_now ? `${s.chairs_free_now} free now` : `Opens ${s.opens_label || s.open_time}`}</Text>
              </View>
            </TouchableOpacity>
            <View style={styles.body}>
              <View style={styles.titleRow}>
                <TouchableOpacity style={{ flex: 1, minWidth: 0 }} onPress={() => router.push(`/salon/${s.id}`)}>
                  <Text style={styles.name} numberOfLines={1}>{s.name}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSave(s.id)} hitSlop={8}>
                  <Ionicons name={saved.includes(s.id) ? 'heart' : 'heart-outline'} size={22} color="#1E2C26" />
                </TouchableOpacity>
              </View>
              <TouchableOpacity onPress={() => router.push(`/salon/${s.id}`)}>
                <Text style={styles.meta} numberOfLines={1}>{s.area} · {s.distance_km} km · {s.rating ? `${s.rating} · ${s.review_count} reviews` : 'New'}</Text>
                <Text style={styles.price}>from ₹{s.starting_price}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  header: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12, alignItems: 'center', gap: 12 },
  wordmark: { fontSize: 26, fontFamily: font.extrabold, color: '#1E2C26' },
  lede: { color: '#5E5952', fontFamily: font.regular, marginTop: 2 },
  ownerPill: { backgroundColor: '#1E2C26', borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8 },
  ownerPillText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 13 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 12 },
  searchWrap: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff', borderRadius: 16, paddingHorizontal: 14, height: 46 },
  search: { flex: 1, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  locBtn: { height: 46, borderRadius: 16, backgroundColor: '#D5E6D8', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 4, paddingHorizontal: 12 },
  locBtnOn: { backgroundColor: '#1E2C26' },
  locText: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
  locTextOn: { color: '#F7F1E8' },
  filters: { marginBottom: 16 },
  list: { flex: 1 },
  listContent: { paddingTop: 4, paddingBottom: 28 },
  empty: { color: '#5E5952', fontFamily: font.regular, marginHorizontal: 16, marginTop: 12, lineHeight: 20 },
  chip: { backgroundColor: '#D5E6D8', paddingHorizontal: 14, height: 36, borderRadius: 18, marginRight: 8, alignItems: 'center', justifyContent: 'center' },
  chipActive: { backgroundColor: '#1E2C26' },
  chipText: { color: '#1E2C26', fontFamily: font.medium },
  chipTextActive: { color: '#F7F1E8', fontFamily: font.medium },
  card: { backgroundColor: '#fff', marginHorizontal: 16, marginBottom: 16, borderRadius: 22, overflow: 'hidden' },
  photo: { width: '100%', height: 168, backgroundColor: '#D5E6D8' },
  float: { position: 'absolute', left: 12, bottom: 12, backgroundColor: '#F7F1E8', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
  floatClosed: { backgroundColor: '#1E2C26' },
  floatText: { fontFamily: font.semibold, color: '#1E2C26', fontSize: 12 },
  floatTextOn: { color: '#F7F1E8' },
  body: { padding: 14 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  name: { fontSize: 18, fontFamily: font.bold, color: '#1E2C26' },
  meta: { color: '#5E5952', marginTop: 4, fontFamily: font.regular },
  price: { marginTop: 6, fontFamily: font.semibold, color: colors.copper },
});
