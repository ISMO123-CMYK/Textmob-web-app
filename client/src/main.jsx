import React from 'react';
import './index.css';
import Lexum from './router/LexumRouter';
import AppWrapper from './components/layout/AppWrapper';

// Core eager routes (fast boot on feed & post viewer)
import HomeMobile from './pages/home/HomeMobile';
import HomeDesktop from './pages/home/HomeDesktop';
import AuthPage from './pages/auth/AuthPage';
import PostMobile from './pages/posts/PostMobile';
import PostDesktop from './pages/posts/PostDesktop';

// Code-split secondary routes for snappy bundle performance
const SavedPostsMobile = React.lazy(() => import('./pages/home/SavedPostsMobile'));
const SavedPostsDesktop = React.lazy(() => import('./pages/home/SavedPostsDesktop'));
const Discussions = React.lazy(() => import('./pages/discussions/Discussions'));
const LoudaChatMobile = React.lazy(() => import('./pages/chats/LoudaChatMobile'));
const LoudaChatDesktop = React.lazy(() => import('./pages/chats/LoudaChatDesktop'));
const ActivityMobile = React.lazy(() => import('./pages/activity/ActivityMobile'));
const ActivityDesktop = React.lazy(() => import('./pages/activity/ActivityDesktop'));
const ConnectionsMobile = React.lazy(() => import('./pages/connections/ConnectionsMobile'));
const ConnectionsDesktop = React.lazy(() => import('./pages/connections/ConnectionsDesktop'));
const ViewPage = React.lazy(() => import('./pages/posts/ViewPage'));
const MenuDesktop = React.lazy(() => import('./pages/menu/MenuDesktop'));
const MenuMobile = React.lazy(() => import('./pages/menu/MenuMobile'));
const LogoutPage = React.lazy(() => import('./pages/LogoutPage'));
const PostUpdateMobile = React.lazy(() => import('./pages/posts/PostUpdateMobile'));
const PostUpdateDesktop = React.lazy(() => import('./pages/posts/PostUpdateDesktop'));
const ProfileMobile = React.lazy(() => import('./pages/profile/ProfileMobile'));
const ProfileDesktop = React.lazy(() => import('./pages/profile/ProfileDesktop'));
const WalletMobile = React.lazy(() => import('./pages/wallet/WalletMobile'));
const WalletDesktop = React.lazy(() => import('./pages/wallet/WalletDesktop'));
const SnapsMobile = React.lazy(() => import('./pages/snaps/SnapsMobile'));
const SnapsDesktop = React.lazy(() => import('./pages/snaps/SnapsDesktop'));
const SnapSingleMobile = React.lazy(() => import('./pages/snaps/SnapSingleMobile'));
const SnapSingleDesktop = React.lazy(() => import('./pages/snaps/SnapSingleDesktop'));
import TopSearchMobile from './pages/search/TopSearchMobile';
import TopSearchDesktop from './pages/search/TopSearchDesktop';
const HallOfFameMobile = React.lazy(() => import('./pages/halloffame/HallOfFameMobile'));
const HallOfFameDesktop = React.lazy(() => import('./pages/halloffame/HallOfFameDesktop'));
const HashtagMobile = React.lazy(() => import('./pages/hashtag/HashtagMobile'));
const HashtagDesktop = React.lazy(() => import('./pages/hashtag/HashtagDesktop'));
const LiveViewMobile = React.lazy(() => import('./pages/live/LiveViewMobile'));
const LiveViewDesktop = React.lazy(() => import('./pages/live/LiveViewDesktop'));
const MakePostMobile = React.lazy(() => import('./pages/posts/MakePostMobile'));
const MakePostDesktop = React.lazy(() => import('./pages/posts/MakePostDesktop'));
const CreateLiveMobile = React.lazy(() => import('./pages/live/CreateLiveMobile'));
const CreateLiveDesktop = React.lazy(() => import('./pages/live/CreateLiveDesktop'));
const AccountsCenter = React.lazy(() => import('./pages/AccountsCenter'));
const AboutPage = React.lazy(() => import('./pages/about/AboutPage'));
const InstallPage = React.lazy(() => import('./pages/InstallPage'));

// Initialize feed state
window.__feedState = window.__feedState || {
  activeTab: 'foryou',
  foryou: { posts: [], page: 1, hasMore: true, scrollY: 0 },
  following: { posts: [], page: 1, hasMore: true, scrollY: 0 }
};

import { restoreAtStartup, signOut } from './config/api';
import { initTracking } from './utils/tatu';
window.signOutTextmob = signOut;
restoreAtStartup().then(() => {
if (window.textmobUser && location.pathname === '/auth') {
  let destination = '/';
  try {
    const pending = localStorage.getItem('pendingRedirect');
    if (pending && pending.startsWith('/') && new URL(pending,location.href).origin === location.origin && !pending.startsWith('/auth')) destination = pending;
    localStorage.removeItem('pendingRedirect');
  } catch {}
  history.replaceState({},'',destination);
}
initTracking();
// Initialize the router
Lexum.init({
  root: 'app',
  mode: 'history',
  routes: [
    { path: '/', responsive: { mobile: HomeMobile, desktop: HomeDesktop } },
    { path: '/feed', responsive: { mobile: HomeMobile, desktop: HomeDesktop } },
    { path: '/auth', component: AuthPage },
    { path: '/chats', responsive: { mobile: LoudaChatMobile, desktop: LoudaChatDesktop } },
    { path: '/activity', responsive: { mobile: ActivityMobile, desktop: ActivityDesktop } },
    { path: '/connections', responsive: { mobile: ConnectionsMobile, desktop: ConnectionsDesktop } },
    { path: '/view', responsive: { mobile: ViewPage, desktop: ViewPage } },
    { path: '/post/:id', responsive: { mobile: PostMobile, desktop: PostDesktop } },
    { path: '/menu', responsive: { desktop: MenuDesktop, mobile: MenuMobile } },
    { path: '/logout', component: LogoutPage },
    { path: '/post-update', responsive: { mobile: PostUpdateMobile, desktop: PostUpdateDesktop } },
    { path: '/@(:username)', responsive: { mobile: ProfileMobile, desktop: ProfileDesktop } },
    { path: '/wallet', responsive: { mobile: WalletMobile, desktop: WalletDesktop } },
    { path: '/snaps', responsive: { mobile: SnapsMobile, desktop: SnapsDesktop } },
    { path: '/snaps/:id', responsive: { mobile: SnapsMobile, desktop: SnapsDesktop } },
    { path: '/snap/:id', responsive: { mobile: SnapSingleMobile, desktop: SnapSingleDesktop } },
    { path: '/topsearch', responsive: { mobile: TopSearchMobile, desktop: TopSearchDesktop } },
    { path: '/halloffame', responsive: { mobile: HallOfFameMobile, desktop: HallOfFameDesktop } },
    { path: '/tag/:hashtag', responsive: { mobile: HashtagMobile, desktop: HashtagDesktop } },
    { path: '/live/:postId', responsive: { mobile: LiveViewMobile, desktop: LiveViewDesktop } },
    { path: '/make-post/:quoteId', responsive: { mobile: MakePostMobile, desktop: MakePostDesktop } },
    { path: '/make-post', responsive: { mobile: MakePostMobile, desktop: MakePostDesktop } },
    { path: '/create-live', responsive: { mobile: CreateLiveMobile, desktop: CreateLiveDesktop } },
    { path: '/saved', responsive: { mobile: SavedPostsMobile, desktop: SavedPostsDesktop } },
    { path: '/discussions', component: Discussions },
    { path: '/discussions/:roomId', component: Discussions },
    { path: '/accountscenter', component: AccountsCenter },
    { path: '/about', component: AboutPage },
    { path: '/install', component: InstallPage },
  ],
  wrapper: AppWrapper,
});

});
