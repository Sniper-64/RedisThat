import { useEffect, useRef, useState } from 'react';
import Splitter from './Splitter.jsx';

export const EXAMPLES = [
  'SET user:1:name “Yassine"', 'HSET user:1 city “Djerba" age 21', 'EXPIRE user:1:name 3600', 'GET user:1:name', 'HGETALL user:1', 'TTL user:1:name',
  'INCR user:1:visits', 'HSET user:1 city "Tunis"', 'SET user:1:name “Mansour" XX', 'HDEL user:1 age', 'DEL user:1:name', 'UNLINK user:1',
  'LPUSH queue a b c', 'RPUSH queue z', 'LRANGE queue 0 -1', 'SADD tags redis nosql cache', 'SMEMBERS tags',
  'ZADD leaderboard 120 alice 95 bob 150 carol', 'ZINCRBY leaderboard 40 bob', 'ZREVRANGE leaderboard 0 -1 WITHSCORES',
  'XADD events * type login user 42', 'PFADD visitors ana ben cid ana', 'SETBIT online 7 1', 'SET otp:42 913442 EX 15',
  'SET a 1; SET b 2; MGET a b', 'MULTI', 'EXEC', 'SUBSCRIBE news', 'PUBLISH news "hello redis"', 'SCAN 0', 'KEYS *',
  'SADD nums 1 2 3', 'OBJECT ENCODING nums', 'SET user:{42}:cart x; SET user:{42}:profile y', 'FLUSHALL',
];

const HELP = `RedisThat terminal: commands run against a real Redis (DB 1, shared playground).
  • Every command plays an animation on the right. The pause and step buttons walk through it.
  • Separate commands with ";" to pipeline them in one round trip.
  • MULTI … EXEC runs a transaction. SUBSCRIBE ch streams messages here.
  • Up/Down arrows browse history · "clear" clears the screen · click an example below to run it.`;

export default function Terminal({ lines, onRun, prompt, setLines }) {
  const [input, setInput] = useState('');
  const [hist, setHist] = useState([]);
  const [hi, setHi] = useState(-1);
  const body = useRef(null);
  const inputRef = useRef(null);
  const termRef = useRef(null);
  const [dockH, setDockH] = useState(150); // examples + command line
  const moveY = (pos, d = 0) => { const r = termRef.current.getBoundingClientRect(); setDockH((h) => Math.max(70, Math.min(r.height - 120, pos != null ? r.bottom - pos : h - d))); };
  useEffect(() => { body.current.scrollTop = body.current.scrollHeight; }, [lines]);

  const submit = (line) => {
    if (!line.trim()) return;
    setHist((h) => [line, ...h.filter((x) => x !== line)].slice(0, 100));
    setHi(-1);
    setInput('');
    if (/^\s*clear\s*$/i.test(line)) return setLines([]);
    if (/^\s*help\s*$/i.test(line)) return setLines((l) => [...l, { type: 'in', text: line }, { type: 'info', text: HELP }]);
    onRun(line);
  };
  const onKey = (e) => {
    if (e.key === 'Enter') submit(input);
    else if (e.key === 'ArrowUp' && hist.length) { e.preventDefault(); const n = Math.min(hi + 1, hist.length - 1); setHi(n); setInput(hist[n]); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); const n = hi - 1; setHi(Math.max(n, -1)); setInput(n < 0 ? '' : hist[n]); }
    else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); setLines([]); }
  };

  return (
    <div className="term" ref={termRef} onClick={(e) => { if (!e.target.closest('.splitter') && !window.getSelection()?.toString()) inputRef.current?.focus(); }}>
      <div className="term-head"><div className="dots"><i /><i /><i /></div><span className="muted mono" style={{ fontSize: 12 }}>redis-cli · 127.0.0.1:6379 · db 1</span></div>
      <div className="term-body" ref={body} role="log" aria-live="polite">
        {lines.map((l, i) => (
          <div key={i} className={`${l.type} ${l.flash ? 'flash' : ''}`}>
            {l.type === 'in' ? <><span className="prompt">{l.prompt ?? prompt}</span> {l.text}</> : l.text}
          </div>
        ))}
      </div>
      <Splitter axis="y" onMove={moveY} label="Resize command area" />
      <div className="dock" style={{ height: dockH }}>
      <div className="examples" aria-label="Examples">
        {EXAMPLES.map((x) => <button key={x} onClick={(e) => { e.stopPropagation(); submit(x); }} title="Run">{x}</button>)}
      </div>
      <div className="term-input">
        <span className="prompt">{prompt}</span>
        <input ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKey} autoFocus spellCheck={false} aria-label="Redis command" placeholder="type a command, or help" />
      </div>
      </div>
    </div>
  );
}
