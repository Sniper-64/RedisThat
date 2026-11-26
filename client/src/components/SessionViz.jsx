import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import Player from '../anim/Player.jsx';
import { KeyCard, Ring } from '../anim/stages.jsx';
import { Icon, faArrowsLeftRight, faArrowRight, faArrowLeft } from '../icons.js';

/** The login itself, replayed: MongoDB lookup, then every Redis command that created the session. */
export default function SessionViz({ session, onEnter }) {
  const items = useMemo(() => session.steps.map((s) => (s.kind === 'mongo' ? { mongo: s, note: 'MongoDB' } : { result: s.result, note: s.note })), [session]);
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1.5);
  const done = idx >= items.length;
  const cur = items[Math.min(idx, items.length - 1)];
  const hset = session.steps.find((s) => s.result?.name === 'HSET')?.result.after[0];
  const sessionKey = session.steps.find((s) => s.result?.name === 'SET')?.result.after[0];
  const leftMs = session.ttl * 1000 - (Date.now() - session.ttlAt);

  return (
    <div className="session">
      <div className="session-top">
        <div>
          <div className="kicker">Lesson 0 · your login</div>
          <h2 style={{ margin: '4px 0 0' }}>How Redis handled your session, {session.user.displayName}</h2>
        </div>
        <div className="arch" style={{ marginTop: 0 }}>
          <div className={`node mongo ${cur.mongo && !done ? 'on' : ''}`}>MongoDB · disk</div>
          <span className="arrow"><Icon icon={faArrowsLeftRight} /></span>
          <div className="node">Express</div>
          <span className="arrow"><Icon icon={faArrowsLeftRight} /></span>
          <div className={`node ${!cur.mongo || done ? 'on' : ''}`}>Redis · RAM (DB 0)</div>
        </div>
        <span className="spacer" />
        <button className="btn" onClick={() => setIdx(items.length)}>Skip</button>
        <button className="btn primary" onClick={onEnter}>Enter the lab <Icon icon={faArrowRight} /></button>
      </div>
      <div className="session-main">
        <div className="steps">
          {items.map((it, k) => (
            <button key={k} className={k === idx ? 'on' : k < idx ? 'done' : ''} onClick={() => setIdx(k)}>
              <span className="db" style={{ color: it.mongo ? 'var(--green)' : 'var(--red)' }}>{it.mongo ? 'MongoDB' : 'Redis'}</span>
              {it.mongo ? it.mongo.op.slice(0, 60) : it.result.argv.slice(0, 3).join(' ').replace(/session:(\w{8})\w+/, 'session:$1…')}
            </button>
          ))}
          <button className={done ? 'on' : ''} onClick={() => setIdx(items.length)}><span className="db" style={{ color: 'var(--amber)' }}>Result</span>Session live, TTL ticking</button>
        </div>
        {!done ? (
          <Player key={idx} item={cur} speed={speed} paused={paused} setPaused={setPaused} onDone={() => setIdx(idx + 1)}
            extraControls={<select className="select" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Speed">{[0.5, 1, 1.5, 2, 4].map((s) => <option key={s} value={s}>{s}×</option>)}</select>} />
        ) : (
          <div className="canvas"><div className="canvas-body">
            <h3 className="stage-title">Your session now lives in Redis</h3>
            <p className="stage-sub">Every API call sends your token; the server does GET session:&lt;token&gt; (microseconds) instead of hitting MongoDB. When the TTL reaches zero Redis evicts the key and you are logged out automatically, on every server at once.</p>
            <div className="row" style={{ alignItems: 'center', gap: 28 }}>
              <Ring pttl={leftMs} total={session.ttl * 1000} label="session TTL" />
              {sessionKey && <KeyCard snap={sessionKey}><div className="strval">"{sessionKey.value}" <span className="dim"><Icon icon={faArrowLeft} /> your MongoDB _id</span></div></KeyCard>}
              {hset && (
                <KeyCard snap={hset}>
                  <div className="htable">{hset.value.map(([f, v]) => [<div key={'f' + f} style={{ color: 'var(--violet)' }}>{f}</div>, <div key={'v' + f}>{v}</div>])}</div>
                </KeyCard>
              )}
            </div>
            <motion.div className="banner ok" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>Redis + MongoDB: MongoDB keeps the account durably; Redis absorbs the hot, short-lived session data and speeds up every read.</motion.div>
            <p><button className="btn primary" onClick={onEnter}>Enter the lab <Icon icon={faArrowRight} /></button></p>
          </div></div>
        )}
      </div>
    </div>
  );
}
