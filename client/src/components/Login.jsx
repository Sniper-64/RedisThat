import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { api } from '../api.js';
import { Icon, faGlobe, faServer, faArrowRight } from '../icons.js';

export default function Login({ onAuth, notice }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ username: '', password: '', displayName: '' });
  const [error, setError] = useState(notice);
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState([]);

  useEffect(() => { api('/auth/demo-users').then(setDemo).catch(() => {}); }, []);

  const submit = async (e, override) => {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      onAuth(await api(`/auth/${override ? 'login' : mode}`, { method: 'POST', body: override ?? form }));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="auth">
      <section className="auth-hero">
        <div className="kicker">Big Data · NoSQL key-value databases</div>
        <h1><img src="/redis-logo.png" alt="" />Redis<span>That</span></h1>
        <p>Type real Redis commands and watch what happens inside: tokens, RESP bytes, CRC16 hash slots, memory structures, TTLs, replication, and the reply flying back.</p>
        <p>Your login is the first lesson. Accounts live in <b style={{ color: 'var(--green)' }}>MongoDB</b> (durable, on disk). Your session lives in <b style={{ color: 'var(--red)' }}>Redis</b> (in RAM, with a TTL).</p>
        <div className="arch">
          <div className="node"><Icon icon={faGlobe} /> Browser</div><span className="arrow"><Icon icon={faArrowRight} /></span>
          <div className="node"><Icon icon={faServer} /> Express API</div><span className="arrow"><Icon icon={faArrowRight} /></span>
          <motion.div className="node mongo on" animate={{ opacity: [0.7, 1, 0.7] }} transition={{ repeat: Infinity, duration: 2.4 }}>MongoDB · users</motion.div>
          <span className="arrow">+</span>
          <motion.div className="node on" animate={{ opacity: [1, 0.7, 1] }} transition={{ repeat: Infinity, duration: 2.4 }}>Redis · session:&lt;token&gt;</motion.div>
        </div>
      </section>
      <motion.form className="auth-card" onSubmit={submit} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
        <div className="tabs" role="tablist">
          <button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => setMode('login')}>Log in</button>
          <button type="button" className={mode === 'signup' ? 'on' : ''} onClick={() => setMode('signup')}>Sign up</button>
        </div>
        <label className="field"><span>Username</span><input autoFocus autoComplete="username" value={form.username} onChange={set('username')} required /></label>
        {mode === 'signup' && <label className="field"><span>Display name</span><input value={form.displayName} onChange={set('displayName')} /></label>}
        <label className="field"><span>Password</span><input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={form.password} onChange={set('password')} required /></label>
        {error && <div className="error" role="alert">{error}</div>}
        <button className="btn primary" style={{ width: '100%', padding: 10 }} disabled={busy}>{busy ? 'Writing session to Redis…' : mode === 'login' ? 'Log in' : 'Create account'}</button>
        {demo.length > 0 && (
          <div className="demo-list">
            <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>Seeded demo accounts (click to log in):</div>
            {demo.map((d) => (
              <button type="button" key={d.username} onClick={() => submit(null, d)} disabled={busy}>
                <span>{d.username}</span><span className="dim">{d.password}</span>
              </button>
            ))}
          </div>
        )}
        <p className="credit">Built by <b>Yassine Aroua</b></p>
      </motion.form>
    </div>
  );
}
