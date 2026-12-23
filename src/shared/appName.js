// The product name shown in shared UI. The same screens ship as the free
// CoolDesk app and as Kaze Browser (the `browser` standalone build), so text
// that names the app reads it from here.
export const APP_NAME = import.meta.env.VITE_STANDALONE_SURFACE === 'browser' ? 'Kaze Browser' : 'CoolDesk';
