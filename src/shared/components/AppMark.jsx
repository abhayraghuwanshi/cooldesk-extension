import { LINE, MARKS, PAPER, SHEET } from './appMarks';
import { KazeTile } from '#browser/tile';

import newtab from './stationery/newtab.png';
import server from './stationery/server.png';
import note from './stationery/note.png';
import shell from './stationery/shell.png';
import folder from './stationery/folder.png';
import history from './stationery/history.png';
import utilities from './stationery/utilities.png';
import settings from './stationery/settings.png';
import mcp from './stationery/mcp.png';
import workspace from './stationery/workspace.png';

const STATIONERY = { newtab, server, note, shell, folder, history, utilities, settings, mcp, workspace };

// Kaze Browser draws its own family instead: coloured tiles like its app icon.
const KAZE = import.meta.env.VITE_STANDALONE_SURFACE === 'browser';

/**
 * @param kind  browse | note | shell | folder | downloads | clipboard |
 *              workspace | activity | search | settings | server
 * @param size  px (the lines thicken as it shrinks, so they still read)
 * @param glyph Kaze Browser: the app's symbol alone, no tile (favicon-sized
 *              places such as the tab strip)
 */
export function AppMark({ kind = 'browse', size = 24, className = '', title, glyph = false }) {
  const src = STATIONERY[kind];
  if (src) {
    return (
      <img
        className={`app-mark ${className}`}
        src={src}
        width={size}
        height={size}
        alt={title || ''}
        draggable={false}
        style={{ flex: 'none' }}
      />
    );
  }
  if (KAZE) return <KazeTile kind={kind} size={size} className={className} title={title} glyph={glyph} />;
  const m = MARKS[kind] || MARKS.browse;
  const line = size <= 18 ? 6 : size <= 26 ? 4.6 : 3.4;
  return (
    <svg
      className={`app-mark ${className}`}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      style={{ flex: 'none', overflow: 'visible' }}
    >
      <path d={m.body} fill={PAPER} fillRule="evenodd" />
      {m.panel && <path d={m.panel} fill={SHEET} />}
      {m.detail && size > 14 && (
        <path d={m.detail} fill="none" stroke={LINE} strokeWidth={line} strokeLinecap="round" strokeLinejoin="round" />
      )}
      <path d={m.mark} fill={m.color} />
      {m.lettering && <path d={m.lettering} fill="#382126" fillRule="evenodd" />}
    </svg>
  );
}
