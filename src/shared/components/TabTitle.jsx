import { faArrowLeft, faArrowRight, faTableCellsLarge, faWindowMaximize, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';

// Static title for app tabs. Search belongs in the workspace Spotlight.
export function TabTitle({ leading, icon, label, sub, title }) {
  return (
    <div className={`bp-address ft-address is-static${leading ? ' has-app-grip' : ''}`} title={title}>
      {leading || icon}
      <span className="bp-address-display">
        <span className="bp-host">{label}</span>
        {sub && <span className="bp-path ft-dir">{sub}</span>}
      </span>
    </div>
  );
}
export function TabControls({ onBack, backTitle = 'Back', onForward, canvasMode, onToggleView, onClose }) {
  const layoutLabel = canvasMode ? 'Single view' : 'Multi view';

  return (
    <>
      <div className="bp-capsule">
        <button type="button" className="bp-btn" onClick={onBack} disabled={!onBack} title={backTitle} aria-label="Back">
          <FontAwesomeIcon icon={faArrowLeft} />
        </button>
        <button type="button" className="bp-btn" onClick={onForward} disabled={!onForward} title="Forward" aria-label="Forward">
          <FontAwesomeIcon icon={faArrowRight} />
        </button>
      </div>
      <button type="button" className="bp-btn" onClick={onToggleView} title={layoutLabel} aria-label={layoutLabel}>
        <FontAwesomeIcon icon={canvasMode ? faWindowMaximize : faTableCellsLarge} />
      </button>
      <button type="button" className="bp-btn" onClick={onClose} title="Close tab" aria-label="Close tab">
        <FontAwesomeIcon icon={faXmark} />
      </button>
    </>
  );
}
