import VerifyEmail from './VerifyEmail';
import AgeCheck from './AgeCheck';
import { appendMedia } from '../../utils/media';
import React, { useState, useEffect, useCallback } from 'react';
import {
  View, StyleSheet, Switch,
  ScrollView, Image, Modal, TextInput, ActivityIndicator, Linking
} from 'react-native';
import { Alert } from '../../components/Alerts';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { LIVE_STREAMING_ENABLED } from '../../config/live';
import { useAuth } from '../../context/AuthContext';
import { KEYS, storage } from '../../utils/storage';
import {
  getAccountStatsAPI, getProfileAPI, updateProfileAPI,
  changePasswordAPI, updateProfileTypeAPI,
  updateNotificationPrefsAPI
} from '../../api/auth';
import { migrateFriendsAPI } from '../../api/users';
import { apiFetch, apiGet, apiPost, apiDelete, clearApiCache } from '../../api/client';
import { likeCount, commentCount, viewCount } from '../../api/posts';
import { withExtension } from '../../utils/media';
import useProfileCache, { invalidateProfileCache } from '../../hooks/useProfileCache';
import { PushNotificationsSection } from '../../components/PushNotificationsSection';

const DEFAULT_PIC = 'https://api.dicebear.com/10.x/adventurer-neutral/png?seed=textmob&backgroundColor=18181b';

const SECTIONS = [
  {
    label: 'Dashboard',
    items: [
      { key: 'home', label: 'Overview', icon: 'home' },
      { key: 'monetize', label: 'Wallet & Earnings', icon: 'cash' },
      { key: 'analytics', label: 'Analytics', icon: 'bar-chart' },
    ],
  },
  {
    label: 'Content',
    items: [
      { key: 'composer', label: 'Create', icon: 'add-circle' },
      { key: 'posts', label: 'My Posts', icon: 'document-text' },
      { key: 'snaps', label: 'Snaps Studio', icon: 'videocam' },
    ],
  },
  {
    label: 'Growth',
    items: [
      { key: 'grow', label: 'Milestones', icon: 'trending-up' },
      { key: 'leaderboard', label: 'Leaderboard', icon: 'trophy' },
    ],
  },
  {
    label: 'Push Notifications',
    items: [
      { key: 'push', label: 'Push Notifications', icon: 'notifications' },
    ],
  },
  {
    label: 'Settings',
    items: [
      { key: 'verification', label: 'Verification', icon: 'checkmark-circle' },
      { key: 'profile', label: 'Edit Profile', icon: 'person' },
      { key: 'prefs', label: 'Preferences', icon: 'settings' },
      { key: 'report', label: 'Report a bug', icon: 'bug' },
      { key: 'deleteWeb', label: 'Delete account on web', icon: 'open-outline' },
      { key: 'logout', label: 'Log Out', icon: 'log-out' },
    ],
  },
] satisfies ReadonlyArray<{ label: string; items: ReadonlyArray<{ key: string; label: string; icon: keyof typeof Ionicons.glyphMap }> }>;

export default function AccountsCenterScreen({ navigation, route }: any) {
  const { colors, isDark } = useTheme();
  const { username, logout } = useAuth();
  const profile = useProfileCache(username || '');

  const [stats, setStats] = useState<{ mobcoins: number; rank: number | null } | null>(null);
  const [activeSub, setActiveSub] = useState<string | null>(null);
  const [posts, setPosts] = useState<any[]>([]);
  const [profileData, setProfileData] = useState<any>(null);
  const [profileFailed, setProfileFailed] = useState(false);

  useEffect(() => {
    if (username) {
      getAccountStatsAPI(username).then(r => { if (r.ok && r.data?.mobcoins != null) setStats(r.data); });
      apiGet(`/get-user-posts?username=${encodeURIComponent(username)}&viewer=${encodeURIComponent(username)}&lite=1`).then(r => {
        if (r.ok && Array.isArray(r.data)) setPosts(r.data);
      });
      getProfileAPI(username).then(r => { if (r.ok && r.data?.username) setProfileData(r.data); else setProfileFailed(true); });
    }
  }, [username]);

  const handleNav = (key: string) => {
    if (key === 'deleteWeb') Linking.openURL('https://textmob.web.app/delete').catch(() => Alert.alert('Open textmob.web.app/delete in your browser'));
    else if (key === 'reportbug') setActiveSub('report');
    else if (key === 'monetize' || key === 'wallet') navigation.navigate('Wallet');
    else if (key === 'leaderboard') navigation.navigate('HallOfFame');
    else if (key === 'composer') navigation.navigate('CreatePost');
    else if (key === 'logout') handleLogout();
    else if (['home', 'analytics', 'posts', 'snaps', 'grow', 'profile', 'prefs', 'push', 'verification', 'report'].includes(key)) setActiveSub(key);
  };

  useEffect(() => {
    const tab = route.params?.tab;
    if (tab && tab !== 'logout') handleNav(tab);
  }, [route.params?.tab]);

  const handleLogout = () => {
    Alert.alert('Log Out', 'Are you sure you want to log out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log Out', style: 'destructive', onPress: logout },
    ]);
  };

  const effectiveProfile = profileData || profile;
  const isOrg = (effectiveProfile?.profile_type || '').toLowerCase() === 'organisation';
  const postsCount = posts.length;

  const accent = isOrg ? '#7c3aed' : colors.primary;

  const renderSubScreen = () => {
    // Do not seed an editable form from partial cached data. In particular,
    // absent privacy flags must never overwrite the user's saved preferences.
    if (['profile', 'prefs', 'verification'].includes(activeSub || '') && !profileData) {
      return profileFailed
        ? <Text style={{ padding: 24, color: colors.textSecondary }}>Couldn’t load your profile. Reopen Account Center to retry.</Text>
        : <ActivityIndicator color={colors.primary} style={{ marginTop: 32 }} />;
    }
    switch (activeSub) {
      case 'home': return <OverviewTab username={username} profile={profile} profileData={profileData} stats={stats} posts={posts} isOrg={isOrg} colors={colors} isDark={isDark} setActiveSub={handleNav} accent={accent} />;


      case 'analytics': return <AnalyticsTab posts={posts} stats={stats} profile={profile} isOrg={isOrg} colors={colors} />;

      case 'posts': return <PostsTab navigation={navigation} profile={profileData} setProfile={setProfileData} posts={posts} setPosts={setPosts} username={username} colors={colors} isDark={isDark} setActiveSub={handleNav} />;
      case 'snaps': return <SnapsTab posts={posts} setPosts={setPosts} colors={colors} isDark={isDark} />;
      case 'grow': return <GrowTab stats={stats} profile={profile} postsCount={postsCount} username={username} isOrg={isOrg} colors={colors} isDark={isDark} setActiveSub={handleNav} accent={accent} />;
      case 'profile': return <EditProfileTab profile={profileData || profile} setProfileData={setProfileData} username={username} isOrg={isOrg} colors={colors} isDark={isDark} accent={accent} />;
      case 'prefs': return <PrefsTab user={profileData || profile} setProfileData={setProfileData}
        username={username} colors={colors} isDark={isDark} accent={accent} />;
        case 'push': return <PushNotificationsTab colors={colors} isDark={isDark} accent={accent} />;
      case 'report': return <ReportTab username={username} colors={colors} />;
      case 'verification': return <VerificationTab isOrg={isOrg} edit={() => handleNav('profile')} colors={colors} username={username} isDark={isDark} />;

      default: return null;
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <Ripple onPress={() => activeSub ? setActiveSub(null) : navigation.goBack()} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Ripple>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
          {activeSub ? getTabLabel(activeSub) : 'Account Center'}
        </Text>
        <View style={{ width: 40 }} />
      </View>

      {activeSub ? renderSubScreen() : (
        <ScrollView contentContainerStyle={{ paddingBottom: 100 }}>
          <Ripple style={[styles.profileCard, { backgroundColor: colors.card, borderBottomColor: colors.border }]} onPress={() => navigation.navigate('Profile', { username })}>
            <Image source={{ uri: profile.profile_pic || DEFAULT_PIC }} style={styles.profileAvatar} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.profileName, { color: colors.textPrimary }]}>@{username}</Text>
              {stats && (
                <View style={{ flexDirection: 'row', gap: 16, marginTop: 2 }}>
                  <Text style={styles.profileStat}>{stats.mobcoins} coins</Text>
                  {!!stats.rank && <Text style={styles.profileStat}>#{stats.rank} rank</Text>}
                </View>
              )}
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
          </Ripple>

          {SECTIONS.map((section, si) => (
            <View key={si} style={{ marginTop: 16, paddingHorizontal: 12 }}>
              <Text style={[styles.sectionLabel, { color: colors.textSecondary }]}>{section.label}</Text>
              <View style={[styles.sectionCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                {section.items.map((item, ii) => (
                    <Ripple
                      key={item.key}
                      style={[styles.menuRow, ii < section.items.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}
                      onPress={() => handleNav(item.key)}
                    >
                      <View style={[styles.menuIcon, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#f3f4f6' }]}>
                        <Ionicons name={item.icon} size={18} color={item.key === 'logout' ? '#dc2626' : colors.primary} />
                      </View>
                      <Text style={[styles.menuText, { color: item.key === 'logout' ? '#dc2626' : colors.textPrimary }]}>{item.label}</Text>
                      <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
                    </Ripple>
                ))}
              </View>
            </View>
          ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function getTabLabel(key: string): string {
  const labels: Record<string, string> = {
    home: 'Overview', monetize: 'Wallet & Earnings',
    analytics: 'Analytics', composer: 'Create', posts: 'My Posts',
    snaps: 'Snaps Studio', grow: 'Milestones', leaderboard: 'Leaderboard',
    profile: 'Edit Profile', prefs: 'Preferences', push: 'Push Notifications', report: 'Report a bug', verification: 'Account Verification',
  };
  return labels[key] || key.charAt(0).toUpperCase() + key.slice(1);
}

function OverviewTab({ username, profile, profileData, stats, posts, isOrg, colors, isDark, setActiveSub, accent }: any) {
  const followers = (profile?.followers || []).length;
  const likesCount = posts.reduce((acc: number, p: any) => acc + likeCount(p), 0);
  const commentsCount = posts.reduce((acc: number, p: any) => acc + commentCount(p), 0);
  const totalInteractions = likesCount + commentsCount;
  const mobcoins = stats?.mobcoins ?? 0;
  const rank = stats?.rank ?? null;
  const avgInteractions = posts.length ? (totalInteractions / posts.length).toFixed(1) : '0';
  const ngnValue = (mobcoins * 0.1).toLocaleString();

  return (
    <ScrollView style={{ padding: 16 }}>
      {!profile?.verified && (
        <Ripple onPress={() => setActiveSub('verification')} style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: '#C1CBFD', marginBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#EEF1FE', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="checkmark-circle" size={22} color="#2B3EE8" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', fontSize: 13, color: colors.textPrimary }}>Get verified</Text>
            <Text style={{ fontSize: 11, color: colors.textSecondary }}>Get a blue tick to increase trust</Text>
          </View>
          <View style={{ backgroundColor: '#2B3EE8', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 }}>
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 11 }}>Get Verified</Text>
          </View>
        </Ripple>
      )}
      {!isOrg && (
        <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: '#e9d5ff', marginBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#faf5ff', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="flash" size={22} color="#9333ea" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', fontSize: 13, color: colors.textPrimary }}>Switch to Organisation</Text>
            <Text style={{ fontSize: 11, color: colors.textSecondary }}>Unlock earnings & analytics</Text>
          </View>
          <Ripple onPress={() => setActiveSub('profile')} style={{ backgroundColor: '#2B3EE8', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 }}>
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 11 }}>Switch</Text>
          </Ripple>
        </View>
      )}
      <Text style={[styles.subTitle, { color: colors.textPrimary }]}>Dashboard</Text>
      <View style={{ borderRadius: 16, overflow: 'hidden', marginBottom: 16 }}>
        <View style={{ padding: 20, backgroundColor: isOrg ? '#7c3aed' : '#2B3EE8' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 }}>
            <Image source={{ uri: profile?.profile_pic || DEFAULT_PIC }} style={{ width: 44, height: 44, borderRadius: 10, borderWidth: 2, borderColor: 'rgba(255,255,255,0.2)' }} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#fff', fontWeight: '700', fontSize: 15 }}>{profile?.fullname || username}</Text>
              <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 11 }}>@{username}</Text>
            </View>
            {isOrg && <View style={{ backgroundColor: 'rgba(255,255,255,0.2)', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4 }}><Text style={{ color: '#fff', fontSize: 9, fontWeight: '800' }}>PRO</Text></View>}
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[
              { label: 'Followers', value: followers.toLocaleString() },
              { label: 'Balance', value: `₦${ngnValue}` },
              { label: 'Interactions', value: totalInteractions.toLocaleString() },
            ].map(s => (
              <View key={s.label} style={{ flex: 1, backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 10, padding: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' }}>
                <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 9, marginBottom: 4 }}>{s.label}</Text>
                <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{s.value}</Text>
              </View>
            ))}
          </View>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
        {[
          { label: 'Create', icon: 'add-circle', tab: 'composer', bg: '#EEF1FE', color: '#2B3EE8' },
          { label: 'Wallet & Earnings', icon: 'cash', tab: 'monetize', bg: '#ecfdf5', color: '#059669' },
          { label: 'Analytics', icon: 'bar-chart', tab: 'analytics', bg: '#faf5ff', color: '#9333ea' },
          { label: 'Profile', icon: 'person', tab: 'profile', bg: '#fff7ed', color: '#ea580c' },
        ].map(a => (
          <Ripple key={a.tab} onPress={() => setActiveSub(a.tab)} style={{ flex: 1, alignItems: 'center', gap: 6, padding: 10, borderRadius: 12, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border }}>
            <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: a.bg, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={a.icon as any} size={16} color={a.color} />
            </View>
            <Text style={{ fontSize: 9, fontWeight: '600', color: colors.textSecondary }}>{a.label}</Text>
          </Ripple>
        ))}
      </View>
      <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: colors.textPrimary }}>Avg. interactions</Text>
          <Text style={{ fontSize: 15, fontWeight: '800', color: accent }}>{avgInteractions}</Text>
        </View>
        <View style={{ height: 6, backgroundColor: isDark ? '#374151' : '#f3f4f6', borderRadius: 3, overflow: 'hidden' }}>
          <View style={{ height: '100%', backgroundColor: accent, width: `${Math.min(100, (Number(avgInteractions) / 5) * 100)}%`, borderRadius: 3 }} />
        </View>
        <Text style={{ color: colors.textSecondary, fontSize: 11, marginTop: 6 }}>{totalInteractions} total across {posts.length} posts</Text>
      </View>
      {rank && (
        <Ripple style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 12 }]} onPress={() => setActiveSub('grow')}>
          <View style={{ width: 36, height: 36, borderRadius: 8, backgroundColor: '#fefce8', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="trophy" size={18} color="#eab308" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', fontSize: 13, color: colors.textPrimary }}>#{rank} on leaderboard</Text>
            <Text style={{ fontSize: 11, color: colors.textSecondary }}>Keep posting to climb higher</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
        </Ripple>
      )}
    </ScrollView>
  );
}

function ReportTab({ username, colors }: any) {
  const [kind, setKind] = useState('Bug');
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);
  const submit = async () => {
    if (!details.trim() || sending) return;
    setSending(true);
    const res = await apiPost('/report-content', { reporter: username, target: 'textmob-app', type: 'bug', reason: kind, details: details.trim() });
    setSending(false);
    if (!res.ok) { Alert.alert('Couldn’t send your report', res.error || 'Please try again.'); return; }
    setDetails('');
    Alert.alert('Thanks for the report', 'Your feedback has been sent.');
  };
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 16 }}>
    <Text style={{ fontSize: 20, fontWeight: '800', color: colors.textPrimary }}>What went wrong?</Text>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {['Bug', 'Crash', 'Performance', 'Visual issue', 'Something else'].map(label =>
        <Ripple key={label} onPress={() => setKind(label)} style={{ padding: 12, borderRadius: 20, backgroundColor: kind === label ? colors.primary : colors.track }}>
          <Text style={{ color: kind === label ? '#fff' : colors.textPrimary }}>{label}</Text>
        </Ripple>)}
    </View>
    <TextInput multiline textAlignVertical="top" value={details} onChangeText={setDetails} maxLength={2000}
      placeholder="What happened? Include the steps to reproduce it." placeholderTextColor={colors.textSecondary}
      style={{ color: colors.textPrimary, fontSize: 16, minHeight: 140, borderRadius: 16, padding: 16, backgroundColor: colors.card }} />
    <Ripple disabled={sending || !details.trim()} onPress={submit} style={{ backgroundColor: colors.primary, borderRadius: 24, padding: 16, opacity: details.trim() ? 1 : 0.5 }}>
      <Text style={{ color: '#fff', textAlign: 'center', fontWeight: '700' }}>{sending ? 'Sending…' : 'Send report'}</Text>
    </Ripple>
  </ScrollView>;
}

function VerificationTab({ colors, username, isDark, isOrg, edit }: any) {
  const [opening, setOpening] = useState(false);
  const [revision,reloadReview] = useState(0);
  const refreshReview = () => {setReview(null);reloadReview(v=>v+1);};
  const [review, setReview] = useState<any>(null);
  useEffect(() => {
    if (opening || !username) return;
    let active = true;
    async function refresh() {
      try {
        const result = await apiFetch('/api/age/status',{cache:'no-store'});
        if (!result.ok) throw Error();
        const data = result.data;
        if (active) setReview(data);
      } catch {
        if (active) setReview({status:'unavailable'});
      }
    }
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => { active=false; clearInterval(timer); };
  }, [username, opening, revision]);

  const closeCheck = useCallback(()=>setOpening(false), []);
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    async function checkStatus() {
      try {
        const res = await apiGet(`/api/textmob-plus/status?username=${encodeURIComponent(username)}`);
        if (res.ok) setStatus(res.data);
      } catch (e) {}
      setLoading(false);
    }
    checkStatus();
  }, [username]);

  if (!loading && !isOrg && status?.profile_type !== 'organisation') return (
    <View style={{ margin: 16, gap: 16, backgroundColor: colors.card, padding: 20, borderRadius: 20 }}>
      <Text style={{ fontWeight: '800', color: colors.textPrimary, fontSize: 18 }}>Organisation account required</Text>
      <Text style={{ color: colors.textSecondary }}>Switch this profile to an Organisation account to get verified. Your existing content stays on your account.</Text>
      <Ripple onPress={edit} style={{ paddingVertical: 12 }}><Text style={{ color: colors.primary, fontWeight: '700' }}>Set up Organisation account</Text></Ripple>
    </View>
  );
  const isActive = String(status?.verified) === 'true';
  const daysLeft = status?.verified_until
    ? Math.max(0, Math.ceil((new Date(status.verified_until).getTime() - Date.now()) / 86400000))
    : 0;

  if (opening) return <AgeCheck onClose={closeCheck}/>;
  if (loading || !review) return <ActivityIndicator style={{margin:30}} color="#2b3ee8"/>;
  if (review.status==='unavailable') return <Ripple style={{padding:20}} onPress={refreshReview}><Text style={{color:colors.textPrimary}}>Couldn’t load verification. Tap to retry.</Text></Ripple>;
  if (review.status==='email') return (
    <ScrollView contentContainerStyle={{padding:16,gap:14}} keyboardShouldPersistTaps="handled">
      <Text style={{fontSize:13,fontWeight:'700',color:colors.primary}}>1 of 3 · Email</Text>
      <Text style={{color:colors.textSecondary}}>{isActive?'Your badge is active. Verify your email before renewing.':'Next, a reviewer checks your face photos. Pay ₦1,000 only after approval.'}</Text>
      <VerifyEmail edit={edit} onVerified={refreshReview}/>
    </ScrollView>
  );
  if (review?.status === 'pending' || review?.status === 'approved') return (
    <View style={{margin:16,padding:20,gap:14,backgroundColor:colors.card,borderRadius:20}}>
      <Text style={{fontWeight:'700',color:colors.primary}}>{review.status==='pending'?'2 of 3 · Face review':'3 of 3 · Payment'}</Text>
      <Text style={{fontWeight:'800',fontSize:18,color:colors.textPrimary}}>{review.status==='pending'?'Photos under review':'You’re eligible to pay'}</Text>
      {review.status==='pending' ? <Text style={{color:colors.textSecondary}}>A reviewer will check your photos. We’ll notify you when you’re eligible to pay.</Text> : <>
        <Text style={{color:colors.textSecondary}}>Pay ₦1,000 by {new Date(review.payUntil).toLocaleString()} for 30 days of verification.</Text>
        <Ripple onPress={()=>Linking.openURL(review.link).catch(()=>Alert.alert('Could not open WhatsApp.'))} style={{backgroundColor:'#2B3EE8',padding:14,borderRadius:12}}>
          <Text style={{color:'white',textAlign:'center',fontWeight:'700'}}>Continue on WhatsApp</Text>
        </Ripple>
      </>}
    </View>
  );
  const beginAgeCheck = () => setOpening(true);

  return (
    <ScrollView style={{ padding: 16 }}>
      <Text style={[styles.subTitle, { color: colors.textPrimary }]}>{isActive?'Verification active':'2 of 3 · Face verification'}</Text>
      {review.status==='declined' && <Text style={{color:colors.textSecondary}}>Your last check was declined. You can submit new photos.</Text>}

      {isActive && (
        <View style={[styles.cardBlock, { backgroundColor: '#EEF1FE', borderColor: '#C1CBFD', alignItems: 'center', paddingVertical: 24, marginBottom: 12 }]}>
          <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: '#DDE4FE', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
            <Ionicons name="checkmark-circle" size={24} color="#2B3EE8" />
          </View>
          <Text style={{ fontWeight: '700', fontSize: 14, color: '#1e40af', marginBottom: 4 }}>You're Verified!</Text>
          <Text style={{ color: '#2B3EE8', fontSize: 12, textAlign: 'center', marginBottom: 8 }}>
            {daysLeft > 0 ? `${daysLeft} day${daysLeft !== 1 ? 's' : ''} remaining.` : 'Expiring soon.'}
          </Text>
          <View style={{ backgroundColor: '#DDE4FE', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, marginBottom: 12 }}>
            <Text style={{ color: '#2B3EE8', fontSize: 11, fontWeight: '600' }}>Renews at ₦1000/month via WhatsApp</Text>
          </View>
          <Ripple disabled={opening} onPress={beginAgeCheck} style={{ backgroundColor: '#2B3EE8', paddingVertical: 12, paddingHorizontal: 24, borderRadius: 12 }}>
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>Check age to renew</Text>
          </Ripple>
        </View>
      )}

      {!isActive && !loading && (
        <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={{ alignItems: 'center', paddingVertical: 24, paddingHorizontal: 16 }}>
            <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: '#EEF1FE', alignItems: 'center', justifyContent: 'center', marginBottom: 16 }}>
              <Ionicons name="checkmark-circle" size={28} color="#2B3EE8" />
            </View>
            <Text style={{ fontWeight: '700', fontSize: 16, color: colors.textPrimary, marginBottom: 4 }}>Get Verified on Textmob</Text>
            <Text style={{ color: colors.textSecondary, fontSize: 13, textAlign: 'center', marginBottom: 20 }}>
              Stand out with a blue tick. Build trust and credibility.{'\n'}14+ only. A reviewer checks your photos before payment.
            </Text>

            <View style={{ width: '100%', backgroundColor: isDark ? '#1a1a2e' : '#f8fafc', borderRadius: 12, padding: 16, marginBottom: 20 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 }}>
                <Text style={{ fontSize: 13, color: colors.textSecondary }}>Verified Badge</Text>
                <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textPrimary }}>Blue Tick</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 }}>
                <Text style={{ fontSize: 13, color: colors.textSecondary }}>Duration</Text>
                <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textPrimary }}>1 Month</Text>
              </View>
              <View style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12, flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.textPrimary }}>Total</Text>
                <Text style={{ fontSize: 18, fontWeight: '800', color: '#2B3EE8' }}>₦1000</Text>
              </View>
            </View>

            <Ripple
              disabled={opening} onPress={beginAgeCheck}
              style={{ width: '100%', height: 48, backgroundColor: '#2B3EE8', borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 }}
            >
              <Ionicons name="camera-outline" size={18} color="#fff" />
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: 14 }}>{opening ? 'Opening…' : 'Start age check'}</Text>
            </Ripple>
          </View>
          <View style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: isDark ? '#1a1a2e' : '#f8fafc' }}>
            <Text style={{ fontSize: 11, color: colors.textSecondary, textAlign: 'center' }}>Our team confirms your payment on WhatsApp and activates your badge (valid 30 days).</Text>
          </View>
        </View>
      )}

      {loading && (
        <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border, alignItems: 'center', paddingVertical: 32 }]}>
          <ActivityIndicator size="large" color="#2B3EE8" />
        </View>
      )}

      <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border, marginTop: 12 }]}>
        <Text style={{ fontWeight: '700', fontSize: 13, color: colors.textPrimary, marginBottom: 12, paddingHorizontal: 16 }}>What you get</Text>
        {[
          'Blue verified tick on your profile',
          'Higher trust in search results',
          'Priority in suggested users',
          'Visible credibility badge on posts',
        ].map((item, i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, marginBottom: 10 }}>
            <Ionicons name="checkmark" size={14} color="#2B3EE8" />
            <Text style={{ fontSize: 13, color: colors.textSecondary }}>{item}</Text>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function AnalyticsTab({ posts, stats, profile, isOrg, colors }: any) {
  const likesCount = posts.reduce((acc: number, p: any) => acc + likeCount(p), 0);
  const commentsCount = posts.reduce((acc: number, p: any) => acc + commentCount(p), 0);
  const totalInteractions = likesCount + commentsCount;
  const mobcoins = stats?.mobcoins ?? 0;

  if (!isOrg) {
    return (
      <ScrollView style={{ padding: 16 }} contentContainerStyle={{ alignItems: 'center', paddingTop: 64 }}>
        <View style={{ width: 48, height: 48, borderRadius: 12, backgroundColor: '#faf5ff', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
          <Ionicons name="bar-chart" size={24} color="#9333ea" />
        </View>
        <Text style={{ fontWeight: '700', fontSize: 15, color: colors.textPrimary, marginBottom: 4 }}>Analytics for Organisations</Text>
        <Text style={{ color: colors.textSecondary, fontSize: 12, textAlign: 'center' }}>Switch to a Organisation account in Edit Profile to unlock detailed analytics.</Text>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={{ padding: 16 }}>
      <Text style={[styles.subTitle, { color: colors.textPrimary }]}>Analytics</Text>
      <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 }}>
          <View style={{ flex: 1, alignItems: 'center', padding: 12 }}>
            <Text style={{ fontSize: 22, fontWeight: '800', color: '#2B3EE8' }}>{likesCount}</Text>
            <Text style={{ color: colors.textSecondary, fontSize: 11 }}>Likes</Text>
          </View>
          <View style={{ flex: 1, alignItems: 'center', padding: 12 }}>
            <Text style={{ fontSize: 22, fontWeight: '800', color: '#059669' }}>{commentsCount}</Text>
            <Text style={{ color: colors.textSecondary, fontSize: 11 }}>Comments</Text>
          </View>
          <View style={{ flex: 1, alignItems: 'center', padding: 12 }}>
            <Text style={{ fontSize: 22, fontWeight: '800', color: '#d97706' }}>{mobcoins}</Text>
            <Text style={{ color: colors.textSecondary, fontSize: 11 }}>Coins</Text>
          </View>
        </View>
      </View>
      <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.cardHeader, { color: colors.textPrimary }]}>Interaction Summary</Text>
        <Text style={{ color: colors.textSecondary, fontSize: 14, marginVertical: 8 }}>
          Total Interactions: {totalInteractions}
        </Text>
        <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
          Based on {posts.length} posts
        </Text>
      </View>
    </ScrollView>
  );
}

// The server credits a milestone separately for each post. Only the wallet
// endpoint knows the amount actually paid out.
const milestoneValue = (likes: number) => Math.floor(likes / 5) * 100;

function PostsTab({ posts, setPosts, username, colors, isDark, setActiveSub, navigation, profile, setProfile }: any) {
  const [pinning, setPinning] = useState(false);
  const [viewerPost, setViewerPost] = useState<string | null>(null);
  const [viewers, setViewers] = useState<any[] | null>(null);
  const [viewerError, setViewerError] = useState(false);
  const pinned = profile?.pinned_post_id || profile?.pinned_post?.id;
  const togglePin = async (id: string) => {
    if (pinning) return;
    setPinning(true);
    const postId = String(id) === String(pinned) ? null : id;
    const res = await apiPost('/pin-post', { username, postId });
    setPinning(false);
    if (!res.ok) { Alert.alert('Couldn’t change pinned post', res.error); return; }
    setProfile((p: any) => ({ ...p, pinned_post_id: postId, pinned_post: null }));
    clearApiCache();
    invalidateProfileCache(username);
  };

  useEffect(() => {
    if (!viewerPost) return;
    let active = true;
    setViewers(null);
    setViewerError(false);
    apiGet('/post-viewers?postId=' + encodeURIComponent(viewerPost) + '&username=' + encodeURIComponent(username)).then(res => {
      if (!active) return;
      setViewerError(!res.ok);
      setViewers(Array.isArray(res.data?.viewers) ? res.data.viewers : []);
    });
    return () => { active = false; };
  }, [viewerPost, username]);
  const [editingPost, setEditingPost] = useState<any>(null);
  const [editText, setEditText] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [boostingPost, setBoostingPost] = useState<any>(null);
  const [boostAmount, setBoostAmount] = useState(1);
  const [boosting, setBoosting] = useState(false);
  const [balance, setBalance] = useState(0);
  const [sortBy, setSortBy] = useState<string>('newest');
  const [searchQuery, setSearchQuery] = useState('');
  const filtered = posts
    .filter((p: any) => p.type !== 'snap')
    .filter((p: any) => p.disabled_for_now !== true && p.disabled !== true)
    .filter((p: any) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (p.text || '').toLowerCase().includes(q) || (p.title || '').toLowerCase().includes(q);
    })
    .sort((a: any, b: any) => {
      if (sortBy === 'newest') return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      if (sortBy === 'liked') return likeCount(b) - likeCount(a);
      if (sortBy === 'closest-to-payout') {
        const aLen = likeCount(a);
        const bLen = likeCount(b);
        const aNext = 5 - (aLen % 5);
        const bNext = 5 - (bLen % 5);
        return aNext - bNext;
      }
      if (sortBy === 'earned') {
        const aEarn = milestoneValue(likeCount(a));
        const bEarn = milestoneValue(likeCount(b));
        return bEarn - aEarn;
      }
      return 0;
    });

  useEffect(() => {
    apiGet(`/api/user/stats?username=${encodeURIComponent(username)}`).then((r: any) => {
      if (r.ok && r.data) setBalance(r.data.mobcoins || 0);
    }).catch(() => {});
  }, [username]);

  const saveEdit = async () => {
    setSaving(true);
    try {
      const res = await apiPost('/edit-post', { postId: editingPost.id, username, text: editText });
      if (res.ok) {
        setPosts((prev: any[]) => prev.map((p: any) => p.id === editingPost.id ? { ...p, text: editText } : p));
        setEditingPost(null);
      } else {
        Alert.alert('Error', res.data?.error || 'Failed to edit');
      }
    } catch {
      Alert.alert('Error', 'Failed to edit');
    } finally {
      setSaving(false);
    }
  };

  const deletePost = (postId: string) => {
    Alert.alert('Delete Post', 'Delete this post permanently?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        setDeletingId(postId);
        try {
          const res = await apiDelete(`/delete-post?postId=${encodeURIComponent(postId)}`);
          if (res.ok) setPosts((prev: any[]) => prev.filter((p: any) => p.id !== postId));
        } catch (e) { /* ignore */ }
        finally { setDeletingId(null); }
      }},
    ]);
  };

  const handleBoost = async () => {
    if (!boostingPost || boostAmount < 1) return;
    const cost = boostAmount * 100;
    if (balance < cost) { Alert.alert('Insufficient Balance', `Need ${cost.toLocaleString()} mobcoins, have ${balance.toLocaleString()}.`); return; }
    setBoosting(true);
    try {
      const res = await apiPost('/api/boost-post', { postId: boostingPost.id, username, boostAmount });
      if (!res.ok || res.data?.error) { Alert.alert('Error', res.data?.error || 'Boost failed'); return; }
      setBalance((prev: number) => prev - cost);
      const fresh = await apiGet(`/get-user-posts?username=${encodeURIComponent(username)}&viewer=${encodeURIComponent(username)}&lite=1`);
      if (fresh.ok && fresh.data) setPosts(fresh.data);
      setBoostingPost(null);
      setBoostAmount(1);
      Alert.alert('Boosted!', `+${boostAmount} pts (cost: ${cost.toLocaleString()} mobcoins).`);
    } catch { Alert.alert('Error', 'Boost failed'); }
    finally { setBoosting(false); }
  };

  if (!filtered.length) {
    return (
      <ScrollView style={{ padding: 16 }} contentContainerStyle={{ alignItems: 'center', paddingTop: 64 }}>
        <View style={{ width: 48, height: 48, borderRadius: 12, backgroundColor: isDark ? '#374151' : '#f3f4f6', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
          <Ionicons name="document-text-outline" size={24} color={colors.textSecondary} />
        </View>
        <Text style={{ fontWeight: '700', fontSize: 15, color: colors.textPrimary, marginBottom: 4 }}>No posts yet</Text>
        <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 16, textAlign: 'center' }}>Create your first post to get started.</Text>
        <Ripple onPress={() => setActiveSub('composer')} style={{ backgroundColor: '#2B3EE8', paddingHorizontal: 24, paddingVertical: 10, borderRadius: 10 }}>
          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>New post</Text>
        </Ripple>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={{ padding: 16 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <View>
          <Text style={[styles.subTitle, { color: colors.textPrimary, marginBottom: 0 }]}>My Posts</Text>
          <Text style={{ color: colors.textSecondary, fontSize: 11 }}>{filtered.length} posts</Text>
        </View>
        <Ripple onPress={() => setActiveSub('composer')} style={{ backgroundColor: '#2B3EE8', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 }}>
          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 11 }}>New post</Text>
        </Ripple>
      </View>

      <View style={{ backgroundColor: isDark ? '#303030' : '#f3f4f6', borderRadius: 10, paddingHorizontal: 12, height: 40, marginBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="search" size={16} color={colors.textSecondary} />
        <TextInput
          placeholder="Search posts..."
          placeholderTextColor={colors.textSecondary}
          value={searchQuery}
          onChangeText={setSearchQuery}
          style={{ flex: 1, color: colors.textPrimary, fontSize: 13, padding: 0 }}
        />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }} contentContainerStyle={{ gap: 6 }}>
        {[{ k: 'newest', l: 'Newest' }, { k: 'liked', l: 'Most Liked' }, { k: 'closest-to-payout', l: 'Closest to Payout' }, { k: 'earned', l: 'Top Earned' }].map(s => (
          <Ripple key={s.k} onPress={() => setSortBy(s.k)} style={{ paddingHorizontal: 14, paddingVertical: 7, borderRadius: 10, backgroundColor: sortBy === s.k ? '#2B3EE8' : isDark ? '#374151' : '#e5e7eb' }}>
            <Text style={{ color: sortBy === s.k ? '#fff' : colors.textSecondary, fontSize: 11, fontWeight: '600' }}>{s.l}</Text>
          </Ripple>
        ))}
      </ScrollView>

      {filtered.map((post: any) => {
        const likes = likeCount(post);
        const earned = milestoneValue(likes);
        const nextPayout = 5 - (likes % 5);
        const pct = ((likes % 5) / 5) * 100;
        const views = viewCount(post);

        return (
        <View key={post.id} style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, backgroundColor: isDark ? '#303030' : '#f8fafc' }}>
                  <Text style={{ fontWeight: '700', fontSize: 11, color: colors.textPrimary, textTransform: 'capitalize' }}>{post.type || 'Post'}</Text>
                </View>
                {earned > 0 && <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: '#d1fae5' }}><Text style={{ fontWeight: '800', fontSize: 10, color: '#047857' }}>+{earned} milestone coins</Text></View>}
              </View>
              <Text style={{ color: colors.textSecondary, fontSize: 10 }}>
                {post.created_at ? new Date(post.created_at).toLocaleDateString() : ''}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 4 }}>
              <Ripple onPress={() => { setEditingPost(post); setEditText(post.text?.replace(/<[^>]*>/g, '') || ''); }} style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: isDark ? '#374151' : '#f3f4f6', alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="pencil" size={14} color={colors.textSecondary} />
              </Ripple>
              <Ripple onPress={() => deletePost(post.id)} disabled={deletingId === post.id} style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: isDark ? '#374151' : '#f3f4f6', alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="trash-outline" size={14} color="#dc2626" />
              </Ripple>
            </View>
          </View>
          <Text style={{ color: colors.textPrimary, fontSize: 13, marginTop: 6, lineHeight: 20 }}>{post.text?.replace(/<[^>]*>/g, '')}</Text>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, marginTop: 8 }}>
            <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
              ❤️ {likes}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
              💬 {commentCount(post)}
            </Text>
            <Ripple accessibilityLabel={`${views} views, see viewers`} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44, paddingHorizontal: 11, borderRadius: 22, borderWidth: 1, borderColor: colors.primary }} onPress={() => setViewerPost(String(post.id))}>
              <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>{views} views · See who</Text>
              <Ionicons name="chevron-forward" size={14} color={colors.primary} />
            </Ripple>
            <Ripple disabled={pinning} hitSlop={8} onPress={() => togglePin(post.id)}>
              <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>{String(pinned) === String(post.id) ? 'Unpin' : 'Pin post'}</Text>
            </Ripple>
            {post.type === 'poll' && <Text style={{ color: '#2B3EE8', fontSize: 10, fontWeight: '600' }}>Poll</Text>}
          </View>

          {earned > 0 && (
            <View style={{ marginTop: 10, backgroundColor: '#f0fdf4', borderRadius: 10, borderWidth: 1, borderColor: '#bbf7d0', padding: 12 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#047857' }}>Milestone progress</Text>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#047857' }}>{likes % 5}/5</Text>
              </View>
              <View style={{ height: 6, backgroundColor: '#dcfce7', borderRadius: 3, overflow: 'hidden' }}>
                <View style={{ height: '100%', backgroundColor: '#10b981', width: `${pct}%`, borderRadius: 3 }} />
              </View>
              <Text style={{ fontSize: 10, color: '#047857', marginTop: 4 }}>100 Mobcoins every 5 likes — {nextPayout} more for next milestone</Text>
            </View>
          )}

          <Ripple onPress={() => { setBoostingPost(post); setBoostAmount(1); }} style={{ marginTop: 10, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: '#fed7aa', backgroundColor: '#fff7ed', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Ionicons name="flash" size={14} color="#f97316" />
            <Text style={{ fontSize: 13, fontWeight: '700', color: '#f97316' }}>Boost Post</Text>
            {post.boost_score > 0 && <Text style={{ fontSize: 11, color: '#f97316', opacity: 0.7 }}>({post.boost_score} pts)</Text>}
          </Ripple>
        </View>
        );
      })}

      {/* Boost Modal */}
      <Modal visible={!!viewerPost} transparent animationType="slide" onRequestClose={() => setViewerPost(null)}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#02061777' }}>
          <Ripple accessibilityLabel="Dismiss" style={{ flex: 1 }} onPress={() => setViewerPost(null)} />
          <View style={{ maxHeight: '80%', padding: 20, paddingBottom: 36, backgroundColor: colors.card, borderTopLeftRadius: 24, borderTopRightRadius: 24 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '800', fontSize: 18, color: colors.textPrimary }}>Post viewers</Text>
              <Ripple accessibilityLabel="Close viewers" style={{ padding: 12 }} onPress={() => setViewerPost(null)}>
                <Ionicons name="close" size={20} color={colors.textPrimary} />
              </Ripple>
            </View>
            {!viewers ? <ActivityIndicator color={colors.primary} /> :
              <ScrollView>{!viewers.length && <Text style={{ color: colors.textSecondary }}>{viewerError ? 'Couldn’t load viewers.' : 'No viewers yet'}</Text>}
                {viewers.map(person => <Ripple key={person.username} onPress={() => {
                  setViewerPost(null);
                  navigation.push('Profile', { username: person.username });
                }} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 10 }}>
                  <Image source={{ uri: person.profile_pic || DEFAULT_PIC }} style={{ width: 40, height: 40, borderRadius: 20 }} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>{person.fullname || person.username}</Text>
                    <Text style={{ color: colors.textSecondary }}>@{person.username}</Text>
                  </View>
                  {!!person.viewed_at && <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{new Date(person.viewed_at).toLocaleDateString()}</Text>}
                </Ripple>)}
              </ScrollView>}
          </View>
        </View>
      </Modal>

      <Modal visible={!!boostingPost} transparent animationType="slide" onRequestClose={() => setBoostingPost(null)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Boost Post</Text>
            {boostingPost && (
              <>
                <View style={{ backgroundColor: '#fff7ed', borderRadius: 12, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: '#fed7aa' }}>
                  <Text style={{ fontSize: 11, color: colors.textSecondary }}>Current boost score</Text>
                  <Text style={{ fontSize: 22, fontWeight: '800', color: '#f97316' }}>{boostingPost.boost_score || 0} pts</Text>
                </View>

                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.textPrimary, marginBottom: 8 }}>Boost amount</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
                  <Ripple onPress={() => setBoostAmount(Math.max(1, boostAmount - 1))} style={{ width: 40, height: 40, borderRadius: 8, backgroundColor: isDark ? '#374151' : '#f3f4f6', alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ fontSize: 18, fontWeight: '700', color: colors.textPrimary }}>−</Text>
                  </Ripple>
                  <TextInput
                    value={String(boostAmount)}
                    onChangeText={t => setBoostAmount(Math.min(100, Math.max(1, parseInt(t) || 1)))}
                    keyboardType="number-pad"
                    style={{ flex: 1, height: 40, textAlign: 'center', backgroundColor: isDark ? '#303030' : '#f8fafc', borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.textPrimary, fontWeight: '700', fontSize: 15 }}
                  />
                  <Ripple onPress={() => setBoostAmount(Math.min(100, boostAmount + 1))} style={{ width: 40, height: 40, borderRadius: 8, backgroundColor: isDark ? '#374151' : '#f3f4f6', alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ fontSize: 18, fontWeight: '700', color: colors.textPrimary }}>+</Text>
                  </Ripple>
                </View>

                <View style={{ backgroundColor: isDark ? '#303030' : '#f8fafc', borderRadius: 12, padding: 14, marginBottom: 16 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
                    <Text style={{ fontSize: 12, color: colors.textSecondary }}>Cost</Text>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textPrimary }}>{(boostAmount * 100).toLocaleString()} mobcoins</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
                    <Text style={{ fontSize: 12, color: colors.textSecondary }}>Balance</Text>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: balance >= boostAmount * 100 ? '#10b981' : '#ef4444' }}>{balance.toLocaleString()} mobcoins</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: 12, color: colors.textSecondary }}>New score</Text>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#f97316' }}>{(boostingPost.boost_score || 0) + boostAmount} pts</Text>
                  </View>
                </View>

                <View style={{ flexDirection: 'row', gap: 12 }}>
                  <Ripple onPress={() => setBoostingPost(null)} style={{ flex: 1, paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center' }}>
                    <Text style={{ color: colors.textSecondary, fontWeight: '600' }}>Cancel</Text>
                  </Ripple>
                  <Ripple onPress={handleBoost} disabled={boosting || balance < boostAmount * 100} style={{ flex: 1, paddingVertical: 14, borderRadius: 12, backgroundColor: '#f97316', alignItems: 'center', opacity: (boosting || balance < boostAmount * 100) ? 0.5 : 1, flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
                    {boosting ? <ActivityIndicator color="#fff" /> : <><Ionicons name="flash" size={16} color="#fff" /><Text style={{ color: '#fff', fontWeight: '800' }}>Boost {boostAmount}pt</Text></>}
                  </Ripple>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>

      <Modal visible={!!editingPost} transparent animationType="slide" onRequestClose={() => setEditingPost(null)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Edit post</Text>
            <TextInput
              value={editText}
              onChangeText={setEditText}
              multiline
              numberOfLines={5}
              style={[styles.input, { backgroundColor: isDark ? '#303030' : '#f8fafc', color: colors.textPrimary, borderColor: colors.border, minHeight: 120, textAlignVertical: 'top', paddingTop: 14 }]}
            />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Ripple onPress={() => setEditingPost(null)} style={{ flex: 1, paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center' }}>
                <Text style={{ color: colors.textSecondary, fontWeight: '600' }}>Cancel</Text>
              </Ripple>
              <Ripple onPress={saveEdit} disabled={saving} style={{ flex: 1, paddingVertical: 14, borderRadius: 12, backgroundColor: '#2B3EE8', alignItems: 'center', opacity: saving ? 0.5 : 1 }}>
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={{ color: '#fff', fontWeight: '800' }}>Save</Text>}
              </Ripple>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

function SnapsTab({ posts, setPosts, colors, isDark }: any) {
  const snaps = posts.filter((p: any) => p.type === 'snap')
    .filter((p: any) => p.disabled_for_now !== true && p.disabled !== true);
  const [preview, setPreview] = useState<any>(null);
  const [sortBy, setSortBy] = useState<string>('newest');

  const sortedSnaps = [...snaps].sort((a: any, b: any) => {
    if (sortBy === 'newest') return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    if (sortBy === 'liked') return likeCount(b) - likeCount(a);
    if (sortBy === 'viewed') return (b.views?.length || 0) - (a.views?.length || 0);
    if (sortBy === 'earned') {
      const aEarn = milestoneValue(likeCount(a));
      const bEarn = milestoneValue(likeCount(b));
      return bEarn - aEarn;
    }
    return 0;
  });

  const totalViews = snaps.reduce((acc: number, s: any) => acc + (s.views?.length || 0), 0);
  const totalLikes = snaps.reduce((acc: number, s: any) => acc + (s.likes?.length || 0), 0);
  const totalEarned = snaps.reduce((sum: number, post: any) => sum + milestoneValue(likeCount(post)), 0);

  const deleteSnap = async (snapId: string) => {
    try {
      const res = await apiDelete(`/delete-post?postId=${encodeURIComponent(snapId)}`);
      if (res.ok) {
        setPosts((prev: any[]) => prev.filter((p: any) => p.id !== snapId));
        setPreview(null);
      }
    } catch (e) { /* ignore */ }
  };

  return (
    <ScrollView style={{ padding: 16 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <View>
          <Text style={[styles.subTitle, { color: colors.textPrimary, marginBottom: 0 }]}>Snaps Studio</Text>
          <Text style={{ color: colors.textSecondary, fontSize: 11 }}>{snaps.length} snaps · {totalViews.toLocaleString()} views · +{totalEarned} earned</Text>
        </View>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }} contentContainerStyle={{ gap: 6 }}>
        {[{ k: 'newest', l: 'Newest' }, { k: 'liked', l: 'Most Liked' }, { k: 'viewed', l: 'Most Viewed' }, { k: 'earned', l: 'Top Earned' }].map(s => (
          <Ripple key={s.k} onPress={() => setSortBy(s.k)} style={{ paddingHorizontal: 14, paddingVertical: 7, borderRadius: 10, backgroundColor: sortBy === s.k ? '#2B3EE8' : isDark ? '#374151' : '#e5e7eb' }}>
            <Text style={{ color: sortBy === s.k ? '#fff' : colors.textSecondary, fontSize: 11, fontWeight: '600' }}>{s.l}</Text>
          </Ripple>
        ))}
      </ScrollView>

      {sortedSnaps.length === 0 ? (
        <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border, alignItems: 'center', paddingVertical: 64 }]}>
          <Ionicons name="videocam-outline" size={40} color={colors.textSecondary} />
          <Text style={{ color: colors.textSecondary, fontSize: 13, marginTop: 8 }}>No snaps yet</Text>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2 }}>
          {sortedSnaps.map((snap: any) => {
            const likes = snap.likes?.length || 0;
            const earned = milestoneValue(likes);
            const views = snap.views?.length || 0;
            return (
            <Ripple key={snap.id} onPress={() => setPreview(snap)} style={{ width: '32%', aspectRatio: 9 / 16, backgroundColor: '#111827', borderRadius: 4, overflow: 'hidden' }}>
              {snap.media?.[0] && (
                <Image source={{ uri: snap.media[0] }} style={{ width: '100%', height: '100%', opacity: 0.8 }} />
              )}
              <View style={{ position: 'absolute', bottom: 6, left: 6, right: 6 }}>
                <View style={{ backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3, flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <Ionicons name="heart" size={9} color="#fff" />
                    <Text style={{ color: '#fff', fontSize: 9, fontWeight: '600' }}>{likes}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <Ionicons name="eye" size={9} color="#fff" />
                    <Text style={{ color: '#fff', fontSize: 9, fontWeight: '600' }}>{views}</Text>
                  </View>
                  {earned > 0 && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <Ionicons name="cash" size={9} color="#34d399" />
                    <Text style={{ color: '#34d399', fontSize: 9, fontWeight: '700' }}>+{earned}</Text>
                  </View>}
                </View>
              </View>
            </Ripple>
            );
          })}
        </View>
      )}

      <Modal visible={!!preview} transparent animationType="slide" onRequestClose={() => setPreview(null)}>
        <View style={[styles.modalOverlay, { justifyContent: 'center', padding: 24 }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Snap Preview</Text>
            {preview?.media?.[0] && (
              <Image source={{ uri: preview.media[0] }} style={{ width: '100%', height: 300, borderRadius: 12, marginBottom: 16 }} resizeMode="contain" />
            )}
            <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 20, marginBottom: 16 }}>
              <View style={{ alignItems: 'center' }}>
                <Text style={{ fontSize: 18, fontWeight: '800', color: colors.textPrimary }}>{preview?.likes?.length || 0}</Text>
                <Text style={{ fontSize: 11, color: colors.textSecondary }}>Likes</Text>
              </View>
              <View style={{ alignItems: 'center' }}>
                <Text style={{ fontSize: 18, fontWeight: '800', color: colors.textPrimary }}>{preview?.views?.length || 0}</Text>
                <Text style={{ fontSize: 11, color: colors.textSecondary }}>Views</Text>
              </View>
              <View style={{ alignItems: 'center' }}>
                <Text style={{ fontSize: 18, fontWeight: '800', color: '#059669' }}>+{milestoneValue((preview?.likes?.length || 0))}</Text>
                <Text style={{ fontSize: 11, color: '#059669' }}>Earned</Text>
              </View>
            </View>
            {(preview?.likes?.length || 0) >= 10 && (
              <View style={{ backgroundColor: '#f0fdf4', borderRadius: 10, borderWidth: 1, borderColor: '#bbf7d0', padding: 12, marginBottom: 16 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#047857' }}>Milestone progress</Text>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#047857' }}>{(preview?.likes?.length || 0) % 5}/5</Text>
                </View>
                <View style={{ height: 6, backgroundColor: '#dcfce7', borderRadius: 3, overflow: 'hidden' }}>
                  <View style={{ height: '100%', backgroundColor: '#10b981', width: `${((preview?.likes?.length || 0) % 5) / 5 * 100}%`, borderRadius: 3 }} />
                </View>
                <Text style={{ fontSize: 10, color: '#047857', marginTop: 4 }}>100 Mobcoins every 5 likes</Text>
              </View>
            )}
            <Ripple onPress={() => deleteSnap(preview?.id)} style={{ backgroundColor: '#dc2626', paddingVertical: 14, borderRadius: 12, alignItems: 'center' }}>
              <Text style={{ color: '#fff', fontWeight: '800' }}>Delete snap</Text>
            </Ripple>
            <Ripple style={{ marginTop: 8, paddingVertical: 12, alignItems: 'center' }} onPress={() => setPreview(null)}>
              <Text style={{ color: colors.textSecondary }}>Close</Text>
            </Ripple>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

function GrowTab({ stats, profile, postsCount, username, isOrg, colors, isDark, setActiveSub, accent }: any) {
  const mobcoins = stats?.mobcoins ?? 0;
  const rank = stats?.rank ?? null;
  const streak = stats?.streak ?? 0;
  const followers = (profile?.followers || []).length;

  const milestones = [
    { label: '5 posts', desc: 'Publish 5 posts', done: postsCount >= 5, tab: null },
    { label: '10 followers', desc: 'Reach 10 followers', done: followers >= 10, tab: null },
    { label: '2,000 coins', desc: 'Earn 2,000 coins', done: mobcoins >= 2000, tab: 'monetize' },
    { label: '20 posts', desc: 'Publish 20 posts', done: postsCount >= 20, tab: null },
    { label: '50 followers', desc: 'Reach 50 followers', done: followers >= 50, tab: null },
    { label: '50 posts', desc: 'Reach 50 posts', done: postsCount >= 50, tab: null },
    { label: '5,000 coins', desc: 'Earn 5,000 coins', done: mobcoins >= 5000, tab: 'monetize' },
    { label: '100 followers', desc: 'Reach 100 followers', done: followers >= 100, tab: null },
    { label: '10,000 coins', desc: 'Earn 10,000 coins', done: mobcoins >= 10000, tab: 'monetize' },
    { label: '100 posts', desc: 'Publish 100 posts', done: postsCount >= 100, tab: null },
    { label: '250 followers', desc: 'Reach 250 followers', done: followers >= 250, tab: null },
    { label: '25,000 coins', desc: 'Earn 25,000 coins', done: mobcoins >= 25000, tab: 'monetize' },
    { label: '200 posts', desc: 'Publish 200 posts', done: postsCount >= 200, tab: null },
    { label: '500 followers', desc: 'Reach 500 followers', done: followers >= 500, tab: null },
    { label: '50,000 coins', desc: 'Earn 50,000 coins', done: mobcoins >= 50000, tab: 'monetize' },
    { label: '500 posts', desc: 'Publish 500 posts', done: postsCount >= 500, tab: null },
    { label: '1,000 followers', desc: 'Reach 1,000 followers', done: followers >= 1000, tab: null },
    { label: '100,000 coins', desc: 'Earn 100,000 coins', done: mobcoins >= 100000, tab: 'monetize' },
    { label: '1,000 posts', desc: 'Publish 1,000 posts', done: postsCount >= 1000, tab: null },
    { label: '5,000 followers', desc: 'Reach 5,000 followers', done: followers >= 5000, tab: null },
  ];

  const tips = [
    { icon: 'trending-up-outline', title: 'Post every day', body: 'Accounts that post daily grow 3x faster.' },
    { icon: 'chatbubbles-outline', title: 'Reply to comments', body: "Every reply pushes your post higher in feeds." },
    { icon: 'bar-chart-outline', title: 'Create polls', body: 'Poll posts get 2x more engagement on average.' },
    { icon: 'videocam-outline', title: 'Go live', body: 'Live streams push you to the top of feeds.' },
  ];

  return (
    <ScrollView style={{ padding: 16 }}>
      <Text style={[styles.subTitle, { color: colors.textPrimary }]}>Milestones</Text>
      <View style={{ gap: 8, marginBottom: 16 }}>
        {milestones.map((m, i) => (
          <Ripple key={i} onPress={() => m.done && m.tab ? setActiveSub(m.tab) : null}
            style={[styles.cardBlock, { backgroundColor: m.done ? '#ecfdf5' : colors.card, borderColor: m.done ? '#a7f3d0' : colors.border, opacity: m.done ? 1 : 0.6 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Ionicons name={m.done ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={m.done ? '#10b981' : colors.textSecondary} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', fontSize: 13, color: m.done ? '#065f46' : colors.textPrimary }}>{m.label}</Text>
                <Text style={{ fontSize: 11, color: colors.textSecondary }}>{m.desc}</Text>
              </View>
              {m.done && <Ionicons name="checkmark" size={18} color="#10b981" />}
            </View>
          </Ripple>
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 12, marginBottom: 16 }}>
        <View style={[styles.cardBlock, { flex: 1, backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: '#fff7ed', alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}>
            <Ionicons name="flame" size={16} color="#ea580c" />
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 10 }}>Streak</Text>
          <Text style={{ fontWeight: '800', fontSize: 18, color: colors.textPrimary }}>{streak}d</Text>
        </View>
        <View style={[styles.cardBlock, { flex: 1, backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: '#fefce8', alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}>
            <Ionicons name="trophy" size={16} color="#eab308" />
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 10 }}>Rank</Text>
          <Text style={{ fontWeight: '800', fontSize: 18, color: colors.textPrimary }}>{rank ? `#${rank}` : '-'}</Text>
        </View>
      </View>

      <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textSecondary, marginBottom: 12 }}>TIPS TO GROW FASTER</Text>
      <View style={{ gap: 8, marginBottom: 24 }}>
        {tips.map((tip, idx) => (
          <View key={idx} style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', gap: 12 }]}>
            <View style={{ width: 36, height: 36, borderRadius: 8, backgroundColor: isDark ? '#374151' : '#f3f4f6', alignItems: 'center', justifyContent: 'center', marginTop: 2 }}>
              <Ionicons name={tip.icon as any} size={18} color={colors.textSecondary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '600', color: colors.textPrimary, fontSize: 13 }}>{tip.title}</Text>
              <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 2, lineHeight: 16 }}>{tip.body}</Text>
            </View>
          </View>
        ))}
      </View>

      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Ripple onPress={() => setActiveSub('composer')} style={{ flex: 1, paddingVertical: 14, borderRadius: 12, backgroundColor: accent, alignItems: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>New post</Text>
        </Ripple>
        {LIVE_STREAMING_ENABLED && (
          <Ripple style={{ flex: 1, paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center' }}>
            <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: 13 }}>Go live</Text>
          </Ripple>
        )}
      </View>
    </ScrollView>
  );
}

const profileOptions = [
  ['private_account', 'Private account', 'Only approved connections can see your posts.'],
  ['show_activity_status', 'Activity status', 'Let connections see when you are active.'],
  ['allow_message_requests', 'Message requests', 'Let people you don’t follow request a chat.'],
  ['email_notifications', 'Email notifications', 'Get activity summaries by email.'],
  ['push_notifications', 'Push notifications', 'Get alerts for likes, comments and messages.'],
] as const;
const publicDetails = [
  ['website', 'Website'], ['location', 'Location'], ['contactEmail', 'Public email'],
  ['contactPhone', 'Public phone'], ['orgDescription', 'Organisation description'], ['interests', 'Interests, separated by commas'],
] as const;

function EditProfileTab({ profile, setProfileData, username, isOrg, colors, isDark, accent }: any) {
  const [fields, setFields] = useState({
    fullName: profile?.fullname || '',
    phone: profile?.phone || '',
    email: profile?.email || '',
    biography: profile?.biography || '',
    website: profile?.website || '',
    location: profile?.location || '',
    contactEmail: profile?.contact_email || '',
    contactPhone: profile?.contact_phone || '',
    orgDescription: profile?.org_description || '',
    interests: Array.isArray(profile?.interests) ? profile.interests.join(', ') : profile?.interests || '',
  });
  const [visibility, setVisibility] = useState<Record<string, boolean>>(() => Object.fromEntries(
    profileOptions.map(([key]) => [key, profile[key] === undefined ? key !== 'private_account' : String(profile[key]) === 'true'])
  ));
  const [photoFile, setPhotoFile] = useState<any>(null);
  const [photoPreview, setPhotoPreview] = useState(profile?.profile_pic || DEFAULT_PIC);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [passwordModal, setPasswordModal] = useState(false);
  const [pwFields, setPwFields] = useState({ current: '', newPw: '', confirm: '' });
  const [pwSaving, setPwSaving] = useState(false);
  const [pwStatus, setPwStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [modeModal, setModeModal] = useState(false);
  const [migrationModal, setMigrationModal] = useState(false);
  const [modeSaving, setModeSaving] = useState(false);

  const [coverFile, setCoverFile] = useState<any>(null);
  const [coverPreview, setCoverPreview] = useState(profile?.cover_photo || '');
  const [coverSaving, setCoverSaving] = useState(false);

  const handleCoverPick = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, allowsEditing: false });
    if (!result.canceled && result.assets?.[0]) {
      const asset = result.assets[0];
      setCoverFile(asset);
      setCoverPreview(asset.uri);
      // Upload immediately
      setCoverSaving(true);
      try {
        const formData = new FormData();
        await appendMedia(formData, 'coverPhoto', { uri: asset.uri, type: asset.mimeType || 'image/jpeg', name: withExtension(asset.fileName, asset.mimeType, asset.uri) });
        const res = await apiPost(`/profile/${encodeURIComponent(username || '')}/cover-photo`, formData) as any;
        if (!res.ok || !res.data?.cover_photo) throw Error(res.error || 'Try again.');
        setCoverPreview(res.data.cover_photo);
        setProfileData((prev: any) => ({ ...prev, cover_photo: res.data.cover_photo }));
        clearApiCache();
        invalidateProfileCache(username);
      } catch (e: any) {
        setCoverPreview(profile.cover_photo || '');
        Alert.alert('Couldn’t update cover photo', e.message);
      }
      setCoverSaving(false);
    }
  };

  const handleCoverRemove = async () => {
    try {
      const result = await apiPost(`/profile/${encodeURIComponent(username || '')}/cover-photo/remove`, {});
      if (!result.ok) throw Error(result.error || 'Please try again.');
      setProfileData((prev: any) => ({ ...prev, cover_photo: '' }));
      setCoverPreview('');
      setCoverFile(null);
      clearApiCache();
      invalidateProfileCache(username);
    } catch (e: any) { Alert.alert('Couldn’t remove cover photo', e.message); }
  };

  const handlePhotoPick = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, allowsEditing: true });
    if (!result.canceled && result.assets?.[0]) {
      setPhotoFile(result.assets[0]);
      setPhotoPreview(result.assets[0].uri);
    }
  };

  const handleProfileUpdate = async () => {
    setSaving(true); setStatusMsg(null);
    try {
      const formData = new FormData();
      if (fields.fullName) formData.append('fullName', fields.fullName);
      formData.append('phone', fields.phone || '');
      if (fields.email) formData.append('email', fields.email);
      if (fields.biography !== undefined) formData.append('biography', fields.biography);
      for (const [key] of publicDetails) {
        if (key === 'orgDescription' && !isOrg) continue;
        formData.append(key, key === 'interests'
          ? JSON.stringify(String(fields.interests).split(',').map(i => i.trim()).filter(Boolean).slice(0, 30))
          : fields[key].trim());
      }
      for (const [key] of profileOptions) formData.append(key, String(visibility[key]));
      if (photoFile) {
        await appendMedia(formData, 'profilePicture', {
          uri: photoFile.uri,
          type: photoFile.mimeType || 'image/jpeg',
          name: withExtension(photoFile.fileName, photoFile.mimeType, photoFile.uri),
        });
      }
      const res = await updateProfileAPI(username, formData);
      if (!res.ok) throw new Error(res.error || 'Update failed');
      if ((res.data as any)?.updatedFields) {
        setProfileData((prev: any) => ({ ...prev, ...(res.data as any).updatedFields }));
      } else if (res.data) {
        setProfileData((prev: any) => ({ ...prev, ...res.data }));
      }
      clearApiCache();
      invalidateProfileCache(username);
      setStatusMsg({ text: 'Profile updated!', ok: true });
    } catch (err: any) { setStatusMsg({ text: err.message, ok: false }); }
    finally { setSaving(false); }
  };

  const handlePasswordChange = async () => {
    if (!pwFields.current) return setPwStatus({ text: 'Enter your current password', ok: false });
    if (pwFields.newPw.length < 8) return setPwStatus({ text: 'New password needs at least 8 characters', ok: false });
    if (!/[A-Z]/.test(pwFields.newPw)) return setPwStatus({ text: 'Add at least one uppercase letter', ok: false });
    if (!/\d/.test(pwFields.newPw)) return setPwStatus({ text: 'Add at least one number', ok: false });
    if (pwFields.newPw !== pwFields.confirm) return setPwStatus({ text: "Passwords don't match", ok: false });
    setPwSaving(true); setPwStatus(null);
    try {
      const res = await changePasswordAPI(username, pwFields.current, pwFields.newPw);
      if (!res.ok) throw new Error(res.error || 'Failed to change password');
      setPwStatus({ text: 'Password updated!', ok: true });
      setPwFields({ current: '', newPw: '', confirm: '' });
      setTimeout(() => setPasswordModal(false), 1200);
    } catch (err: any) { setPwStatus({ text: err.message, ok: false }); }
    finally { setPwSaving(false); }
  };

  const handleModeSwitch = async (newType: string, migrate = false) => {
    setModeSaving(true);
    try {
      if (migrate) {
        await apiPost('/api/migrate-friends', { username });
      }
      const res = await updateProfileTypeAPI(username, newType);
      if (!res.ok) throw new Error(res.error || 'Failed to switch mode');
      const updatedType = res.data?.profile_type;
      if (updatedType) setProfileData((prev: any) => ({ ...prev, profile_type: updatedType }));
      clearApiCache();
      invalidateProfileCache(username);
      const uiDisplayText = updatedType === 'Organisation' ? 'Professional' : 'Personal';
      setStatusMsg({ text: `Switched to ${uiDisplayText}!`, ok: true });
    } catch (err: any) { setStatusMsg({ text: err.message, ok: false }); }
    finally { setModeSaving(false); setModeModal(false); }
  };

  return (
    <>
    <ScrollView style={{ padding: 16 }}>
      <Text style={[styles.subTitle, { color: colors.textPrimary }]}>Edit Profile</Text>

      <Ripple onPress={handlePhotoPick} style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 16 }]}>
        <Image source={{ uri: photoPreview }} style={{ width: 60, height: 60, borderRadius: 12 }} />
        <View>
          <Text style={{ fontWeight: '600', color: colors.textPrimary, fontSize: 13 }}>Profile photo</Text>
          <Text style={{ color: accent, fontSize: 12, fontWeight: '600', marginTop: 4 }}>Change photo</Text>
        </View>
      </Ripple>

      <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border, padding: 0, overflow: 'hidden' }]}>
        <View style={{ height: 100, backgroundColor: isDark ? '#303030' : '#f1f5f9' }}>
          {coverPreview ? (
            <Image source={{ uri: coverPreview }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
          ) : (
            <View style={{ width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="image-outline" size={28} color={colors.textSecondary} />
              <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 4 }}>No cover photo</Text>
            </View>
          )}
          {coverSaving && <View style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.3)', alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color="#fff" /></View>}
        </View>
        <View style={{ flexDirection: 'row', padding: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <View>
            <Text style={{ fontWeight: '600', color: colors.textPrimary, fontSize: 13 }}>Cover photo</Text>
            <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>Recommended 1200 x 400px</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Ripple onPress={handleCoverPick} style={{ backgroundColor: accent, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 }}>
              <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>{coverPreview ? 'Change' : 'Add'}</Text>
            </Ripple>
            {coverPreview ? (
              <Ripple onPress={handleCoverRemove} style={{ borderWidth: 1, borderColor: '#ef4444', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 }}>
                <Text style={{ color: '#ef4444', fontSize: 11, fontWeight: '700' }}>Remove</Text>
              </Ripple>
            ) : null}
          </View>
        </View>
      </View>

      <Ripple onPress={() => setModeModal(true)} style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="flash" size={18} color={isOrg ? '#7c3aed' : colors.textSecondary} />
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={{ fontWeight: '600', color: colors.textPrimary, fontSize: 13 }}>Account type</Text>
              {isOrg && <View style={{ backgroundColor: '#7c3aed', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 3 }}><Text style={{ color: '#fff', fontSize: 9, fontWeight: '800' }}>PRO</Text></View>}
            </View>
            <Text style={{ fontSize: 11, color: colors.textSecondary }}>{isOrg ? 'Organisation account' : 'Personal account'}</Text>
          </View>
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
      </Ripple>

      <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textSecondary, marginBottom: 12 }}>PERSONAL DETAILS</Text>
        <TextInput placeholder="Full name" placeholderTextColor={colors.textSecondary} value={fields.fullName} onChangeText={v => setFields(prev => ({ ...prev, fullName: v }))} style={[styles.input, { backgroundColor: isDark ? '#303030' : '#f8fafc', color: colors.textPrimary, borderColor: colors.border }]} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput placeholder="Phone" placeholderTextColor={colors.textSecondary} value={fields.phone} onChangeText={v => setFields(prev => ({ ...prev, phone: v }))} keyboardType="phone-pad" style={[styles.input, { flex: 1, backgroundColor: isDark ? '#303030' : '#f8fafc', color: colors.textPrimary, borderColor: colors.border }]} />
          <TextInput placeholder="Email" placeholderTextColor={colors.textSecondary} value={fields.email} onChangeText={v => setFields(prev => ({ ...prev, email: v }))} keyboardType="email-address" style={[styles.input, { flex: 1, backgroundColor: isDark ? '#303030' : '#f8fafc', color: colors.textPrimary, borderColor: colors.border }]} />
        </View>
        {fields.email.trim().toLowerCase()===(profile?.email||'').trim().toLowerCase()
          ? <VerifyEmail key={profile?.email || username}/> : <Text style={{color:colors.textSecondary}}>Save your email before verifying it.</Text>}
        <TextInput placeholder="Bio" placeholderTextColor={colors.textSecondary} value={fields.biography} onChangeText={v => setFields(prev => ({ ...prev, biography: v }))} multiline numberOfLines={3} style={[styles.input, { backgroundColor: isDark ? '#303030' : '#f8fafc', color: colors.textPrimary, borderColor: colors.border, minHeight: 80, textAlignVertical: 'top', paddingTop: 14 }]} />
        <Text style={[styles.sectionLabel, { color: colors.textSecondary, marginVertical: 12 }]}>PUBLIC DETAILS</Text>
        {publicDetails.map(([key, label]) => (key !== 'orgDescription' || isOrg) && (
          <View key={key}>
            <Text style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 6 }}>{label}</Text>
            <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={colors.textSecondary}
              autoCapitalize="none" value={fields[key]} onChangeText={value => setFields(prev => ({ ...prev, [key]: value }))}
              keyboardType={key === 'website' ? 'url' : key === 'contactEmail' ? 'email-address' : key === 'contactPhone' ? 'phone-pad' : 'default'}
              style={[styles.input, { fontSize: 16, backgroundColor: colors.track, color: colors.textPrimary, borderColor: colors.border }]} />
          </View>
        ))}
        <Text style={[styles.sectionLabel, { color: colors.textSecondary, marginVertical: 12 }]}>PRIVACY &amp; NOTIFICATIONS</Text>
        {profileOptions.map(([key, label, description]) => (
          <View key={key} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 12 }}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>{label}</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{description}</Text>
            </View>
            <Switch accessibilityLabel={label} value={visibility[key]} trackColor={{ true: colors.primary }}
              onValueChange={value => setVisibility(prev => ({ ...prev, [key]: value }))} />
          </View>
        ))}
        {statusMsg && (
          <View style={{ backgroundColor: statusMsg.ok ? '#d1fae5' : '#fee2e2', padding: 10, borderRadius: 8, marginBottom: 12 }}>
            <Text style={{ color: statusMsg.ok ? '#065f46' : '#991b1b', fontSize: 12, fontWeight: '600' }}>{statusMsg.text}</Text>
          </View>
        )}
          <Ripple onPress={handleProfileUpdate} disabled={saving} style={{ backgroundColor: accent, paddingVertical: 14, borderRadius: 12, alignItems: 'center', opacity: saving ? 0.5 : 1 }}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={{ color: '#fff', fontWeight: '800', fontSize: 15 }}>Save changes</Text>}
        </Ripple>
      </View>

      <Ripple onPress={() => { setPasswordModal(true); setPwStatus(null); setPwFields({ current: '', newPw: '', confirm: '' }); }} style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Ionicons name="lock-closed-outline" size={18} color={colors.textSecondary} />
          <View>
            <Text style={{ fontWeight: '600', color: colors.textPrimary, fontSize: 13 }}>Password</Text>
            <Text style={{ fontSize: 11, color: colors.textSecondary }}>Change your login password</Text>
          </View>
        </View>
        <Text style={{ color: accent, fontSize: 12, fontWeight: '600' }}>Change</Text>
      </Ripple>

      <Modal visible={passwordModal} transparent animationType="slide" onRequestClose={() => setPasswordModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Change password</Text>
            <TextInput placeholder="Current password" placeholderTextColor={colors.textSecondary} value={pwFields.current} onChangeText={v => setPwFields(prev => ({ ...prev, current: v }))} secureTextEntry style={[styles.input, { backgroundColor: isDark ? '#303030' : '#f8fafc', color: colors.textPrimary, borderColor: colors.border }]} />
            <TextInput placeholder="New password (8+ chars)" placeholderTextColor={colors.textSecondary} value={pwFields.newPw} onChangeText={v => setPwFields(prev => ({ ...prev, newPw: v }))} secureTextEntry style={[styles.input, { backgroundColor: isDark ? '#303030' : '#f8fafc', color: colors.textPrimary, borderColor: colors.border }]} />
            <TextInput placeholder="Confirm new password" placeholderTextColor={colors.textSecondary} value={pwFields.confirm} onChangeText={v => setPwFields(prev => ({ ...prev, confirm: v }))} secureTextEntry style={[styles.input, { backgroundColor: isDark ? '#303030' : '#f8fafc', color: colors.textPrimary, borderColor: colors.border }]} />
            {pwStatus && (
              <View style={{ backgroundColor: pwStatus.ok ? '#d1fae5' : '#fee2e2', padding: 10, borderRadius: 8, marginBottom: 12 }}>
                <Text style={{ color: pwStatus.ok ? '#065f46' : '#991b1b', fontSize: 12, fontWeight: '600' }}>{pwStatus.text}</Text>
              </View>
            )}
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Ripple onPress={() => setPasswordModal(false)} style={{ flex: 1, paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center' }}>
                <Text style={{ color: colors.textSecondary, fontWeight: '600' }}>Cancel</Text>
              </Ripple>
              <Ripple onPress={handlePasswordChange} disabled={pwSaving} style={{ flex: 1, paddingVertical: 14, borderRadius: 12, backgroundColor: accent, alignItems: 'center', opacity: pwSaving ? 0.5 : 1 }}>
                {pwSaving ? <ActivityIndicator color="#fff" /> : <Text style={{ color: '#fff', fontWeight: '800' }}>Update</Text>}
              </Ripple>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={modeModal} transparent animationType="slide" onRequestClose={() => setModeModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Switch account type</Text>

            <View style={[styles.cardBlock, { borderColor: !isOrg ? '#C1CBFD' : colors.border, borderWidth: 2, backgroundColor: !isOrg ? '#EEF1FE' : colors.card }]}>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ width: 36, height: 36, borderRadius: 8, backgroundColor: '#DDE4FE', alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="person" size={18} color="#2B3EE8" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: colors.textPrimary, fontSize: 13 }}>Personal</Text>
                  <Text style={{ fontSize: 11, color: colors.textSecondary }}>Standard access for social discovery</Text>
                </View>
                {!isOrg && <Ionicons name="checkmark-circle" size={20} color="#2B3EE8" />}
              </View>
              {isOrg && (
                <Ripple onPress={() => handleModeSwitch('Individual')} disabled={modeSaving} style={{ marginTop: 12, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border, alignItems: 'center' }}>
                  <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: 12 }}>{modeSaving ? 'Switching...' : 'Switch to Personal'}</Text>
                </Ripple>
              )}
            </View>

            <View style={[styles.cardBlock, { borderColor: isOrg ? '#d8b4fe' : colors.border, borderWidth: 2, backgroundColor: isOrg ? '#faf5ff' : colors.card }]}>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ width: 36, height: 36, borderRadius: 8, backgroundColor: '#ede9fe', alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="flash" size={18} color="#7c3aed" />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Text style={{ fontWeight: '700', color: colors.textPrimary, fontSize: 13 }}>Professional</Text>
                    <View style={{ backgroundColor: '#7c3aed', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 3 }}><Text style={{ color: '#fff', fontSize: 9, fontWeight: '800' }}>PRO</Text></View>
                  </View>
                  <Text style={{ fontSize: 11, color: colors.textSecondary }}>Unlocks earnings, analytics, and Pro badge</Text>
                </View>
                {isOrg && <Ionicons name="checkmark-circle" size={20} color="#7c3aed" />}
              </View>
              {!isOrg && (
                <Ripple onPress={() => setMigrationModal(true)} style={{ marginTop: 12, paddingVertical: 10, borderRadius: 8, backgroundColor: '#7c3aed', alignItems: 'center' }}>
                  <Text style={{ color: '#fff', fontWeight: '600', fontSize: 12 }}>{modeSaving ? 'Switching...' : 'Switch to Organisation'}</Text>
                </Ripple>
              )}
            </View>

            <Text style={{ color: colors.textSecondary, fontSize: 11, textAlign: 'center' }}>You can switch back at any time.</Text>
          </View>
        </View>
      </Modal>

      <Modal visible={migrationModal} transparent animationType="fade" onRequestClose={() => setMigrationModal(false)}>
        <View style={[styles.modalOverlay, { justifyContent: 'center', padding: 24 }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Migrate Friends?</Text>
            <Text style={{ color: colors.textSecondary, fontSize: 13, marginBottom: 20 }}>Do you want to migrate your friends to followers for your new Organisation account?</Text>
            <Ripple onPress={() => { setMigrationModal(false); handleModeSwitch('Organisation', true); }} style={{ backgroundColor: '#7c3aed', paddingVertical: 14, borderRadius: 12, alignItems: 'center', marginBottom: 8 }}>
              <Text style={{ color: '#fff', fontWeight: '800' }}>Yes, migrate</Text>
            </Ripple>
            <Ripple onPress={() => { setMigrationModal(false); handleModeSwitch('Organisation', false); }} style={{ paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center' }}>
              <Text style={{ color: colors.textSecondary, fontWeight: '600' }}>No, skip</Text>
            </Ripple>
          </View>
        </View>
      </Modal>
    </ScrollView>
    </>
  );
}

function PushNotificationsTab({ colors, isDark, accent }: any) {
  return (
    <ScrollView style={{ padding: 16 }}>
      <Text style={[styles.subTitle, { color: colors.textPrimary }]}>Push Notifications</Text>
      <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 4, lineHeight: 18 }}>
        One switch controls every push on this device: Textmob activity, comments,
        and Louda chat messages. They share the same device token, so you only
        need to allow it once.
      </Text>
      <PushNotificationsSection
        colors={colors}
        isDark={isDark}
        accent={accent}
        showLabel={false}
        style={{ marginTop: 16 }}
      />
      <Text style={{ color: colors.textSecondary, fontSize: 11, marginTop: 12, lineHeight: 17 }}>
        Disabling removes this device from the push list. Enabling shows the
        system permission prompt if it has not been allowed yet.
      </Text>
    </ScrollView>
  );
}

function PrefsTab({ user, setProfileData, username, colors, isDark, accent }: any) {
  const { themeMode, setThemeMode } = useTheme();
  const [offlineMode, setOfflineMode] = useState(false);
  const [dataSaver, setDataSaver] = useState(false);
  useEffect(() => {
    let mounted = true;
    AsyncStorage.multiGet(['tmob_offline_mode', 'tmob_data_saver']).then(([offline, saver]) => {
      if (mounted) {
        setOfflineMode(offline[1] === 'true');
        setDataSaver(saver[1] === 'true');
      }
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);
  const [notifs, setNotifs] = useState(user?.notification_prefs || {
    likes: { inApp: true, email: true },
    comments: { inApp: true, email: true },
    mentions: { inApp: true, email: true },
    followers: { inApp: true, email: true },
    newPost: { inApp: true, email: false },
    messages: { inApp: true, email: true },
    discussions: { inApp: true, email: false },
    mobcoins: { inApp: true, email: true },
    events: { inApp: true, email: true },
  });
  const [autoSaving, setAutoSaving] = useState(false);

  const updateNotifPref = async (key: string, channel: string) => {
    if (!user) return;
    const prefVal = notifs[key] || { inApp: true, email: true };
    const updated = { ...notifs, [key]: { ...prefVal, [channel]: !prefVal[channel] } };
    setNotifs(updated);
    setAutoSaving(true);
    try {
      const res = await updateNotificationPrefsAPI(username, updated);
      if (!res.ok) throw Error(res.error || 'Please try again.');
      clearApiCache();
      setProfileData((prev: any) => ({ ...prev, notification_prefs: updated }));
    } catch (e: any) {
      setNotifs(notifs);
      Alert.alert('Couldn’t save preferences', e.message);
    }
    setTimeout(() => setAutoSaving(false), 600);
  };

  const notifSections = [
    {
      title: 'Activity',
      items: [
        { id: 'likes', label: 'Likes', sub: 'When someone likes your post' },
        { id: 'comments', label: 'Comments', sub: 'When someone comments on your post' },
        { id: 'mentions', label: 'Mentions', sub: `When someone tags @${username}` },
      ],
    },
    {
      title: 'Network',
      items: [
        { id: 'followers', label: 'New followers', sub: 'When someone follows you' },
        { id: 'newPost', label: 'New posts', sub: 'Updates from people you follow' },
        { id: 'messages', label: 'Messages', sub: 'Direct messages' },
        { id: 'discussions', label: 'Discussions', sub: 'New rooms and discussion messages' },
      ],
    },
    {
      title: 'Finance',
      items: [
        { id: 'mobcoins', label: 'Mobcoins', sub: 'When your coin balance changes' },
        { id: 'events', label: 'Events', sub: 'Event invitations and updates' },
      ],
    },
  ];

  return (
    <ScrollView style={{ padding: 16 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <Text style={[styles.subTitle, { color: colors.textPrimary, marginBottom: 0 }]}>Preferences</Text>
        {autoSaving && <Text style={{ color: '#2B3EE8', fontSize: 11 }}>Saving...</Text>}
      </View>

      <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.cardHeader, { color: colors.textPrimary }]}>Theme</Text>
        {[
          { value: 'system', label: 'Follow system' },
          { value: 'light', label: 'Light mode' },
          { value: 'dark', label: 'Dark mode' },
        ].map(t => (
          <Ripple key={t.value} onPress={() => setThemeMode(t.value as any)} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <Text style={{ color: colors.textPrimary, fontSize: 13 }}>{t.label}</Text>
            {themeMode === t.value && <Ionicons name="checkmark-circle" size={18} color={accent} />}
          </Ripple>
        ))}
      </View>

      {/* Offline Mode */}
      <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textSecondary, marginBottom: 8, marginTop: 16 }}>DATA & OFFLINE</Text>
      <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '600', color: colors.textPrimary, fontSize: 13 }}>Offline Mode</Text>
            <Text style={{ fontSize: 11, color: colors.textSecondary }}>Browse cached content when offline</Text>
          </View>
          <Ripple
            accessibilityRole="switch"
            accessibilityLabel="Offline Mode"
            accessibilityState={{ checked: offlineMode }}
            onPress={() => {
              const next = !offlineMode;
              setOfflineMode(next);
              AsyncStorage.setItem('tmob_offline_mode', next ? 'true' : 'false').then(() => {
                if (!next) return AsyncStorage.multiRemove(['foryou', 'following', 'trending'].map(tab =>
                  'offline_' + KEYS.FEED_STATE + '_' + username + '_' + tab));
              }).catch(async () => {
                const saved = await AsyncStorage.getItem('tmob_offline_mode').catch(() => null);
                setOfflineMode(saved === 'true');
                Alert.alert('Couldn’t update offline storage', 'Please try again.');
              });
            }}
            style={{ width: 44, height: 24, borderRadius: 12, backgroundColor: offlineMode ? '#2B3EE8' : '#d1d5db', padding: 2, justifyContent: 'center' }}
          >
            <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff', alignSelf: offlineMode ? 'flex-end' : 'flex-start' }} />
          </Ripple>
        </View>
        <Text style={{ fontSize: 10, color: colors.textSecondary, marginTop: 8, lineHeight: 16 }}>
          {offlineMode ? 'Recent feed posts are available offline.' : 'Keep recent feed posts on your device.'}
        </Text>
      </View>

      <View style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '600', color: colors.textPrimary, fontSize: 13 }}>Data Saver</Text>
            <Text style={{ fontSize: 11, color: colors.textSecondary }}>Lower quality images to save data</Text>
          </View>
          <Ripple
            accessibilityRole="switch"
            accessibilityLabel="Data Saver"
            accessibilityState={{ checked: dataSaver }}
            onPress={() => {
              const next = !dataSaver;
              setDataSaver(next);
              AsyncStorage.setItem('tmob_data_saver', next ? 'true' : 'false').catch(() => {
                setDataSaver(!next);
                Alert.alert('Couldn’t save Data Saver settings', 'Please try again.');
              });
            }}
            style={{ width: 44, height: 24, borderRadius: 12, backgroundColor: dataSaver ? '#2B3EE8' : '#d1d5db', padding: 2, justifyContent: 'center' }}
          >
            <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff', alignSelf: dataSaver ? 'flex-end' : 'flex-start' }} />
          </Ripple>
        </View>
        <Text style={{ fontSize: 10, color: colors.textSecondary, marginTop: 8, lineHeight: 16 }}>
          {dataSaver ? 'The feed uses smaller images when available. Snap previews won’t autoplay.' : 'The feed uses standard image quality.'}
        </Text>
      </View>

      <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textSecondary, marginBottom: 8, marginTop: 8 }}>NOTIFICATIONS</Text>
      {notifSections.map((section, sIdx) => (
        <View key={sIdx} style={[styles.cardBlock, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textSecondary, marginBottom: 8, textTransform: 'uppercase' }}>{section.title}</Text>
          {section.items.map(item => {
            const prefVal = notifs[item.id] || { inApp: true, email: true };
            return (
              <View key={item.id} style={{ marginBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 12 }}>
                <Text style={{ fontWeight: '600', color: colors.textPrimary, fontSize: 13 }}>{item.label}</Text>
                <Text style={{ color: colors.textSecondary, fontSize: 11, marginBottom: 8 }}>{item.sub}</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {['inApp', 'email'].map(channel => (
                    <Ripple key={channel} onPress={() => updateNotifPref(item.id, channel)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6, backgroundColor: prefVal[channel] ? '#EEF1FE' : isDark ? '#303030' : '#f3f4f6', borderWidth: 1, borderColor: prefVal[channel] ? '#C1CBFD' : colors.border }}>
                      <View style={{ width: 28, height: 16, borderRadius: 8, backgroundColor: prefVal[channel] ? '#2B3EE8' : '#d1d5db', padding: 2 }}>
                        <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: '#fff', transform: [{ translateX: prefVal[channel] ? 12 : 0 }] }} />
                      </View>
                      <Text style={{ fontSize: 11, fontWeight: '600', color: prefVal[channel] ? '#2B3EE8' : colors.textSecondary }}>{channel === 'inApp' ? 'In-app' : 'Email'}</Text>
                    </Ripple>
                  ))}
                </View>
              </View>
            );
          })}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 56, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  headerTitle: { fontSize: 18, fontWeight: '800' },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  profileAvatar: { width: 48, height: 48, borderRadius: 24 },
  profileName: { fontSize: 16, fontWeight: '700' },
  profileStat: { fontSize: 11, color: '#6b7280' },
  sectionLabel: { fontSize: 10, fontWeight: '800', textTransform: 'uppercase', paddingHorizontal: 4, marginBottom: 6, letterSpacing: 0.5 },
  sectionCard: { borderRadius: 16, borderWidth: 1, overflow: 'hidden' },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  menuIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  menuText: { fontSize: 14, fontWeight: '600', flex: 1 },
  subTitle: { fontSize: 20, fontWeight: '800', marginBottom: 16 },
  cardBlock: { borderWidth: 1, borderRadius: 16, padding: 16, marginBottom: 16 },
  cardHeader: { fontSize: 15, fontWeight: '700', marginBottom: 8 },
  metricRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 },
  metricItem: { alignItems: 'center', flex: 1 },
  metricVal: { fontSize: 20, fontWeight: '800', color: '#2B3EE8' },
  statusBanner: { padding: 24, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  bannerText: { color: '#fff', fontSize: 18, fontWeight: '800', marginTop: 8 },
  bannerSub: { color: 'rgba(255,255,255,0.85)', fontSize: 13, marginTop: 4, textAlign: 'center' },
  payBtn: { marginTop: 16, backgroundColor: '#fff', paddingVertical: 10, paddingHorizontal: 20, borderRadius: 12 },
  reqRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalContent: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingBottom: 40 },
  modalTitle: { fontSize: 18, fontWeight: '800', marginBottom: 8 },
  payDetails: { padding: 16, borderRadius: 12, marginBottom: 20 },
  payLabel: { fontSize: 10, fontWeight: '700', color: '#64748b', textTransform: 'uppercase', marginBottom: 2 },
  payValue: { fontSize: 14, fontWeight: '700', marginBottom: 12 },
  payValueBig: { fontSize: 22, fontWeight: '900', letterSpacing: 1 },
  confirmBtn: { backgroundColor: '#10b981', paddingVertical: 14, borderRadius: 12, alignItems: 'center' },
  confirmText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  closeBtn: { marginTop: 12, paddingVertical: 12, alignItems: 'center' },
  input: { width: '100%', height: 48, borderRadius: 12, paddingHorizontal: 14, fontSize: 14, borderWidth: 1, marginBottom: 12 },
});
