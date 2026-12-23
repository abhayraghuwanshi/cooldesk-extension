import { useEffect, useState } from 'react';

/** Under a chosen Glass look: why it is solid, when macOS is set to draw it so. */
export function GlassNote({ className }) {
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const check = () => import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('dock_glass_is_solid'))
      .then(value => { if (!cancelled) setSolid(!!value); })
      .catch(() => { });
    check();
    window.addEventListener('focus', check); // back from System Settings
    return () => { cancelled = true; window.removeEventListener('focus', check); };
  }, []);
  if (!solid) return null;
  return (
    <p className={className} role="note" style={{ margin: 0, fontSize: 11.5, lineHeight: 1.4, opacity: 0.75 }}>
      Glass looks solid because Reduce transparency is on in System Settings → Accessibility → Display.
    </p>
  );
}
