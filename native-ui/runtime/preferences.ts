import { native } from './native';
import { savePreferences as originalSave, type Preferences } from '../../lib/preferences';
export * from '../../lib/preferences';
export function savePreferences(prefs: Preferences) {
  originalSave(prefs);
  document.documentElement.dataset.reduceMotion = String(prefs.reduceMotion);
  // Notify the original website's preference listeners immediately.
  window.dispatchEvent(new Event('focus'));
  document.documentElement.classList.toggle('reduce-motion', prefs.reduceMotion);
  void native('preferences.set', prefs).catch(() => {});
}
