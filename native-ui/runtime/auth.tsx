import React, { createContext, useContext, useEffect, useState } from 'react';
import { native } from './native';
import type { AuthUser, AuthStats } from '../../components/auth/AuthProvider';
export type { AuthUser, AuthStats };
const Context = createContext<any>(null);
export function useAuth(): { user: AuthUser | null; stats: AuthStats; loading: boolean; openAuth(...args: unknown[]): void; closeAuth(): void; refresh(): Promise<void>; logout(): Promise<void> } {
  const value = useContext(Context); if (!value) throw new Error('Konteks akun tidak tersedia.'); return value;
}
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [stats, setStats] = useState<AuthStats>({ history: 0, favorites: 0 });
  const [loading, setLoading] = useState(true);
  const [error,setError]=useState(false);
  async function refresh() {
    setError(false); setLoading(true);
    try {
      const response = await native('account', { path: '/api/auth/me', method: 'GET' });
      if (response.status === 200) { const data = JSON.parse(response.body); setUser(data.user); if (data.stats) setStats(data.stats); }
      else if (response.status === 401) setUser(null);
      else throw new Error('Account unavailable');
      setLoading(false);
    } catch { setError(true); }
  }
  useEffect(() => { void refresh().catch(() => setLoading(false)); }, []);
  return <Context.Provider value={{ user, stats, loading, refresh, openAuth: () => { void native('reauth'); }, closeAuth: () => {}, logout: async () => { try { localStorage.removeItem('aznime:age-verified'); } catch {} await native('logout'); setUser(null); } }}>{error && <div role="alert" className="border-b border-line bg-surface px-4 py-3 text-[13px] text-zinc-300">Akun belum bisa diperiksa. <button className="underline underline-offset-4" onClick={()=>{void refresh();}}>Coba lagi</button></div>}{children}</Context.Provider>;
}
