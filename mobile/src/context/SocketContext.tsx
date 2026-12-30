import React, { createContext, useContext, useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { API_BASE_URL, socketAuth } from '../api/client';
import io from 'socket.io-client';
import { useAuth } from './AuthContext';

interface SocketContextType {
  socket: any | null;
  isConnected: boolean;
  emit: (event: string, data?: any, callback?: Function) => void;
  on: (event: string, handler: (...args: any[]) => void) => void;
  off: (event: string, handler?: (...args: any[]) => void) => void;
}

const SocketContext = createContext<SocketContextType>({
  socket: null,
  isConnected: false,
  emit: () => {},
  on: () => {},
  off: () => {},
});

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { username } = useAuth();
  const socketRef = useRef<any>(null);
  const listenersRef = useRef<Map<string, Set<Function>>>(new Map());
  const [isConnected, setIsConnected] = useState(false);
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    if (!username) return;
    let mounted = true;

    try {
      const socket = io(API_BASE_URL, { auth: socketAuth,
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionAttempts: 10,
        reconnectionDelay: 2000,
        reconnectionDelayMax: 30000,
      });

      socket.on('connect', () => {
        if (mounted) {
          setIsConnected(true);
          socketRef.current = socket;
          forceUpdate(n => n + 1);
        }
      });

      socket.on('disconnect', () => {
        if (mounted) setIsConnected(false);
      });

      socket.on('connect_error', (err: any) => {
        console.warn('[Socket] Connection error:', err?.message);
      });

      if (mounted) {
        socketRef.current = socket;

        listenersRef.current.forEach((handlers, event) => {
          handlers.forEach((handler) => {
            socket.on(event, handler as (...args: any[]) => void);
          });
        });
      }
    } catch (err) {
      console.warn('[Socket] Init failed:', err);
    }

    return () => {
      mounted = false;
      setIsConnected(false);
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
      }
      socketRef.current = null;
    };
  }, [username]);

  // Register this device with the server's onlineUsers map so direct socket
  // events (discussion_unread / discussion_read / new-notification) reach us.
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !username || !isConnected) return;
    try { socket.emit('register', username); } catch { /* socket not ready */ }
  }, [username, isConnected]);

  const emit = useCallback((event: string, data?: any, callback?: Function) => {
    if (socketRef.current?.connected) {
      if (callback) {
        socketRef.current.emit(event, data, callback);
      } else {
        socketRef.current.emit(event, data);
      }
    }
  }, []);

  const on = useCallback((event: string, handler: (...args: any[]) => void) => {
    if (!listenersRef.current.has(event)) {
      listenersRef.current.set(event, new Set());
    }
    listenersRef.current.get(event)!.add(handler);
    if (socketRef.current) {
      socketRef.current.off(event, handler);
      socketRef.current.on(event, handler);
    }
  }, []);

  const off = useCallback((event: string, handler?: (...args: any[]) => void) => {
    if (handler) {
      listenersRef.current.get(event)?.delete(handler);
      if (socketRef.current) {
        socketRef.current.off(event, handler);
      }
    } else {
      listenersRef.current.delete(event);
      if (socketRef.current) {
        socketRef.current.removeAllListeners(event);
      }
    }
  }, []);

  // Memoized so socket reconnects don't re-render every useSocket consumer
  // unless (isConnected | handlers) actually changed.
  const value = useMemo(
    () => ({ socket: socketRef.current, isConnected, emit, on, off }),
    [isConnected, emit, on, off],
  );

  return (
    <SocketContext.Provider value={value}>
      {children}
    </SocketContext.Provider>
  );
}

export const useSocket = () => useContext(SocketContext);
