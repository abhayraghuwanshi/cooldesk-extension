import { createContext } from 'react';

// Only the extension new tab supplies this. Desktop and standalone widgets
// keep their existing theme and opaque-canvas behavior.
export const WidgetThemeContext = createContext(null);
