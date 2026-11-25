import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Banner } from '../components/Banner';
import { LegalFooter } from '../components/LegalFooter';
import { ScreenHeader } from '../components/ScreenHeader';
import { api, bearer } from '../lib/api';
import { font } from '../lib/theme';
import { useScreenHeader } from '../lib/screenHeader';

type Category = {
  id: string;
  label: string;
};

const CATEGORIES: Category[] = [
  { id: 'booking', label: 'Booking help' },
  { id: 'refund', label: 'Payment or refund' },
  { id: 'listing', label: 'Salon listing issue' },
  { id: 'signin', label: 'Sign-in or account' },
  { id: 'privacy_deletion', label: 'Delete my data' },
  { id: 'privacy_access', label: 'Access my data' },
  { id: 'privacy_correction', label: 'Correct my data' },
  { id: 'other', label: 'Other' },
];

export default function SupportScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ from?: string }>();
  const fromOwner = String(params.from || '') === 'owner';
  const [supportEmail, setSupportEmail] = useState('support@spalon.app');
  const [category, setCategory] = useState(fromOwner ? 'listing' : 'booking');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [bookingReference, setBookingReference] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);

  useScreenHeader({
    headerShown: false,
    title: 'Support',
    headerTitle: 'Support',
    headerBackTitle: 'Back',
    headerBackButtonDisplayMode: 'minimal',
  });

  useEffect(() => {
    api<{ support_email?: string }>('/api/config').then((res) => {
      if (res.ok && res.data?.support_email) setSupportEmail(res.data.support_email);
    });
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const { token, headers } = await bearer('owner_token');
      if (!token) return;
      const me = await api<{ name?: string; email?: string; salon?: { name?: string } }>('/api/owner/me', { headers });
      if (!active || !me.ok || !me.data) return;
      if (me.data.name) setName(me.data.name);
      if (me.data.email) setEmail(me.data.email);
      if (fromOwner) setCategory((current) => (current === 'booking' ? 'listing' : current));
    })();
    return () => { active = false; };
  }, [fromOwner]);

  const mailto = useMemo(() => `mailto:${supportEmail}`, [supportEmail]);
  const backFallback = fromOwner ? '/owner/desk' : '/';
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace(backFallback);
  };

  const submit = async () => {
    setError('');
    setDone('');
    if (name.trim().length < 2) {
      setError('Enter your name');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter a valid email so we can reply');
      return;
    }
    if (message.trim().length < 10) {
      setError('Add a short description of your request');
      return;
    }
    setBusy(true);
    const res = await api('/api/support/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category,
        name: name.trim(),
        email: email.trim().toLowerCase(),
        booking_reference: bookingReference.trim() || null,
        message: message.trim(),
      }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setDone(res.data?.message || 'Request received. Spalon support will reply by email.');
    setMessage('');
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader
        kicker="HELP"
        title="Support"
        fallback={backFallback}
        onBack={goBack}
      />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <Text style={styles.title}>Contact Spalon</Text>
        <Text style={styles.lede}>
          {fromOwner
            ? 'Owners use this for listing, desk, or sign-in help. Email is our support channel. We do not ask for OTPs, passwords, or full payment credentials.'
            : 'Email is our support channel. Include your booking reference when you have one. We do not ask for OTPs, passwords, or full payment credentials.'}
        </Text>

        <TouchableOpacity style={styles.emailCard} onPress={() => Linking.openURL(mailto)} accessibilityRole="link">
          <Text style={styles.emailLabel}>Support email</Text>
          <Text style={styles.emailValue}>{supportEmail}</Text>
          <Text style={styles.emailHint}>Typical reply window: 1–2 business days</Text>
        </TouchableOpacity>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Send a request</Text>
          <Text style={styles.help}>Use this for booking help, refund follow-up, or privacy and account requests.</Text>
          <Banner message={error} />
          {done ? <Text style={styles.success}>{done}</Text> : null}

          <Text style={styles.field}>Topic</Text>
          <View style={styles.chips}>
            {CATEGORIES.map((item) => (
              <TouchableOpacity
                key={item.id}
                style={[styles.chip, category === item.id && styles.chipOn]}
                onPress={() => setCategory(item.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: category === item.id }}
              >
                <Text style={[styles.chipText, category === item.id && styles.chipTextOn]}>{item.label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.field}>Your name</Text>
          <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Your name" placeholderTextColor="#8A837A" />

          <Text style={styles.field}>Email for reply</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor="#8A837A"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />

          <Text style={styles.field}>Booking reference (optional)</Text>
          <TextInput
            style={styles.input}
            value={bookingReference}
            onChangeText={setBookingReference}
            placeholder="SL-XXXXXX"
            placeholderTextColor="#8A837A"
            autoCapitalize="characters"
          />

          <Text style={styles.field}>How can we help?</Text>
          <TextInput
            style={[styles.input, styles.area]}
            value={message}
            onChangeText={setMessage}
            placeholder="Describe the issue. Mention salon name and visit time if useful."
            placeholderTextColor="#8A837A"
            multiline
            textAlignVertical="top"
            maxLength={2000}
          />

          <TouchableOpacity style={[styles.primary, busy && styles.disabled]} disabled={busy} onPress={submit} accessibilityRole="button">
            {busy ? <ActivityIndicator color="#F7F1E8" /> : <Text style={styles.primaryText}>Submit request</Text>}
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Policies</Text>
          <TouchableOpacity onPress={() => router.push('/legal/privacy')}><Text style={styles.link}>Privacy</Text></TouchableOpacity>
          <TouchableOpacity onPress={() => router.push('/legal/terms')}><Text style={styles.link}>Terms of use</Text></TouchableOpacity>
          <TouchableOpacity onPress={() => router.push('/legal/cancellation')}><Text style={styles.link}>Cancellation and refunds</Text></TouchableOpacity>
        </View>

        <LegalFooter compact />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  content: { paddingHorizontal: 20, paddingBottom: 40 },
  title: { fontSize: 30, fontFamily: font.extrabold, color: '#1E2C26', letterSpacing: -0.8, marginTop: 6 },
  lede: { color: '#5E5952', fontFamily: font.regular, fontSize: 15, lineHeight: 22, marginTop: 8 },
  emailCard: { marginTop: 16, backgroundColor: '#1E2C26', borderRadius: 20, padding: 16 },
  emailLabel: { color: '#D5E6D8', fontFamily: font.semibold, fontSize: 12, letterSpacing: 0.4 },
  emailValue: { color: '#F7F1E8', fontFamily: font.bold, fontSize: 18, marginTop: 6 },
  emailHint: { color: '#D5E6D8', fontFamily: font.regular, marginTop: 6, fontSize: 13 },
  card: { marginTop: 16, backgroundColor: '#FFFEFB', borderRadius: 20, borderWidth: 1, borderColor: '#E8E0D3', padding: 16 },
  sectionTitle: { fontFamily: font.bold, fontSize: 17, color: '#1E2C26' },
  help: { color: '#5E5952', fontFamily: font.regular, marginTop: 6, marginBottom: 8, lineHeight: 20 },
  field: { fontFamily: font.semibold, color: '#1E2C26', marginTop: 12, marginBottom: 8 },
  input: { backgroundColor: '#F7F1E8', borderRadius: 14, borderWidth: 1, borderColor: '#E8E0D3', paddingHorizontal: 14, minHeight: 48, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  area: { minHeight: 120, paddingTop: 12, paddingBottom: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: '#F3EADF', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 },
  chipOn: { backgroundColor: '#1E2C26' },
  chipText: { color: '#1E2C26', fontFamily: font.medium, fontSize: 13 },
  chipTextOn: { color: '#F7F1E8' },
  primary: { marginTop: 16, backgroundColor: '#1E2C26', borderRadius: 18, minHeight: 50, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#F7F1E8', fontFamily: font.semibold },
  disabled: { opacity: 0.55 },
  success: { marginTop: 8, color: '#2F7D4A', fontFamily: font.medium, lineHeight: 20 },
  link: { marginTop: 12, color: '#1E2C26', fontFamily: font.semibold, fontSize: 15 },
});
