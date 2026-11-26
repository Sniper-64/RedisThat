import { useEffect, useState } from 'react';
import { api, getToken, setToken } from './api.js';
import Login from './components/Login.jsx';
import SessionViz from './components/SessionViz.jsx';
import Lab from './components/Lab.jsx';

export default function App() {
  const [phase, setPhase] = useState(getToken() ? 'loading' : 'login');
  const [session, setSession] = useState(null); // { user, ttl, cache, steps? }
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (phase !== 'loading') return;
    api('/auth/me')
      .then((me) => { setSession({ ...me, ttlAt: Date.now() }); setPhase('lab'); })
      .catch(() => { setToken(null); setPhase('login'); });
  }, [phase]);

  const onAuth = (data) => {
    setToken(data.token);
    setSession({ user: data.user, ttl: data.ttl, ttlAt: Date.now(), steps: data.steps, cache: 'fresh' });
    setPhase('session');
  };
  const logout = async (msg = '') => {
    if (!msg) await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setToken(null);
    setSession(null);
    setNotice(msg);
    setPhase('login');
  };

  if (phase === 'loading') return <div className="empty">Checking your session in Redis…</div>;
  if (phase === 'login') return <Login onAuth={onAuth} notice={notice} />;
  if (phase === 'session') return <SessionViz session={session} onEnter={() => setPhase('lab')} />;
  return <Lab session={session} setSession={setSession} onLogout={logout} />;
}
