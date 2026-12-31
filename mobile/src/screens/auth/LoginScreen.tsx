import PasswordInput from '../../components/PasswordInput';
import React, { useState, useEffect } from 'react';
import {
  View, TextInput, StyleSheet, Image,
  ActivityIndicator, Linking, ScrollView, KeyboardAvoidingView, Platform,
} from 'react-native';
import { Alert } from '../../components/Alerts';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { storage, KEYS } from '../../utils/storage';
import { isValidEmail, isValidUsername, isValidPhone } from '../../utils/validators';

interface SavedAccount {
  username: string;
  password: string;
  profile_pic: string;
}

export default function LoginScreen({ navigation, route }: { navigation: any; route: any }) {
  const { colors, isDark } = useTheme();
  const { login, isLoading } = useAuth();
  const redirect = route?.params?.redirect as string | undefined;

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [slowLogin, setSlowLogin] = useState(false);
  const [error, setError] = useState('');
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>([]);
  const [showSavedAccounts, setShowSavedAccounts] = useState(false);

  useEffect(() => {
    loadSavedAccounts();
  }, []);

  function loadSavedAccounts() {
    storage.getStore(KEYS.SAVED_ACCOUNTS).then((val) => {
      if (val) {
        try {
          const accounts = JSON.parse(val)
            .filter((a: SavedAccount) => a && typeof a.username === 'string')
            .map((a: SavedAccount) => ({
              ...a,
              username: a.username.toLowerCase(),
            }));
          setSavedAccounts(accounts);
        } catch (e) { /* ignore */ }
      }
    });
  }

  useEffect(() => {
    if (!isLoading) {
      setSlowLogin(false);
      return;
    }
    const timer = setTimeout(() => setSlowLogin(true), 8000);
    return () => clearTimeout(timer);
  }, [isLoading]);

  async function handleLogin(id: string, pw: string) {
    if (isLoading) return;
    if (!id.trim() || !pw) {
      setError('Please fill in all fields');
      return;
    }
    setError('');

    const result = await login(id, pw, rememberMe);
    if (result.success) {
      if (redirect) {
        try {
          await storage.setStore(KEYS.PENDING_REDIRECT, JSON.stringify({ name: redirect }));
        } catch (e) { /* ignore */ }
      }
    } else {
      setError(result.error || 'Login failed');
    }
  }

  async function autoLogin(username: string, pw: string) {
    if (isLoading) return;
    setError('');
    const result = await login(username, pw);
    if (!result.success) {
      setError(result.error || 'Login failed');
    }
  }

  function removeAccount(username: string) {
    const filtered = savedAccounts.filter((a) => a.username !== username);
    setSavedAccounts(filtered);
    storage.setStore(KEYS.SAVED_ACCOUNTS, JSON.stringify(filtered)).catch(() => {
      setSavedAccounts(savedAccounts);
      Alert.alert('Couldn’t remove saved login', 'Please try again.');
    });
  }

  function switchToSignup() {
    navigation.navigate('Signup');
  }

  const s = makeStyles(colors, isDark);

  return (
    <SafeAreaView style={s.safe}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={s.scroll}
          keyboardShouldPersistTaps="handled"
        >
          {/* Logo */}
          <View style={s.logoRow}>
            <Text style={s.logoText}>
              textmob
            </Text>

          </View>

          {/* Card */}
          <View style={s.card}>
            <View style={s.cardAccent} />

            <View style={s.formSection}>
              <Text style={s.title}>Welcome back</Text>
              <Text style={s.subtitle}>Sign in to continue to Textmob</Text>
            </View>

            {/* Saved Accounts */}
            {savedAccounts.length > 0 && !showSavedAccounts && (
              <Ripple
                style={s.savedAccountsBtn}
                onPress={() => setShowSavedAccounts(true)}
              >
                <Text style={s.savedAccountsBtnText}>
                  Switch account ({savedAccounts.length} saved)
                </Text>
              </Ripple>
            )}

            {showSavedAccounts && (
              <View style={s.savedAccountsList}>
                {savedAccounts.map((acc) => (
                  <View key={acc.username} style={s.savedAccountRow}>
                    <Ripple
                      style={s.savedAccountItem}
                      onPress={() => autoLogin(acc.username, acc.password)}
                    >
                      <View style={s.savedAvatar}>
                        {acc.profile_pic ? (
                          <Image source={{ uri: acc.profile_pic }} style={s.savedAvatarImg} />
                        ) : null}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={s.savedName}>{acc.username}</Text>
                        <Text style={s.savedHint}>Tap to sign in</Text>
                      </View>
                    </Ripple>
                    <Ripple
                      onPress={() => removeAccount(acc.username)}
                      style={s.removeBtn}
                    >
                      <Ionicons name="close" size={16} color={colors.textSecondary} />
                    </Ripple>
                  </View>
                ))}
                <Ripple
                  onPress={() => setShowSavedAccounts(false)}
                  style={s.hideSavedBtn}
                >
                  <Text style={[s.savedAccountsBtnText, { color: colors.textSecondary }]}>
                    Hide saved accounts
                  </Text>
                </Ripple>
              </View>
            )}

            {/* Inputs */}
            <View style={s.inputs}>
              <TextInput
                style={s.input}
                placeholder="Email, username, or phone"
                placeholderTextColor={colors.textSecondary}
                value={identifier}
                onChangeText={setIdentifier}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect={false}
              />
              <PasswordInput
                style={s.input}
                placeholder="Password"
                placeholderTextColor={colors.textSecondary}
                value={password}
                onChangeText={setPassword}
                autoComplete="current-password"
                returnKeyType="go"
                onSubmitEditing={() => !isLoading && handleLogin(identifier, password)}
              />
            </View>

            {/* Error */}
            {slowLogin && isLoading && (
              <Text accessibilityLiveRegion="polite" style={s.rememberLabel}>
                Still connecting to Textmob. This can take a little over a minute.
              </Text>
            )}
            {error ? (
              <Text style={s.errorText}>{error}</Text>
            ) : null}

            {/* Remember me + Forgot */}
            <View style={s.rememberRow}>
              <Ripple
                style={s.rememberCheck}
                onPress={() => setRememberMe(!rememberMe)}
              >
                <View style={[s.checkbox, rememberMe && s.checkboxActive]}>
                  {rememberMe && (
                    <Ionicons name="checkmark" size={12} color="#fff" />
                  )}
                </View>
                <Text style={s.rememberLabel}>Remember me</Text>
              </Ripple>
              <Ripple
                accessibilityRole="link"
                hitSlop={8}
                disabled={isLoading}
                onPress={() => navigation.navigate('ForgotPassword')}
              >
                <Text style={[s.rememberLabel, s.termsLink]}>Forgot password?</Text>
              </Ripple>
            </View>

            {/* Sign in button */}
            <Ripple
              style={[s.primaryBtn, isLoading && s.primaryBtnDisabled]}
              onPress={() => handleLogin(identifier, password)}
              disabled={isLoading}
            >
              {isLoading ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={s.primaryBtnText}>Sign in</Text>
              )}
            </Ripple>

            {/* Divider */}
            <View style={s.divider}>
              <View style={s.dividerLine} />
              <Text style={s.dividerText}>or</Text>
              <View style={s.dividerLine} />
            </View>

            {/* Create account */}
            <Ripple style={s.secondaryBtn} onPress={switchToSignup}>
              <Text style={s.secondaryBtnText}>Create account</Text>
            </Ripple>
          </View>

          {/* Terms */}
          <Text style={s.terms}>
            By continuing, you agree to our{' '}
            <Text accessibilityRole="link" onPress={() => Linking.openURL('https://textmob.web.app/terms.html')} style={s.termsLink}>Terms</Text> and{' '}
            <Text accessibilityRole="link" onPress={() => Linking.openURL('https://textmob.web.app/privacy.html')} style={s.termsLink}>Privacy Policy</Text>
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function makeStyles(colors: any, isDark: boolean) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.background },
    scroll: {
      flexGrow: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 16,
    },
    logoRow: { width: '100%', maxWidth: 384,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 24,
    },
    logoText: {
      fontSize: 24,
      fontWeight: '900',
      letterSpacing: -0.8,
      color: '#1e90ff',
      lineHeight: 30,
    },
    logoDot: { color: '#60a5fa' },
    logoLabel: { fontSize: 13, fontWeight: '700', color: '#9ca3af' },
    card: {
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 28,
      padding: 24,
      width: '100%',
      maxWidth: 384,
    },
    cardAccent: {
      width: 32,
      height: 4,
      backgroundColor: '#2B3EE8',
      borderRadius: 2,
      marginBottom: 20,
    },
    formSection: { marginBottom: 16 },
    title: { fontSize: 20, fontWeight: '700', color: colors.textPrimary },
    subtitle: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
    savedAccountsBtn: { marginBottom: 12 },
    savedAccountsBtnText: {
      fontSize: 12,
      color: '#2B3EE8',
      fontWeight: '600',
      textAlign: 'center',
    },
    savedAccountsList: {
      marginBottom: 12,
      backgroundColor: colors.background,
      borderRadius: 12,
      padding: 8,
    },
    savedAccountRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 6,
    },
    savedAccountItem: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 8 },
    savedAvatar: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.border,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
    },
    savedAvatarImg: {
      width: 32,
      height: 32,
      borderRadius: 16,
    },
    savedName: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
    savedHint: { fontSize: 11, color: colors.textSecondary },
    removeBtn: { padding: 8 },

    hideSavedBtn: { alignItems: 'center', paddingVertical: 4 },
    inputs: { gap: 10, marginBottom: 12 },
    input: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 14,
      fontSize: 16,
      backgroundColor: isDark ? '#303030' : '#f9fafb',
      color: colors.textPrimary,
    },
    errorText: {
      fontSize: 12,
      color: '#ef4444',
      marginBottom: 8,
      textAlign: 'center',
    },
    rememberRow: {
      flexWrap: 'wrap',
      gap: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 16,
    },
    rememberCheck: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    checkbox: {
      width: 16,
      height: 16,
      borderRadius: 4,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.card,
    },
    checkboxActive: { backgroundColor: '#2B3EE8', borderColor: '#2B3EE8' },
    checkmark: { color: '#fff', fontSize: 10, fontWeight: '800' },
    rememberLabel: { fontSize: 12, fontWeight: '500', color: colors.textSecondary },
    primaryBtn: {
      height: 44,
      borderRadius: 22,
      backgroundColor: '#2B3EE8',
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 12,
    },
    primaryBtnDisabled: { opacity: 0.5 },
    primaryBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
    divider: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginBottom: 12,
    },
    dividerLine: { flex: 1, height: 1, backgroundColor: colors.border },
    dividerText: { fontSize: 11, color: colors.textSecondary, fontWeight: '500' },
    secondaryBtn: {
      height: 44,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    secondaryBtnText: { fontSize: 14, fontWeight: '700', color: colors.textPrimary },
    terms: {
      fontSize: 11,
      color: colors.textSecondary,
      textAlign: 'center',
      marginTop: 16,
    },
    termsLink: { color: '#3b82f6', fontWeight: '500' },
  });
}
