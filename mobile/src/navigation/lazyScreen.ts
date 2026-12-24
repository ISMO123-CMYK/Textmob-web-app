import { lazy, type ComponentType } from 'react';
import { Platform } from 'react-native';

// A failed dynamic import is cached by React.lazy for the rest of the session.
// Give transient web bundle fetch failures one retry before the error boundary.
export function lazyScreen<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      return await load();
    } catch (error) {
      if (Platform.OS !== 'web' || !(error instanceof Error) ||
          !/load failed|failed to fetch|loading chunk|networkerror/i.test(error.message)) throw error;
      await new Promise(resolve => setTimeout(resolve, 350));
      return load();
    }
  });
}
