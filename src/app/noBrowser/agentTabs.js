// Stand-in for src/browser/entry/agentTabs.js in builds without the browser.
const NONE = { ids: new Set(), activity: {}, working: new Set(), allow: () => {} };
export const useAgentTabs = () => NONE;
