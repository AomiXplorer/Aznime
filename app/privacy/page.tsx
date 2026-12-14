import type { Metadata } from 'next';
export const metadata: Metadata = { title: 'Privasi · AzNime' };
export default function Privacy() {
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-5 py-12 text-sm leading-7 text-zinc-300">
      <h1 className="text-2xl font-semibold text-white">Privasi di AzNime</h1>
      <p>
        AzNime menggunakan profil, email dan ID Google untuk mengenali akun. Password Google tidak
        diterima atau disimpan oleh AzNime. Riwayat dan favorit digunakan untuk melanjutkan
        tontonan.
      </p>
      <p>
        Aplikasi Android menyimpan preferensi dan posisi tontonan di perangkat. Token sesi
        dienkripsi dengan Android Keystore. Riwayat akun disinkronkan ketika kamu masuk.
      </p>
      <p>
        Aplikasi Android mengambil katalog, gambar, dan video langsung dari penyedia sumber.
        Penyedia tersebut menerima informasi jaringan yang diperlukan, termasuk alamat IP dan
        permintaan judul atau episode. Kredensial akun AzNime tidak dikirim ke penyedia anime.
      </p>
      <p>
        Notifikasi bersifat opsional. Firebase Cloud Messaging memakai token perangkat untuk
        menyiapkan pengiriman bagi akun yang masuk. Linking Telegram mengaitkan ID Telegram dengan akun melalui kode
        sekali pakai. Matikan notifikasi di pengaturan aplikasi untuk menghentikan pengiriman.
      </p>
      <p>
        Sumber video eksternal memiliki kebijakan sendiri. Pemutar web alternatif dibuka secara
        eksplisit di browser. Hak cipta konten tetap milik pemiliknya.
      </p>
      <p>
        Untuk pertanyaan atau permintaan data, gunakan kontak pengelola pada{' '}
        <a className="underline" href="/credit">
          halaman Credit
        </a>
        .
      </p>
    </main>
  );
}
