import { native } from './native';
export async function getSessionUser() {
  const response = await native('account', { path: '/api/auth/me', method: 'GET' });
  if (response.status === 401) return null;
  if (response.status !== 200) throw new Error('Sesi akun belum bisa diperiksa.');
  return JSON.parse(response.body).user;
}
