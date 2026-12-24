import React, { Suspense } from 'react';
import { lazyScreen as lazy } from './lazyScreen';
import { ActivityIndicator, View } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTheme } from '../context/ThemeContext';
import { LIVE_STREAMING_ENABLED } from '../config/live';
import LiveComingSoon from '../screens/live/LiveComingSoon';

import { useAuth } from '../context/AuthContext';
import { Text } from '../components/Text';
import { Ripple } from '../components/Ripple';
import MainTabs, { NavigationProvider, Dock } from './MainTabs';
const HomeLauncherScreen = lazy(() => import('../screens/home/HomeLauncherScreen'));

const PostDetailScreen = lazy(() => import('../screens/post/PostDetailScreen'));
const CreatePostScreen = lazy(() => import('../screens/post/CreatePostScreen'));
const SnapsScreen = lazy(() => import('../screens/snaps/SnapsScreen'));
const StoriesScreen = lazy(() => import('../screens/stories/StoriesScreen'));
const LiveViewScreen = lazy(() => import('../screens/live/LiveViewScreen'));
const CreateLiveScreen = lazy(() => import('../screens/live/CreateLiveScreen'));
const WalletScreen = lazy(() => import('../screens/wallet/WalletScreen'));
const ConnectionsScreen = lazy(() => import('../screens/connections/ConnectionsScreen'));
const HallOfFameScreen = lazy(() => import('../screens/halloffame/HallOfFameScreen'));
const EventsScreen = lazy(() => import('../screens/events/EventsScreen'));
const AboutScreen = lazy(() => import('../screens/about/AboutScreen'));
const AccountsCenterScreen = lazy(() => import('../screens/account/AccountsCenterScreen'));
const ProfileScreen = lazy(() => import('../screens/profile/ProfileScreen'));
const ChatsScreen = lazy(() => import('../screens/chats/ChatsScreen'));
const SearchScreen = lazy(() => import('../screens/search/SearchScreen'));
const ActivityScreen = lazy(() => import('../screens/activity/ActivityScreen'));
const HashtagScreen = lazy(() => import('../screens/hashtag/HashtagScreen'));
const PostUpdateScreen = lazy(() => import('../screens/postupdate/PostUpdateScreen'));
const CreateEventScreen = lazy(() => import('../screens/events/CreateEventScreen'));
const SavedPostsScreen = lazy(() => import('../screens/saved/SavedPostsScreen'));
const DiscussionsScreen = lazy(() => import('../screens/discussions/DiscussionsScreen'));

const Stack = createNativeStackNavigator();

function ScreenFallback() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator size="large" color="#2B3EE8" />
    </View>
  );
}

function LazyScreen({ Component, ...rest }: { Component: React.LazyExoticComponent<any>; [key: string]: any }) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Component {...rest} />
    </Suspense>
  );
}

const LazyPostDetail = (props: any) => <LazyScreen Component={PostDetailScreen} {...props} />;
const LazyCreatePost = (props: any) => <LazyScreen Component={CreatePostScreen} {...props} />;
const LazySnaps = (props: any) => <LazyScreen Component={SnapsScreen} {...props} />;
const LazyStories = (props: any) => <LazyScreen Component={StoriesScreen} {...props} />;
const LazyLiveView = (props: any) =>
  LIVE_STREAMING_ENABLED ? <LazyScreen Component={LiveViewScreen} {...props} /> : <LiveComingSoon />;
const LazyCreateLive = (props: any) =>
  LIVE_STREAMING_ENABLED ? <LazyScreen Component={CreateLiveScreen} {...props} /> : <LiveComingSoon />;
const LazyWallet = (props: any) => <LazyScreen Component={WalletScreen} {...props} />;
const LazyConnections = (props: any) => <LazyScreen Component={ConnectionsScreen} {...props} />;
const LazyHallOfFame = (props: any) => <LazyScreen Component={HallOfFameScreen} {...props} />;
const LazyEvents = (props: any) => <LazyScreen Component={EventsScreen} {...props} />;
const LazyAbout = (props: any) => <LazyScreen Component={AboutScreen} {...props} />;
const LazyAccountsCenter = (props: any) => <LazyScreen Component={AccountsCenterScreen} {...props} />;
const LazyProfile = (props: any) => <LazyScreen Component={ProfileScreen} {...props} />;
const LazyChats = (props: any) => <LazyScreen Component={ChatsScreen} {...props} />;
const LazySearch = (props: any) => <LazyScreen Component={SearchScreen} {...props} />;
const LazyActivity = (props: any) => <LazyScreen Component={ActivityScreen} {...props} />;
const LazyHashtag = (props: any) => <LazyScreen Component={HashtagScreen} {...props} />;
const LazyPostUpdate = (props: any) => <LazyScreen Component={PostUpdateScreen} {...props} />;
const LazyCreateEvent = (props: any) => <LazyScreen Component={CreateEventScreen} {...props} />;
const LazySavedPosts = (props: any) => <LazyScreen Component={SavedPostsScreen} {...props} />;
const LazyDiscussions = (props: any) => {
  const { route, navigation } = props;
  const roomId = route?.params?.roomId;
  const onBack = () => navigation.goBack();
  const onProfile = (id: string) => navigation.push('Discussions', { roomId: id });
  const onUser = (u: string) => navigation.navigate('Profile', { username: u });
  return <LazyScreen Component={DiscussionsScreen} roomId={roomId} onBack={onBack} onProfile={roomId ? onUser : onProfile} />;
};
const LazyHomeLauncher = (props: any) => <LazyScreen Component={HomeLauncherScreen} {...props} />;

function Logout({ navigation }: any) {
  const { colors } = useTheme();
  const { username, logout } = useAuth();
  return <View style={{ flex: 1, justifyContent: 'center', padding: 28, gap: 18 }}>
    <Text style={{ color: colors.textPrimary, fontSize: 24, fontWeight: '800' }}>Log out of @{username}?</Text>
    <Ripple style={{ backgroundColor: colors.primary, borderRadius: 24, padding: 16 }} onPress={logout}>
      <Text style={{ color: 'white', textAlign: 'center', fontWeight: '700' }}>Log Out</Text>
    </Ripple>
    <Ripple style={{ padding: 14 }} onPress={() => navigation.goBack()}>
      <Text style={{ color: colors.textSecondary, textAlign: 'center' }}>Cancel</Text>
    </Ripple>
  </View>;
}

const withDock = new Set(['Profile', 'Activity', 'SavedPosts', 'Search', 'Connections', 'HallOfFame', 'Hashtag']);

export default function RootNavigator() {
  const { colors, isDark } = useTheme();

  return (
    <NavigationProvider>
    <Stack.Navigator
      screenLayout={({ children, navigation, route }) => withDock.has(route.name)
        ? <View style={{ flex: 1, paddingBottom: 84 }}>{children}<Dock stacked navigation={navigation} route={route.name} /></View>
        : <>{children}</>}
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: 'slide_from_right',
      }}
    >
      <Stack.Screen name="MainTabs" component={MainTabs} />
      <Stack.Screen name="HomeLauncher" component={LazyHomeLauncher} />
      <Stack.Screen name="PostDetail" component={LazyPostDetail} />
      <Stack.Screen name="CreatePost" component={LazyCreatePost} />
      <Stack.Screen name="Snaps" component={LazySnaps} />
      <Stack.Screen name="Stories" component={LazyStories} />
      <Stack.Screen name="LiveView" component={LazyLiveView} />
      <Stack.Screen name="CreateLive" component={LazyCreateLive} />
      <Stack.Screen name="Wallet" component={LazyWallet} />
      <Stack.Screen name="Connections" component={LazyConnections} />
      <Stack.Screen name="HallOfFame" component={LazyHallOfFame} />
      <Stack.Screen name="Events" component={LazyEvents} />
      <Stack.Screen name="Logout" component={Logout} />
      <Stack.Screen name="Install" component={LazyAbout} />
      <Stack.Screen name="About" component={LazyAbout} />
      <Stack.Screen name="AccountsCenter" component={LazyAccountsCenter} />
      <Stack.Screen name="Profile" component={LazyProfile} />
      <Stack.Screen name="Chats" component={LazyChats} />
      <Stack.Screen name="Search" component={LazySearch} />
      <Stack.Screen name="Activity" component={LazyActivity} />
      <Stack.Screen name="Hashtag" component={LazyHashtag} />
      <Stack.Screen name="PostUpdate" component={LazyPostUpdate} />
      <Stack.Screen name="CreateEvent" component={LazyCreateEvent} />
      <Stack.Screen name="SavedPosts" component={LazySavedPosts} />
      <Stack.Screen name="Discussions" component={LazyDiscussions} initialParams={{}} />
    </Stack.Navigator>
    </NavigationProvider>
  );
}
