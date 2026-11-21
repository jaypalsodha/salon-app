import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { LEGAL_LINKS } from '../lib/legal';
import { font } from '../lib/theme';

type Props = {
  compact?: boolean;
};

export function LegalFooter({ compact = false }: Props) {
  const router = useRouter();
  return (
    <View style={[styles.wrap, compact && styles.compact]}>
      {!compact ? (
        <Text style={styles.note}>
          Spalon helps you find salons and book a chair. Payment is at the salon unless online pay is offered for that booking.
        </Text>
      ) : null}
      <View style={styles.row}>
        {LEGAL_LINKS.map((item, index) => (
          <View key={item.slug} style={styles.item}>
            {index > 0 ? <Text style={styles.dot}>·</Text> : null}
            <TouchableOpacity
              onPress={() => router.push(item.slug === 'support' ? '/support' : `/legal/${item.slug}`)}
              accessibilityRole="link"
            >
              <Text style={styles.link}>{item.label}</Text>
            </TouchableOpacity>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 28, paddingTop: 18, borderTopWidth: 1, borderTopColor: '#E8E0D3' },
  compact: { marginTop: 16, paddingTop: 12 },
  note: { color: '#5E5952', fontFamily: font.regular, fontSize: 13, lineHeight: 19, marginBottom: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  item: { flexDirection: 'row', alignItems: 'center' },
  dot: { color: '#8A837A', marginHorizontal: 8, fontFamily: font.medium },
  link: { color: '#1E2C26', fontFamily: font.semibold, fontSize: 13 },
});
