import 'react-native-gesture-handler';
import { CallOverlay } from './src/louda/components/CallOverlay';
import React, { useEffect, useState } from 'react';
import { Typography } from './src/components/Text';
import { StatusBar } from 'expo-status-bar';
import { NavigationContainer } from '@react-navigation/native';
import { BackHandler, Alert, Platform, ActivityIndicator, View, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import * as SplashScreen from 'expo-splash-screen';
import { useShareIntent } from 'expo-share-intent';
import { AlertHost } from './src/components/Alerts';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import { ThemeProvider, useTheme } from './src/context/ThemeContext';
import { SocketProvider } from './src/context/SocketContext';
import { UploadProgressProvider } from './src/context/UploadProgressContext';
import { cleanTemporaryFiles } from './src/utils/cleanTemporaryFiles';
import { initTracking, stopTracking } from './src/utils/analytics';
import { setPushAccount, unregisterTokenFor, initPushNotifications, registerForPushNotificationsAsync } from './src/louda/push';
import AuthStack from './src/navigation/AuthStack';
import RootNavigator from './src/navigation/RootNavigator';
import { ShareProvider } from './src/components/ShareSheet';
import { navigationRef, linking } from './src/navigation/navigationRef';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import DisabledScreen from './src/components/DisabledScreen';
const ShareToTextmobScreen = React.lazy(() => import('./src/screens/share/ShareToTextmobScreen'));
// Last line of defense: a stray fatal JS error must never white-screen the
// app. Render errors are already caught by ErrorBoundary above; this catches
// everything else (unhandled async, timers, socket callbacks). In dev we keep
// RN's default handler so the red box still appears while debugging.
const errorUtils: any = (globalThis as any).ErrorUtils;
if (Platform.OS !== 'web' && errorUtils && typeof errorUtils.setGlobalHandler === 'function') {
  const previous = typeof errorUtils.getGlobalHandler === 'function' ? errorUtils.getGlobalHandler() : null;
  errorUtils.setGlobalHandler((error: any, isFatal?: boolean) => {
    console.error('[Textmob] Uncaught error', isFatal ? '(fatal)' : '', error);
    if (__DEV__ && previous) previous(error, isFatal);
  });
}

if (Platform.OS === 'android') SplashScreen.setOptions({ fade: true, duration: 320 });
SplashScreen.preventAutoHideAsync().catch(() => {});

function AppNavigator({ shareIntentState }: { shareIntentState: any }) {
  const { user, isChecking, isDisabled } = useAuth();
  const { isDark } = useTheme();
  const [shareLogin, setShareLogin] = useState(false);
  const [appReady, setAppReady] = useState(false);
  const { hasShareIntent, shareIntent, resetShareIntent } = shareIntentState;
  useEffect(() => { setShareLogin(false); }, [shareIntent, user?.username]);

  useEffect(() => {
    if (!isChecking) {
      setAppReady(true);
    }
  }, [isChecking]);

  useEffect(() => {
    setPushAccount(isDisabled ? '' : user?.username || '');
    if (isDisabled && user) void unregisterTokenFor(user.username);
  }, [user?.username, isDisabled]);

  useEffect(() => {
    if (appReady) {
      SplashScreen.hideAsync().catch(() => {});
      initPushNotifications();
    }
  }, [appReady]);

  useEffect(() => {
    if (!appReady || isDisabled) return;
    initTracking(user?.username || "");
    return stopTracking;
  }, [appReady, user?.username, isDisabled]);

  // The token is keyed by Textmob username — on a fresh install the start
  // prompt can fire before login, so register once auth resolves too.
  // Disabled accounts must never hold a device token (server also skips push
  // for them, this just stops the token being attached in the first place).
  useEffect(() => {
    if (user && !isDisabled) registerForPushNotificationsAsync().catch(() => {});
  }, [user?.username, isDisabled]);

  // Failsafe: never block splash longer than 3.5s on any device (Knox/StrongBox slow)
  useEffect(() => {
    const t = setTimeout(() => setAppReady(true), 3500);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
      return false;
    });
    return () => backHandler.remove();
  }, []);

  if (!appReady) return null;
  if (isChecking) {
    return (
      <View style={{flex:1,justifyContent:'center',alignItems:'center',gap:12,backgroundColor:isDark?'#111827':'#fff'}}>
        <ActivityIndicator color="#2b65eb" />
        <Text accessibilityLiveRegion="polite" style={{color:isDark?'#fff':'#344054'}}>Restoring your session…</Text>
      </View>
    );
  }

  return (
    <ErrorBoundary>
      <NavigationContainer ref={navigationRef} linking={linking}>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        {isDisabled ? <DisabledScreen /> : user ? <ShareProvider key={user.username}><CallOverlay><RootNavigator /></CallOverlay></ShareProvider> : <AuthStack />}
        {!isDisabled && hasShareIntent && (!shareLogin || user) && (
          <React.Suspense fallback={null}>
            <ShareToTextmobScreen intent={shareIntent} onLogin={() => { setShareLogin(true); navigationRef.navigate('Login'); }} onDone={() => resetShareIntent()} />
          </React.Suspense>
        )}
      </NavigationContainer>
    </ErrorBoundary>
  );
}

export default function App() {
  // Subscribe to native shares before the app's providers mount.
  const shareIntentState = useShareIntent({ resetOnBackground: false });
  useEffect(() => {
    if (Platform.OS !== 'web') void cleanTemporaryFiles();
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <Typography><ThemeProvider>
          <AuthProvider>
            <SocketProvider>
              <UploadProgressProvider>
                <AppNavigator shareIntentState={shareIntentState} />
              </UploadProgressProvider>
            </SocketProvider>
          </AuthProvider>
          <AlertHost />
        </ThemeProvider></Typography>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}


