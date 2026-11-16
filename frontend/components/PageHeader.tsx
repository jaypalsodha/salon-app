import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Href, useRouter } from 'expo-router';
import { font } from '../lib/theme';

type Props = {
  title?: string;
  backLabel?: string;
  onBack?: () => void;
  fallback?: Href;
};

/** In-page bar so every screen uses Plus Jakarta and a 44pt back control. */
export function PageHeader({ title, backLabel = 'Back', onBack, fallback = '/' }: Props) {
  const router = useRouter();
  const go = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace(fallback);
  };

  return (
    <View style={styles.row}>
      <TouchableOpacity style={styles.back} onPress={go} accessibilityLabel={backLabel} hitSlop={4}>
        <Ionicons name="chevron-back" size={22} color="#1E2C26" />
      </TouchableOpacity>
      {title ? <Text style={styles.title} numberOfLines={1}>{title}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingLeft: 4, paddingRight: 16, gap: 2 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, minWidth: 0, fontFamily: font.bold, fontSize: 18, color: '#1E2C26' },
});
