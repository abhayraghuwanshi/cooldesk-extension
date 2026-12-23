// Stand-in for src/browser/entry/paneGuard.js in builds without the browser:
// there are no pages to budget memory for.
export const pageBudgetOf = () => 0;
export const isSystemMemoryLow = () => false;
