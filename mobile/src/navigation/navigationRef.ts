import { createNavigationContainerRef } from '@react-navigation/native';

export const navigationRef = createNavigationContainerRef<any>();

export const deepLinkPrefixes = ['textmob://', 'https://textmob.web.app', 'https://louda.web.app'];

export const linking = {
  prefixes: deepLinkPrefixes,
  config: {
    initialRouteName: 'MainTabs' as const,
    screens: {
      MainTabs: {
        screens: {
          Home: { path: '', alias: ['feed'] },
          Menu: 'menu',
          Snaps: { path: 'snaps/:startSnapId?', alias: ['snap/:startSnapId'] },
        },
      },
      HallOfFame: 'halloffame',
      SavedPosts: 'saved',
      Discussions: 'discussions/:roomId?',
      PostDetail: { path: 'post/:postId', alias: ['view'] },
      Profile: {
        path: ':username',
        parse: { username: (v: string) => v.replace(/^@/, '') },
        stringify: { username: (v: string) => '@' + v.replace(/^@/, '') },
      },
      Hashtag: 'tag/:tag',
      LiveView: 'live/:postId',
      Events: 'events',
      CreateEvent: 'create-event',
      Wallet: 'wallet',
      Activity: 'activity',
      Connections: 'connections',
      Chats: 'chats',
      Search: 'topsearch',
      About: 'about',
      Install: 'install',
      Logout: 'logout',
      AccountsCenter: 'accountscenter',
      PostUpdate: 'post-update',
      CreateLive: 'create-live',
      CreatePost: {
        path: 'make-post/:quoteId?',
        parse: {
          quoteId: (v: string) => decodeURIComponent(v || ''),
        },
      },
      Login: 'auth',
      Signup: 'auth/signup',
      ForgotPassword: 'auth/forgot-password',
      Onboarding: 'onboarding',
    },
  },
};