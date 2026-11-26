import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { buildStages } from './mapper.js';
import { STAGE_COMPONENTS } from './stages.jsx';
import { Icon, faLeaf, faTerminal, faBackwardStep, faPlay, faPause, faForwardStep, faForward } from '../icons.js';

/**
 * Plays one item ({ result } from /api/exec or { mongo } from the login flow) stage by stage.
 * Calls onDone when the last stage finishes (not when paused).
 */
export default function Player({ item, speed, paused, onDone, setPaused, extraControls, pending = 0, onSkip }) {
  const stages = useMemo(() => buildStages(item), [item]);
  const [i, setI] = useState(0);
  useEffect(() => setI(0), [item]);
  useEffect(() => {
    if (paused || !stages[i]) return;
    const t = setTimeout(() => (i + 1 < stages.length ? setI(i + 1) : onDone?.()), (stages[i].dur * 1000) / speed);
    return () => clearTimeout(t);
  }, [i, paused, speed, stages]); // eslint-disable-line react-hooks/exhaustive-deps

  const stage = stages[i] ?? stages[0];
  const C = STAGE_COMPONENTS[stage.kind];
  const label = item.mongo ? 'MongoDB' : item.result.raw ?? item.result.argv.join(' ');
  return (
    <div className="canvas">
      <div className="canvas-head">
        <span className="cmd" title={label}><Icon icon={item.mongo ? faLeaf : faTerminal} /> {label}</span>
        <div className="stages">
          {stages.map((s, k) => (
            <button key={s.id} className={k === i ? 'on' : k < i ? 'done' : ''} onClick={() => setI(k)}>{s.title}</button>
          ))}
        </div>
        <span className="spacer" />
        {setPaused && (
          <>
            <button className="btn small ghost" onClick={() => setI(Math.max(0, i - 1))} aria-label="Previous stage"><Icon icon={faBackwardStep} /></button>
            <button className="btn small" onClick={() => setPaused(!paused)} aria-label={paused ? 'Play' : 'Pause'}><Icon icon={paused ? faPlay : faPause} /></button>
            <button className="btn small ghost" onClick={() => (i + 1 < stages.length ? setI(i + 1) : onDone?.())} aria-label="Next stage"><Icon icon={faForwardStep} /></button>
          </>
        )}
        {extraControls}
        {pending > 0 && <span className="chip">{pending} queued</span>}
        {onSkip && <button className="btn small ghost" onClick={onSkip}><Icon icon={faForward} /> Skip</button>}
      </div>
      <div className="canvas-body">
        {item.note && <p className="kicker" style={{ marginTop: 0 }}>{item.note}</p>}
        <AnimatePresence mode="wait">
          <motion.div key={`${stage.id}-${i}`} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.25 }}>
            <C r={item.result} item={item} speed={speed} />
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
