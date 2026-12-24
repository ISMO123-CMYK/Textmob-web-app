import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getPushPermission,
  setPushEnabled as setPushEnabledRaw,
  pushPreference,
} from '../louda/push';
import { useAuth } from '../context/AuthContext';

export function usePushNotifications() {
  const { username } = useAuth();
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [optedIn, granted] = await Promise.all([pushPreference(username || ''), getPushPermission()]);
      if (alive.current) setEnabled(optedIn && granted);
    } catch {
      if (alive.current) setEnabled(false);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [username]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const setEnabledAsync = useCallback(
    async (next: boolean): Promise<boolean> => {
      if (alive.current) setBusy(true);
      try {
        const granted = await setPushEnabledRaw(next);
        const value = next && granted;
        if (alive.current) setEnabled(value);
        return value;
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [],
  );

  return { enabled, loading, busy, setEnabled: setEnabledAsync, refresh };
}
