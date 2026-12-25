import '@/global.css';

import { AppErrorBoundary } from '@/components/common/error-view';
// Clears what this tab keeps outside the save when the save is reset, here or in another tab.
import '@/components/game/fresh-start';
import { useNoteMoves } from '@/components/hooks/use-title-focus';
import { FONTS } from '@/components/shell/fonts';
import { SkipLink } from '@/components/shell/main';
import { pageTitle } from '@/components/shell/page-title';
import { SaveNotice } from '@/components/shell/save-notice';
import { ThemeSync } from '@/components/shell/theme-sync';
import { NAV_THEME } from '@/lib/theme';
import { PortalHost } from '@rn-primitives/portal';
import { useFonts } from 'expo-font';
import { Stack, useGlobalSearchParams, useSegments } from 'expo-router';
import Head from 'expo-router/head';
import { ThemeProvider } from 'expo-router/react-navigation';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as React from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useUniwind } from 'uniwind';

export { AppErrorBoundary as ErrorBoundary };

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const { theme } = useUniwind();
  const [fontsLoaded, fontError] = useFonts(FONTS);
  const ready = fontsLoaded || !!fontError;
  useNoteMoves();

  React.useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  if (!ready) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider value={NAV_THEME[theme === 'dark' ? 'dark' : 'light']}>
          {/* On iOS, Head needs a focused screen and would throw here in the root layout. */}
          {Platform.OS === 'web' ? <PageTitle /> : null}
          <SkipLink />
          <ThemeSync />
          <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
          <SaveNotice>
            <Stack screenOptions={{ headerShown: false, animation: 'fade' }} />
          </SaveNotice>
          <PortalHost />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** One place for all titles, so that a screen that broke or is still loading has its own too. */
function PageTitle() {
  const segments = useSegments();
  const { id } = useGlobalSearchParams<{ id?: string }>();
  return (
    <Head>
      <title>{pageTitle(segments, id)}</title>
    </Head>
  );
}
