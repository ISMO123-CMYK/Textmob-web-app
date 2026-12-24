import { useState, useEffect, useCallback, useRef } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { apiFetch } from '../api/client';
import { startLoudaUnreadBridge, subscribeLoudaUnread } from '../louda/unread';

export default function useNavBadges() {
  const { username } = useAuth();
  const { on, off } = useSocket();
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [loudaUnread, setLoudaUnread] = useState(0);
  const [discussionsUnread, setDiscussionsUnread] = useState(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const appStateRef = useRef(AppState.currentState);

  const fetchUnreadCount = useCallback(async () => {
    if (!username) return;
    try {
      if (AppState.currentState === 'background') return;
      const res = await apiFetch('/get-notifications?username=' + encodeURIComponent(username) + '&countOnly=1', { cache: 'no-store' });
      if (res.ok && res.data) {
        // Older servers return the full list during rollout.
        setUnreadNotifications(Array.isArray(res.data) ? res.data.filter(n => !n.read).length : res.data.unreadCount);
      }
    } catch (e) { /* ignore */ }
  }, [username]);

  useEffect(() => {
    if (!username) return;
    fetchUnreadCount();
    // Two minutes, and stopped entirely while the app is in the background: socket
    // events + the foreground listener below cover the cases that matter, and
    // polling a backgrounded app just burns the radio for nothing.
    intervalRef.current = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      fetchUnreadCount();
    }, 120000);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [username, fetchUnreadCount]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (appStateRef.current?.match(/inactive|background/) && state === 'active') {
        fetchUnreadCount();
      }
      appStateRef.current = state;
    });
    return () => sub.remove();
  }, [fetchUnreadCount]);

  useEffect(() => {
    if (!username) return;
    const refresh = () => fetchUnreadCount();
    on('new-notification', refresh);
    on('notification', refresh);
    return () => {
      off('new-notification', refresh);
      off('notification', refresh);
    };
  }, [username, on, off, fetchUnreadCount]);

  // Discussion unread: one fetch on mount/foreground + live socket deltas
  useEffect(() => {
    if (!username) return;
    const fetchDiscussions = async () => {
      try {
        const res = await apiFetch(`/api/discussions-unread?username=${encodeURIComponent(username)}`, { cache: 'no-store' });
        setDiscussionsUnread(res?.data?.unreadCount || 0);
      } catch { /* ignore */ }
    };
    fetchDiscussions();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') fetchDiscussions();
    });
    const onUnread = (payload: { delta?: number }) => {
      setDiscussionsUnread(n => n + (Number(payload?.delta) || 1));
    };
    const onRead = () => { fetchDiscussions(); };
    on('discussion_unread', onUnread);
    on('discussion_read', onRead);
    return () => {
      sub.remove();
      off('discussion_unread', onUnread);
      off('discussion_read', onRead);
    };
  }, [username, on, off]);

  // Louda message badge — app-lifetime bridge, never stopped here.
  useEffect(() => {
    startLoudaUnreadBridge();
    return subscribeLoudaUnread((snap) => setLoudaUnread(snap.messages));
  }, []);

  return { unreadNotifications, loudaUnread, discussionsUnread };
}
