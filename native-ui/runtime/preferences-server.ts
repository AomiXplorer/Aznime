import { native } from './native';
export async function readPreferences() { return native('preferences.get'); }
