import { database } from '../db/supabase';
import { MobileError } from './auth';

type Mode = { enabled: boolean; message: string };

export async function appMaintenance(change?: Mode): Promise<Mode> {
  const table = database().from('aznime_app_maintenance');
  const query = change
    ? table.update({ ...change, updated_at: new Date().toISOString() }).eq('singleton', true).select('enabled,message')
    : table.select('enabled,message').eq('singleton', true);
  const { data, error } = await query.single();
  if (error || !data) throw new MobileError(503, 'Status maintenance APK tidak tersedia.');
  return {enabled: data.enabled, message: data.message};
}

export async function appMaintenanceCommand(args: string[], apply = appMaintenance) {
  const [action, ...rest] = args;
  const message = rest.join(' ').trim();
  if (message.length > 300 || (action && !['on','off','status'].includes(action)) ||
      (action !== 'on' && message)) return '/appmaintenance on Pesan (maks. 300 karakter) atau /appmaintenance off';
  const state = await apply(action === 'on'
    ? { enabled: true, message: message || 'Aplikasi sedang dalam pemeliharaan. Silakan coba lagi nanti.' }
    : action === 'off' ? {enabled: false, message: ''} : undefined);
  return state.enabled ? 'Maintenance APK aktif. ' + state.message : 'Maintenance APK nonaktif.';
}
