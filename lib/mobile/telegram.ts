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
    if (!user) return 'Hubungkan akun lewat pengaturan aplikasi terlebih dahulu.';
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
  if (cmd === '/appnotify') {
    if (!admin) return 'Perintah ini hanya untuk admin.';
    const key = args[0],
      value = args[1];
    if (key === 'announce' || key === 'update') {
      if (!firebaseConfigured()) return 'Firebase FCM belum dikonfigurasi. Pesan belum dikirim.';
      const body = args.slice(1).join(' ');
      if (!body) return `/appnotify ${key} Isi pesan`;
      const queued = await enqueuePush({
          category: key === 'update' ? 'updates' : 'announcements',
          title: key === 'update' ? 'Pembaruan AzNime' : 'Pengumuman AzNime',
          body,
          path: '/',
        }),
        result = await deliverPushQueue();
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
    });
  }
  return null;
}
