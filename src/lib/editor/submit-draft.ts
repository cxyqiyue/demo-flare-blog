/** Clear only the exact draft that was submitted; a later edit belongs to the next save. */
export async function submitUnchangedDraft<T>(
  draft: T,
  submit: (draft: T) => Promise<boolean | undefined>,
  getCurrent: () => T,
  clear: () => void,
): Promise<boolean | undefined> {
  const submitted = JSON.stringify(draft);
  const result = await submit(draft);
  if (result !== false && JSON.stringify(getCurrent()) === submitted) {
    clear();
  }
  return result;
}
