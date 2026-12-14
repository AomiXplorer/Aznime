import { appMaintenanceCommand } from './maintenance';
import { createHash } from "node:crypto";
import {
  consumeTelegramLink,
  deliverPushQueue,
  enqueuePush,
  firebaseConfigured,
  getPushPreferences,
  pushSettings,
  telegramLinkedUser,
  updatePushPreferences,
} from './notifications';
export async function mobileTelegramCommand(
  text: string,
  id: number,
  privateChat: boolean,
  admin: boolean,
  messageId?: number,
): Promise<string | null> {
  const [command, ...args] = text.trim().split(/\s+/),
    cmd = command?.split('@')[0].toLowerCase();
  if (cmd === '/start' && args[0]?.startsWith('link_')) {
    if (!privateChat) return 'Hubungkan akun melalui chat pribadi.';
    return (await consumeTelegramLink(args[0].slice(5), id))
      ? 'Akun AzNime terhubung. Gunakan /notifikasi.'
      : 'Kode tidak valid atau kedaluwarsa. Buat kode baru di aplikasi.';
  }
  if (cmd === '/notifikasi') {
    if (!privateChat) return 'Pengaturan akun hanya tersedia di chat pribadi.';
    const user = await telegramLinkedUser(id);
    if (!user)
      return [
        'Akun belum terhubung.',
        'Buka aplikasi AzNime → Profil → Notifikasi aplikasi → Hubungkan Telegram, lalu tekan tombol Start yang muncul.',
      ].join('\n');
    const key = args[0],
      value = args[1];
    if (key) {
      if (
        !['enabled', 'episodes', 'following', 'announcements', 'updates'].includes(key) ||
        !['on', 'off'].includes(value)
      )
        return '/notifikasi enabled|episodes|following|announcements|updates on|off';
      await updatePushPreferences(user, { [key]: value === 'on' });
    }
    const p = await getPushPreferences(user);
    return [
      'Notifikasi akun AzNime',
      ...Object.entries(p)
        .filter(([k]) => k !== 'followed_anime_ids')
        .map(([k, v]) => `${k}: ${v ? 'aktif' : 'mati'}`),
    ].join('\n');
  }
  if (cmd === '/appmaintenance') {
    if (!admin || !privateChat) return 'Gunakan chat pribadi admin.';
    return appMaintenanceCommand(args);
  }
  if (cmd === '/appnotify') {
    if (!admin || !privateChat) return 'Gunakan chat pribadi admin.';
    const key = args[0],
      value = args[1];
    if (key === 'announce' || key === 'update') {
      const category = key === 'update' ? 'updates' : 'announcements';
      const settings = await pushSettings();
      if (!settings?.enabled || !settings[category]) return 'Kategori ini dinonaktifkan. Pesan tidak dibuat.';
      const body = args.slice(1).join(' ');
      if (!body || body.length > 500) return `/appnotify ${key} Isi pesan`;
      const queued = await enqueuePush({
          id: messageId ? 'broadcast-' + createHash('sha256').update(id + ':' + messageId).digest('hex') : undefined,
          category,
          title: key === 'update' ? 'Pembaruan AzNime' : 'Pengumuman AzNime',
          body,
          path: '/',
        });
      if (!firebaseConfigured())
        return 'Pengumuman masuk antrean dan muncul sebagai notifikasi HP saat aplikasi dibuka atau paling lambat 15 menit lewat sinkronisasi latar belakang. Push instan FCM belum aktif.';
      const result = await deliverPushQueue();
      return `Antrean: ${queued} perangkat. Terkirim: ${result.sent}. Belum terkirim: ${result.failed}. Scheduler melanjutkan antrean.`;
    }
    if (key) {
      if (
        !['enabled', 'episodes', 'announcements', 'updates'].includes(key) ||
        !['on', 'off'].includes(value)
      )
        return '/appnotify enabled|episodes|announcements|updates on|off atau /appnotify announce|update Pesan';
      await pushSettings({ [key]: value === 'on' });
    }
    return JSON.stringify({
      ...(await pushSettings()),
      fcm: firebaseConfigured() ? 'terkonfigurasi' : 'belum dikonfigurasi',
      inbox: 'APK 1.0.3+, sinkronisasi berkala',
    });
  }
  return null;
}
