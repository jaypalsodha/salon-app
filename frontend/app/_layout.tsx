import { Stack } from 'expo-router';
import { useFonts, PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans';
import * as SplashScreen from 'expo-splash-screen';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { callbackLocation, salonPath, sessionIdFromHash } from '../lib/googleReturn';
import { colors, font } from '../lib/theme';

SplashScreen.preventAutoHideAsync();

function BrandSplash() {
  return (
    <View style={styles.splash}>
      <View style={styles.splashCenter}>
        <View style={styles.mark}>
          <Ionicons name="cut-outline" size={34} color={colors.ink} />
          <View style={styles.markAccent} />
        </View>
        <Text style={styles.brand}>Spalon</Text>
        <Text style={styles.tagline}>A little time for you.</Text>
        <ActivityIndicator style={styles.loader} color={colors.copper} size="small" />
      </View>
      <Text style={styles.footnote}>SALON DISCOVERY · GANDHINAGAR</Text>
    </View>
  );
}

function googleHandoffPending() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  if (!sessionIdFromHash(window.location.hash)) return false;
  return !window.location.pathname.startsWith('/auth/callback');
}

function salonIdFromLocation() {
  if (typeof window === 'undefined') return null;
  const fromPath = window.location.pathname.match(/^\/salon\/([A-Za-z0-9]{8,32})/);
  if (fromPath && salonPath(fromPath[1])) return fromPath[1];
  const fromQuery = new URLSearchParams(window.location.search).get('salon');
  return salonPath(fromQuery) ? fromQuery : null;
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });
  const [handoff, setHandoff] = useState(googleHandoffPending);
  const [bootSplashDone, setBootSplashDone] = useState(false);
  const showExpoGoSplash = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

  useEffect(() => {
    if (!fontsLoaded) return;
    SplashScreen.hideAsync();
    if (!showExpoGoSplash) return;
    const timer = setTimeout(() => setBootSplashDone(true), 900);
    return () => clearTimeout(timer);
  }, [fontsLoaded, showExpoGoSplash]);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.title = 'Spalon';
    if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const sendHomeToSalon = () => {
      if (!googleHandoffPending()) return;
      setHandoff(true);
      window.location.replace(callbackLocation(salonIdFromLocation(), window.location.hash));
    };
    sendHomeToSalon();
    window.addEventListener('hashchange', sendHomeToSalon);
    return () => window.removeEventListener('hashchange', sendHomeToSalon);
  }, []);

  if (!fontsLoaded || handoff || (showExpoGoSplash && !bootSplashDone)) return <BrandSplash />;

  return (
    <View style={{ flex: 1, width: '100%', maxWidth: '100%', overflow: 'hidden', backgroundColor: '#F7F1E8' }}>
      <Stack
        screenOptions={{
          headerShown: false,
          title: '',
          headerBackTitle: 'Back',
          headerBackButtonDisplayMode: 'minimal',
          headerStyle: { backgroundColor: '#F7F1E8' },
          headerTintColor: '#1E2C26',
          headerShadowVisible: false,
          contentStyle: { backgroundColor: '#F7F1E8' },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false, title: 'Spalon' }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Discover' }} />
        <Stack.Screen name="salon/[id]" options={{ headerShown: false, title: 'Salon', headerTitle: 'Salon' }} />
        <Stack.Screen name="queue/[id]" options={{ headerShown: false, title: 'Live queue', headerTitle: 'Live queue' }} />
        <Stack.Screen name="booking/[id]" options={{ headerShown: false, title: 'Booking', headerTitle: 'Booking', headerBackTitle: 'Back', headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="support" options={{ headerShown: false, title: 'Support', headerTitle: 'Support', headerBackTitle: 'Back', headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="legal/[slug]" options={{ headerShown: false, title: 'Legal', headerTitle: 'Legal', headerBackTitle: 'Back', headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="owner/login" options={{ headerShown: false, title: 'Salon sign in' }} />
        <Stack.Screen name="owner/forgot-password" options={{ headerShown: false, title: 'Forgot password', headerTitle: 'Forgot password', headerBackTitle: 'Back', headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="owner/signup" options={{ headerShown: false, title: 'List your salon', headerTitle: 'List your salon', headerBackTitle: 'Back', headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="owner/dashboard" options={{ headerShown: false, title: 'Salon desk' }} />
        <Stack.Screen name="owner/desk" options={{ headerShown: false, title: 'Salon desk' }} />
        <Stack.Screen name="owner/admin" options={{ headerShown: false, title: 'Spalon operations' }} />
        <Stack.Screen name="owner/admin-reports" options={{ headerShown: false, title: 'Platform reports' }} />
        <Stack.Screen name="owner/admin-directory" options={{ headerShown: false, title: 'Directory' }} />
        <Stack.Screen name="owner/admin-salon" options={{ headerShown: false, title: 'Salon detail' }} />
        <Stack.Screen name="owner/admin-invites" options={{ headerShown: false, title: 'Salon invites' }} />
        <Stack.Screen name="owner/admin-audit" options={{ headerShown: false, title: 'Admin audit' }} />
        <Stack.Screen name="owner/salon" options={{ headerShown: false, title: 'Salon settings', headerTitle: 'Salon settings', headerBackTitle: 'Back', headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="auth/callback" options={{ headerShown: false, title: 'Sign in' }} />
      </Stack>
    </View>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
    paddingHorizontal: 24,
  },
  splashCenter: { alignItems: 'center', marginTop: -24 },
  mark: {
    width: 82,
    height: 82,
    borderRadius: 28,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  markAccent: {
    position: 'absolute',
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.copper,
    right: 15,
    top: 15,
  },
  brand: {
    color: colors.primary,
    fontFamily: font.extrabold,
    fontSize: 32,
    letterSpacing: -1,
    marginTop: 22,
  },
  tagline: { color: colors.muted, fontFamily: font.medium, fontSize: 15, marginTop: 5 },
  loader: { marginTop: 28 },
  footnote: {
    position: 'absolute',
    bottom: 36,
    color: colors.muted,
    fontFamily: font.bold,
    fontSize: 10,
    letterSpacing: 1.3,
  },
});
