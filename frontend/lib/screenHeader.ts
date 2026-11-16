import { useNavigation } from 'expo-router';
import { useLayoutEffect } from 'react';

type HeaderOptions = {
  headerShown: boolean;
  title: string;
  headerTitle: string;
  headerBackTitle?: string;
  headerBackButtonDisplayMode?: 'default' | 'generic' | 'minimal';
};

/** Set the stack title before paint so iOS never falls back to the route name. */
export function useScreenHeader(options: HeaderOptions) {
  const navigation = useNavigation();
  const shown = options.headerShown;
  const title = options.title;
  const headerTitle = options.headerTitle;
  const backTitle = options.headerBackTitle;
  const backMode = options.headerBackButtonDisplayMode;
  useLayoutEffect(() => {
    navigation.setOptions({
      headerShown: shown,
      title,
      headerTitle,
      headerBackTitle: backTitle ?? 'Back',
      headerBackButtonDisplayMode: backMode ?? 'minimal',
    });
  }, [navigation, shown, title, headerTitle, backTitle, backMode]);
}
