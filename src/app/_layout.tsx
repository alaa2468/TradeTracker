import { useFonts } from 'expo-font';
import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { AccountGate } from '@/components/AccountGate';
import 'react-native-reanimated';

import { JournalProvider } from '@/hooks/JournalProvider';

export {
  // Catch any errors thrown by the Layout component.
  ErrorBoundary,
} from 'expo-router';

export const unstable_settings = {
  // Ensure that reloading on `/modal` keeps a back button present.
  anchor: '(tabs)',
};

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    SpaceMono: require('../../assets/fonts/SpaceMono-Regular.ttf'),
  });

  // Expo Router uses Error Boundaries to catch errors in the navigation tree.
  useEffect(() => {
    if (error) {
      void SplashScreen.hideAsync();
      throw error;
    }
  }, [error]);

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync();
    }
  }, [loaded]);

  if (!loaded) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0d1117', gap: 12 }}>
        <ActivityIndicator color="#58a6ff" size="large" />
        <Text accessibilityLiveRegion="polite" style={{ color: '#f0f6fc' }}>Loading TradeTrack…</Text>
      </View>
    );
  }

  return <AccountGate><RootLayoutNav /></AccountGate>;
}

function RootLayoutNav() {
  return (
    <ThemeProvider value={DarkTheme}>
      <JournalProvider>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerStyle: { backgroundColor: '#161b22' }, headerTintColor: '#f0f6fc', contentStyle: { backgroundColor: '#0d1117' } }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="agent" options={{ title: 'AI Trading Agent' }} />
        <Stack.Screen name="modal" options={{ presentation: 'modal' }} />
        <Stack.Screen name="session/[id]" options={{ title: 'Personal session' }} />
      </Stack>
      </JournalProvider>
    </ThemeProvider>
  );
}
