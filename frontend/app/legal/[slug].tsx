import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ScreenHeader } from '../../components/ScreenHeader';
import { LegalFooter } from '../../components/LegalFooter';
import { LEGAL_PAGES, type LegalSlug } from '../../lib/legal';
import { font } from '../../lib/theme';
import { useScreenHeader } from '../../lib/screenHeader';

const VALID = new Set<LegalSlug>(['privacy', 'terms', 'cancellation']);

export default function LegalPage() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const slug = String(params.slug || '') as LegalSlug;
  const page = VALID.has(slug) ? LEGAL_PAGES[slug] : null;

  useScreenHeader({
    headerShown: false,
    title: page?.title || 'Legal',
    headerTitle: page?.title || 'Legal',
    headerBackTitle: 'Back',
    headerBackButtonDisplayMode: 'minimal',
  });

  if (!page) {
    return (
      <SafeAreaView style={styles.container}>
        <ScreenHeader kicker="SPALON" title="Legal" fallback="/" />
        <View style={styles.content}>
          <Text style={styles.missingTitle}>Page not found</Text>
          <Text style={styles.body}>Choose Privacy, Terms, or Cancellation from Support.</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader
        kicker="SPALON"
        title={page.title}
        fallback="/"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.summary}>{page.summary}</Text>
        {page.sections.map((section) => (
          <View key={section.heading} style={styles.card}>
            <Text style={styles.heading}>{section.heading}</Text>
            {section.body.map((paragraph) => (
              <Text key={paragraph} style={styles.body}>{paragraph}</Text>
            ))}
          </View>
        ))}
        <LegalFooter compact />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F1E8' },
  content: { paddingHorizontal: 20, paddingBottom: 36 },
  missingTitle: { fontSize: 22, fontFamily: font.bold, color: '#1E2C26', marginTop: 8 },
  summary: { color: '#5E5952', fontFamily: font.regular, fontSize: 15, lineHeight: 22, marginTop: 8, marginBottom: 8 },
  card: { backgroundColor: '#FFFEFB', borderRadius: 20, borderWidth: 1, borderColor: '#E8E0D3', padding: 16, marginTop: 12 },
  heading: { fontFamily: font.bold, fontSize: 17, color: '#1E2C26', marginBottom: 8 },
  body: { color: '#5E5952', fontFamily: font.regular, fontSize: 14, lineHeight: 21, marginTop: 6 },
});
