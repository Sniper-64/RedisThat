/** Drag handle between two panes. Calls onMove(pointerPosition) while dragging, onMove(null, delta) for arrow keys. */
export default function Splitter({ axis = 'x', onMove, label }) {
  const start = (e) => {
    e.preventDefault();
    const move = (ev) => onMove(axis === 'x' ? ev.clientX : ev.clientY);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove(`resizing-${axis}`);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    document.body.classList.add(`resizing-${axis}`);
  };
  const key = (e) => {
    const d = { ArrowLeft: -24, ArrowUp: -24, ArrowRight: 24, ArrowDown: 24 }[e.key];
    if (d) { e.preventDefault(); onMove(null, d); }
  };
  return (
    <div className={`splitter splitter-${axis}`} role="separator" aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={label} tabIndex={0} onPointerDown={start} onKeyDown={key} />
  );
}
