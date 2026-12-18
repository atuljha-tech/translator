import { useSyncExternalStore } from 'react';
import { DEFAULT_USER_SETTINGS, type UserSettings } from '@/types/settings';

const SETTINGS_STORAGE_KEY = 'translator:user-settings:v1';
const PARTICIPANT_NAME_KEY = 'translator:participant-name:v1';

let cachedSettings: UserSettings = DEFAULT_USER_SETTINGS;
let hasLoadedSettings = false;
const settingsListeners = new Set<() => void>();

function subscribeSettings(listener: () => void): () => void {
  settingsListeners.add(listener);
  return () => {
    settingsListeners.delete(listener);
  };
}

function getServerSettingsSnapshot(): UserSettings {
  return DEFAULT_USER_SETTINGS;
}

export function loadUserSettings(): UserSettings {
  if (typeof window === 'undefined') {
    return DEFAULT_USER_SETTINGS;
  }

  if (hasLoadedSettings) {
    return cachedSettings;
  }

  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      cachedSettings = DEFAULT_USER_SETTINGS;
    } else {
      const parsed = JSON.parse(raw) as Partial<UserSettings>;
      cachedSettings = {
        ...DEFAULT_USER_SETTINGS,
        ...parsed,
      };
    }
  } catch {
    cachedSettings = DEFAULT_USER_SETTINGS;
  }

  hasLoadedSettings = true;
  return cachedSettings;
}

export function saveUserSettings(settings: UserSettings): void {
  cachedSettings = settings;
  hasLoadedSettings = true;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
  for (const listener of settingsListeners) {
    listener();
  }
}

export function useUserSettings(): [UserSettings, (next: UserSettings) => void] {
  const settings = useSyncExternalStore(
    subscribeSettings,
    loadUserSettings,
    getServerSettingsSnapshot,
  );
  return [settings, saveUserSettings];
}

export function loadParticipantName(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(PARTICIPANT_NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveParticipantName(name: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PARTICIPANT_NAME_KEY, name);
  } catch {
    // Ignore
  }
}
