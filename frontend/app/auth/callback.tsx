import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useScreenHeader } from '../../lib/screenHeader';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '../../lib/api';
import { saveSecret } from '../../lib/session';
import { font } from '../../lib/theme';
import { Banner } from '../../components/Banner';
import { ScreenHeader } from '../../components/ScreenHeader';
import {
  clearRememberedSalon,
  destinationAfterGoogle,
  rememberedSalon,
  sessionIdFromHash,
} from '../../lib/googleReturn';

export default function GoogleCallback() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const [error, setError] = useState('');
  const [backTo, setBackTo] = useState<string | null>(null);
  useScreenHeader({ headerShown: false, title: 'Sign in', headerTitle: 'Sign in' });

  useEffect(() => {
    let active = true;
    const raw = params.salon;
    const fromParams = Array.isArray(raw) ? raw[0] : raw;
    const fromWindow = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('salon') : null;
    const salonQuery = (typeof fromParams === 'string' && fromParams) || fromWindow;
    const dest = destinationAfterGoogle(salonQuery, rememberedSalon());
    setBackTo(dest);

    const leave = (path: string) => {
      if (!active) return;
      if (typeof window !== 'undefined') window.history.replaceState(null, '', path);
      router.replace(path);
    };

    (async () => {
      const hash = typeof window !== 'undefined' ? window.location.hash : '';
      const sessionId = sessionIdFromHash(hash);
      if (!sessionId) {
        if (dest) leave(dest);
        else if (active) setError('Google sign-in did not finish. Try again from the salon.');
        return;
      }
      const res = await api<{ token: string; name?: string }>('/api/auth/google/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId }),
      });
      if (!active) return;
      if (!res.ok || !res.data?.token) {
        setError(res.error || 'Google sign-in could not be confirmed');
        return;
      }
      await saveSecret('user_token', res.data.token);
      if (res.data.name) await AsyncStorage.setItem('guest_name', res.data.name);
      clearRememberedSalon();
      leave(dest || '/');
    })();

    return () => { active = false; };
  }, [params.salon, router]);

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader title="Sign in" onBack={() => router.replace(backTo || '/')} fallback="/" />
      {error ? (
        <View style={styles.box}>
          <Banner message={error} />
          <TouchableOpacity onPress={() => router.replace(backTo || '/')}>
            <Text style={styles.link}>{backTo ? 'Back to the salon' : 'Back to salons'}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ActivityIndicator color="#1E2C26" style={{ marginTop: 24 }} />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  box: { padding: 20 },
  link: { color: '#1E2C26', fontFamily: font.semibold, marginTop: 16 },
});
