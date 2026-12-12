const ORDINAL_SEASON = /\b(\d+)(?:st|nd|rd|th)\s+season\b/g;

/**
 * Sebagian arsip menulis musim dengan angka Romawi ("Mushoku Tensei III")
 * sementara Hidori memakai "Season 3". Huruf tunggal (I, V, X) sengaja tidak
 * diubah karena sering muncul sebagai bagian judul, bukan angka musim.
 */
const ROMAN_SEASON: Record<string, string> = {
  ii: '2',
  iii: '3',
  iv: '4',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  xi: '11',
  xii: '12',
};

const ROMAN_SEASON_PATTERN = /\b(ii|iii|iv|vi|vii|viii|ix|xi|xii)\b/g;

/**
 * Penanda rilis/pencarian yang ditempel situs sumber di judul. Kalau tidak
 * dibuang, "BATCH Gachiakuta Subtitle Indonesia" dianggap judul berbeda dari
 * "Gachiakuta" milik arsip Malz, sehingga anime yang sama tampil dua kali
 * sebagai dua kartu (clone).
 */
const RELEASE_NOISE_TOKENS = [
  'subtitle bahasa indonesia',
  'subtitle indonesia',
  'subtitle indo',
  'sub indonesia',
  'sub indonesian',
  'sub indo',
  'batch',
  'lengkap',
  'uncensored',
  'uncut',
  'blu ray',
  'bluray',
  'bd',
  'web dl',
  'webdl',
  'web rip',
  'webrip',
  'softsub',
  'hardsub',
  'multi sub',
  '2160p',
  '1080p',
  '720p',
  '540p',
  '480p',
  '4k',
  'fhd',
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const RELEASE_NOISE_PATTERN = new RegExp(
  `(?:^|\\s)(?:${RELEASE_NOISE_TOKENS.map(escapeRegExp).join('|')})(?=\\s|$)`,
  'g'
);

/** Judul sumber kadang menumpuk penanda ("BATCH BATCH ..."), jadi disapu berulang. */
function stripReleaseNoise(text: string): string {
  let current = text;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = current.replace(RELEASE_NOISE_PATTERN, ' ');
    if (next === current) break;
    current = next;
  }
  return current;
}

function normalize(raw: string, keepParenthetical: boolean): string {
  if (!raw) return '';
  let text = raw.toLowerCase();
  text = text.replace(/\[[^\]]*\]/g, ' ');
  text = keepParenthetical ? text.replace(/[()]/g, ' ') : text.replace(/\([^)]*\)/g, ' ');
  // Pemisah diubah jadi spasi lebih dulu supaya penanda seperti "Web-DL"
  // terbaca sebagai dua kata dan ikut tersapu.
  text = text.replace(/[^a-z0-9]+/g, ' ');
  text = stripReleaseNoise(text);
  text = text.replace(ROMAN_SEASON_PATTERN, (match) => ROMAN_SEASON[match] || match);
  text = text.replace(ORDINAL_SEASON, (_m, n: string) => `season ${n}`);
  text = text.replace(/\bseason\s+(\d+)\b/g, '$1');
  text = text.replace(/([a-z])\1+/g, '$1');
  text = text.replace(/^the\s+/, '');
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Kunci pembanding judul antar sumber. Kedua sisi melewati transformasi yang
 * sama, jadi "Black Clover 2nd Season" sama dengan "Black Clover Season 2" dan
 * "Shippuuden" sama dengan "Shippuden". Tahun di dalam tanda kurung tetap
 * dipertahankan supaya "Berserk (1997)" tidak menelan "Berserk" (2016).
 */
export function normalizeTitle(raw: string): string {
  return normalize(raw, true);
}

/**
 * Versi longgar: isi tanda kurung dibuang. Dipakai hanya untuk mencocokkan
 * judul antar sumber, karena satu sumber sering menambahkan "(TV)" atau tahun
 * yang tidak dipakai sumber lain.
 */
export function looseTitleKey(raw: string): string {
  return normalize(raw, false);
}
