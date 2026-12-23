/**
 * The db functions report a failure as `{ success: false, error }` instead of
 * throwing (withErrorHandling), so a bare `.catch()` never sees it and a save
 * that failed looks like one that worked. `saveNote(n).then(savedOrThrow)`
 * turns it into a rejection.
 */
export function savedOrThrow(result) {
  if (result?.success === false) {
    throw new Error(result.error?.message || 'Could not save');
  }
  return result;
}
