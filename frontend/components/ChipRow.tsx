import { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

export function ChipRow({
  children,
  inset = true,
  dense = false,
}: {
  children: ReactNode;
  inset?: boolean;
  /** Shorter row for quiet filter strips (Discover). */
  dense?: boolean;
}) {
  const height = dense ? 30 : 38;
  return (
    <View style={[styles.wrap, { height }]}>
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        style={[styles.scroll, { height }]}
        contentContainerStyle={[styles.content, inset ? styles.inset : null]}
      >
        {children}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: '100%', minWidth: 0, overflow: 'hidden' },
  scroll: { flexGrow: 0, flexShrink: 1, width: '100%', minWidth: 0 },
  content: { alignItems: 'center' },
  inset: { paddingHorizontal: 16 },
});
