import { useCallback, useEffect, useRef, useState } from 'react';
import { api, streamEvents } from '../api.js';
import { formatReply } from '../../../shared/redislib.js';
import Player from '../anim/Player.jsx';
import { serverCfg } from '../anim/stages.jsx';
import Terminal from './Terminal.jsx';
import { Keyspace, Monitor, ServerPanel } from './Panels.jsx';
import Learn from './Learn.jsx';
import { Icon, faStopwatch, faArrowsRotate, faUser, faRightFromBracket, faGaugeHigh, faFlask, faBookOpen } from '../icons.js';
import Splitter from './Splitter.jsx';

const WELCOME = [
  { type: 'info', text: 'Connected to Redis. Type a command (try SET user:1:name "Yassine") or click an example below. Type help for tips.' },
];

export default function Lab({ session, setSession, onLogout }) {
  const [tab, setTab] = useState('lab');
  const [lines, setLines] = useState(WELCOME);
  const [queue, setQueue] = useState([]);
  const [last, setLast] = useState(null);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [bottom, setBottom] = useState('keyspace');
  const [keyspace, setKeyspace] = useState({ keys: [], at: Date.now() });
  const [expiring, setExpiring] = useState(new Set());
  const [feed, setFeed] = useState([]);
  const [status, setStatus] = useState(null);
  const [cfg, setCfg] = useState({});
  const [rate, setRate] = useState(null);
  const [inMulti, setInMulti] = useState(false);
  const [now, setNow] = useState(Date.now());
  const busy = useRef(Promise.resolve());
  const seq = useRef(0);
  const labRef = useRef(null);
  const rightRef = useRef(null);
  const [leftW, setLeftW] = useState(() => Math.round(window.innerWidth * 0.36));
  const [bottomH, setBottomH] = useState(260);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const moveX = (pos, d = 0) => { const r = labRef.current.getBoundingClientRect(); setLeftW((w) => clamp(pos != null ? pos - r.left : w + d, 280, r.width - 380)); };
  const moveY = (pos, d = 0) => { const r = rightRef.current.getBoundingClientRect(); setBottomH((h) => clamp(pos != null ? r.bottom - pos : h - d, 90, r.height - 160)); };

  const push = useCallback((...l) => setLines((x) => [...x, ...l].slice(-500)), []);
  const refreshKeyspace = useCallback(() => api('/keyspace').then((d) => setKeyspace({ ...d, at: Date.now() })).catch(() => {}), []);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    refreshKeyspace();
    api('/auth/me').then((me) => setSession((s) => ({ ...s, ...me, ttlAt: Date.now() }))).catch(() => {});
    const ctl = new AbortController();
    streamEvents((ev, data) => {
      if (ev === 'hello') { Object.assign(serverCfg, data.configKeys); setCfg(data.configKeys); }
      else if (ev === 'status') setStatus(data);
      else if (ev === 'monitor') setFeed((f) => [data, ...f].slice(0, 200));
      else if (ev === 'message') {
        push({ type: 'msg', text: `1) "message"\n2) "${data.channel}"\n3) "${data.message}"`, flash: true });
        setFeed((f) => [{ kind: 'msg', ...data }, ...f].slice(0, 200));
      } else if (ev === 'expired') {
        setExpiring((s) => new Set(s).add(data.key));
        push({ type: 'info', text: `key "${data.key}" expired: Redis evicted it (keyspace notification __keyevent@1__:expired)` });
        setTimeout(() => { setExpiring((s) => { const n = new Set(s); n.delete(data.key); return n; }); refreshKeyspace(); }, 1200);
      } else if (ev === 'session-expired') onLogout('Your session key expired in Redis (TTL reached 0). Log in again to get a new one.');
    }, ctl.signal);
    return () => ctl.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = useCallback((line) => {
    const prompt = `127.0.0.1:6379[1]${inMulti ? '(TX)' : ''}>`;
    push({ type: 'in', text: line, prompt });
    // keep terminal output in submission order
    busy.current = busy.current.then(async () => {
      try {
        const d = await api('/exec', { method: 'POST', body: { line } });
        for (const p of d.print) push({ type: p.error ? 'err' : 'out', text: formatReply(p.reply, p.error), flash: true });
        if (d.rate) setRate(d.rate);
        setInMulti(!!d.inMulti);
        if (d.results.length) setQueue((q) => [...q, ...d.results.map((result) => ({ result, id: ++seq.current }))]);
        refreshKeyspace();
      } catch (e) {
        if (e.status === 401) return onLogout(e.message);
        push({ type: 'err', text: `(error) ${e.message}` });
        if (e.data?.rate) setRate(e.data.rate);
      }
    });
  }, [inMulti, push, refreshKeyspace, onLogout]);

  const tryCmd = (c) => { setTab('lab'); run(c); };
  const next = () => setQueue((q) => { if (q[0]) setLast(q[0]); return q.slice(1); });
  const current = queue[0] ?? null;
  const active = new Set((current ?? last)?.result?.keys?.map((k) => k.key) ?? []);
  const ttlLeft = session ? Math.max(0, Math.round(session.ttl - (now - session.ttlAt) / 1000)) : 0;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="logo"><img src="/redis-logo.png" alt="" /><span className="wordmark">Redis<span>That</span></span></div>
        <nav className="navtabs">
          <button className={tab === 'lab' ? 'on' : ''} onClick={() => setTab('lab')}><Icon icon={faFlask} /> Live lab</button>
          <button className={tab === 'learn' ? 'on' : ''} onClick={() => setTab('learn')}><Icon icon={faBookOpen} /> Learn</button>
        </nav>
        <span className="spacer" />
        {rate && <span className="chip" title={`INCR ${rate.key} + EXPIRE 60: a Redis rate limiter`}><Icon icon={faGaugeHigh} /> rate {rate.count}/{rate.limit} per min</span>}
        <span className={`chip ttl-badge ${ttlLeft < 60 ? 'low' : ''}`} title="TTL of session:<token> in Redis"><Icon icon={faStopwatch} /> session {Math.floor(ttlLeft / 60)}:{String(ttlLeft % 60).padStart(2, '0')}</span>
        <span className="chip userbox" title={`Logged in as ${session?.user?.username ?? ''}`}><Icon icon={faUser} /> {session?.user?.displayName}</span>
        <button className="chip chip-btn" onClick={() => onLogout()}><Icon icon={faRightFromBracket} /> Log out</button>
      </header>

      {tab === 'learn' ? <Learn onTry={tryCmd} onProfileChange={() => api('/auth/me').then((me) => setSession((s) => ({ ...s, ...me, ttlAt: Date.now() }))).catch(() => {})} /> : (
        <div className="lab" ref={labRef} style={{ gridTemplateColumns: `${leftW}px 6px minmax(0, 1fr)` }}>
          <Terminal lines={lines} setLines={setLines} onRun={run} prompt={`127.0.0.1:6379[1]${inMulti ? '(TX)' : ''}>`} />
          <Splitter axis="x" onMove={moveX} label="Resize terminal width" />
          <div className="right" ref={rightRef} style={{ gridTemplateRows: `minmax(0, 1fr) 6px ${bottomH}px` }}>
            {current || last ? (
              <Player key={(current ?? last).id} item={current ?? last} speed={queue.length > 3 ? speed * 2 : speed}
                paused={paused || !current} setPaused={setPaused} onDone={next} pending={Math.max(0, queue.length - 1)} onSkip={current ? next : undefined}
                extraControls={<select className="select" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Animation speed">{[0.5, 1, 1.5, 2, 4].map((s) => <option key={s} value={s}>{s}×</option>)}</select>} />
            ) : (
              <div className="canvas"><div className="empty"><div>
                <h2>Type a command to see Redis think</h2>
                <p>raw text → tokens → RESP → CRC16 slot → memory → replica → reply</p>
                <button className="btn primary" onClick={() => run('SET user:1:name “Yassine"')}>Run SET user:1:name “Yassine"</button>
              </div></div></div>
            )}
            <Splitter axis="y" onMove={moveY} label="Resize bottom panels" />
            <div className="bottom">
              <div className="bottom-tabs">
                {[['keyspace', 'Keyspace (memory)'], ['monitor', 'MONITOR & pub/sub'], ['server', 'Server · persistence · replication']].map(([k, t]) => (
                  <button key={k} className={bottom === k ? 'on' : ''} onClick={() => setBottom(k)}>{t}</button>
                ))}
                <span className="spacer" />
                {bottom === 'keyspace' && <button className="btn small ghost" onClick={refreshKeyspace}><Icon icon={faArrowsRotate} /> SCAN</button>}
              </div>
              <div className="bottom-body">
                {bottom === 'keyspace' && <Keyspace data={keyspace} active={active} expiring={expiring} />}
                {bottom === 'monitor' && <Monitor feed={feed} />}
                {bottom === 'server' && <ServerPanel status={status} cfg={cfg} onTry={run} />}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
