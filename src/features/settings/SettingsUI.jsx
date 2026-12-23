// Settings' building blocks (settings.css): section titles, cards, rows,
// switches and small buttons. Shared by Settings and pages that look like it
// (the browser's MCP page).

// Plain, quiet section titles (no description line: rows explain themselves,
// with their hint on hover).
export const SectionHeader = ({ title }) => (title ? <h3 className="st-section-title">{title}</h3> : null);

// A switch (neutral track, light thumb), not a checkbox. `accentColor` is
// accepted and ignored: on is the same everywhere.
// eslint-disable-next-line no-unused-vars
export const Toggle = ({ checked, onChange, accentColor, label }) => (
  <button type="button" role="switch" aria-checked={!!checked} aria-label={label}
    className={`st-switch${checked ? ' is-on' : ''}`} onClick={() => onChange(!checked)}>
    <span className="st-switch-thumb" aria-hidden="true" />
  </button>
);


export const Card = ({ children }) => <div className="st-card">{children}</div>;

// `hint` shows on hover (title); `keepHint` keeps it on screen, for rows whose
// hint is live status (sync, version, recording a shortcut). A row: label
// (13/500) with its hint muted under it, the control at the end. 44px at
// least; hairlines between rows come from the card.
// eslint-disable-next-line no-unused-vars
export const SettingRow = ({ label, hint, keepHint, right, onClick, last, style }) => (
  <div className={`settings-row st-row${onClick ? ' is-clickable' : ''}`} onClick={onClick} style={style}>
    <div className="settings-row-text st-row-text">
      <div className="st-row-label">{label}</div>
      {hint && <div className="st-row-hint">{hint}</div>}
    </div>
    {right && <div className="settings-row-actions st-row-control" onClick={e => e.stopPropagation()}>{right}</div>}
  </div>
);

export const SmallBtn = ({ children, onClick, disabled, accent }) => (
  <button type="button" className={`st-btn${accent ? ' is-primary' : ''}`} onClick={onClick} disabled={disabled}>
    {children}
  </button>
);
