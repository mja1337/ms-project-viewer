/** Which files ?latest=1 will open. Manual Open file… still accepts XML and MPX. */
export const PLAN_EXTENSIONS = ['.mpp', '.mpt'];

const modifiedFmt = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

/** Local date and time of a file's lastModified. This is not a Project date. */
export function fmtModified(ms) {
  return modifiedFmt.format(ms);
}

/** True for a plan file sitting directly in the chosen folder. */
export function isPlanFile(name) {
  if (typeof name !== 'string' || name.startsWith('~$') || name.startsWith('.')) return false;
  const lower = name.toLowerCase();
  return PLAN_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * Newest plan first: lastModified descending, then name descending.
 * Lock files (`~$…`) and dotfiles are left out. Extra fields (such as `file`) are kept.
 */
export function pickNewest(files) {
  const candidates = (files ?? []).filter((f) => f && isPlanFile(f.name));
  candidates.sort((a, b) => {
    const byTime = b.lastModified - a.lastModified;
    if (byTime) return byTime;
    return b.name.localeCompare(a.name);
  });
  return candidates;
}

/** `otherCount` is how many plan files were not the one just opened. */
export function otherPlansSentence(otherCount) {
  if (otherCount === 1) return '1 other .mpp or .mpt file in this folder.';
  if (otherCount > 1) return `${otherCount} other .mpp or .mpt files in this folder.`;
  return 'No other .mpp or .mpt files in this folder.';
}
