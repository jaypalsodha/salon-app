import { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

export function ChipRow({ children, inset = true }: { children: ReactNode; inset?: boolean }) {
  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        style={styles.scroll}
        contentContainerStyle={[styles.content, inset ? styles.inset : null]}
      >
        {children}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { height: 44, width: '100%', maxWidth: '100%', minWidth: 0, overflow: 'hidden' },
  scroll: { flexGrow: 0, flexShrink: 1, height: 44, width: '100%', minWidth: 0 },
  content: { alignItems: 'center' },
  inset: { paddingHorizontal: 16 },
});
