import { AppMark } from '../../shared/components/AppMark';
import { faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';

export function SidebarToolPanel({ label, onClose, children, mark, actionsRef, className = '', hidden = false }) {
  return (
    <section className={`sidebar-tool-panel ${className}`} aria-label={label} hidden={hidden}>
      {onClose && <div className="sidebar-tool-panel-header">
        {mark && <h3 className="sidebar-tool-panel-title"><AppMark kind={mark} size={18} />{label}</h3>}
        {actionsRef && <div className="sidebar-notes-actions" ref={actionsRef} />}
        <button type="button" className="sidebar-tool-close" onClick={onClose}
          aria-label={`Close ${label}`} title={`Close ${label}`}>
          <FontAwesomeIcon icon={faXmark} />
        </button>
      </div>}
      {children}
    </section>
  );
}
