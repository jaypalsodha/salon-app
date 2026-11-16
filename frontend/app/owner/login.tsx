import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useScreenHeader } from '../../lib/screenHeader';
import { api } from '../../lib/api';
import { saveSecret } from '../../lib/session';
import { font } from '../../lib/theme';
import { Banner } from '../../components/Banner';

const DEMO_EMAIL = 'owner1@demo.strandlive.in';
const DEMO_PASSWORD = 'demo1234';

export default function OwnerLogin() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useScreenHeader({ headerShown: false, title: 'Salon owner sign in', headerTitle: 'Salon owner sign in' });

  const signIn = async (nextEmail: string, nextPassword: string) => {
    setError('');
    setBusy(true);
    const res = await api<{ token: string }>('/api/owner/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: nextEmail.trim(), password: nextPassword }),
    });
    setBusy(false);
    if (!res.ok || !res.data?.token) {
      setError(res.error);
      return;
    }
    await saveSecret('owner_token', res.data.token);
    router.replace('/owner/dashboard');
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.body}>
        <TouchableOpacity style={styles.round} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} accessibilityRole="button" accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={22} color="#1E2C26" />
        </TouchableOpacity>
        <View style={styles.mark}>
          <Ionicons name="storefront-outline" size={26} color="#F7F1E8" />
        </View>
        <Text style={styles.title}>Salon owner sign in</Text>
        <Text style={styles.lede}>See today's bookings and mark visits done.</Text>
        <Banner message={error} />
        <Text style={styles.field}>Email</Text>
        <TextInput style={styles.input} placeholder="you@salon.com" placeholderTextColor="#8A837A" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" />
        <Text style={styles.field}>Password</Text>
        <View style={styles.passwordRow}>
          <TextInput
            style={styles.passwordInput}
            placeholder="Your password"
            placeholderTextColor="#8A837A"
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <TouchableOpacity style={styles.eye} onPress={() => setShowPassword((current) => !current)} accessibilityRole="button" accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}>
            <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color="#5E5952" />
          </TouchableOpacity>
        </View>
        <TouchableOpacity style={[styles.btn, busy && styles.disabled]} disabled={busy} onPress={() => signIn(email, password)}>
          <Text style={styles.btnText}>Sign in</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.demo, busy && styles.disabled]} disabled={busy} onPress={() => signIn(DEMO_EMAIL, DEMO_PASSWORD)}>
          <Text style={styles.demoText}>{busy ? 'Opening…' : 'Open the demo salon'}</Text>
        </TouchableOpacity>
        <Text style={styles.footer}>
          New to Open Chair?{' '}
          <Text style={styles.footerLink} onPress={() => router.push('/owner/signup')}>List your salon</Text>
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  body: { paddingHorizontal: 20, paddingBottom: 24 },
  round: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  mark: { width: 56, height: 56, borderRadius: 16, backgroundColor: '#1E2C26', alignItems: 'center', justifyContent: 'center', marginTop: 28 },
  title: { fontSize: 32, fontFamily: font.extrabold, color: '#1E2C26', marginTop: 18 },
  lede: { color: '#5E5952', fontFamily: font.regular, marginTop: 6, marginBottom: 8, lineHeight: 20, fontSize: 15 },
  field: { fontFamily: font.semibold, color: '#1E2C26', marginTop: 12, marginBottom: 8 },
  input: { backgroundColor: '#EBE3D6', borderRadius: 16, paddingHorizontal: 16, minHeight: 52, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  passwordRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#EBE3D6', borderRadius: 16, minHeight: 52 },
  passwordInput: { flex: 1, paddingHorizontal: 16, minHeight: 52, fontFamily: font.regular, color: '#1E2C26', fontSize: 16 },
  eye: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  btn: { backgroundColor: '#1E2C26', borderRadius: 28, minHeight: 52, alignItems: 'center', justifyContent: 'center', marginTop: 18 },
  btnText: { color: '#F7F1E8', fontFamily: font.semibold, fontSize: 16 },
  demo: { minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  demoText: { color: '#1E2C26', fontFamily: font.semibold },
  footer: { textAlign: 'center', color: '#5E5952', fontFamily: font.regular, marginTop: 8 },
  footerLink: { color: '#1E2C26', fontFamily: font.semibold },
  disabled: { opacity: 0.5 },
});
