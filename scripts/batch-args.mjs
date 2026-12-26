/**
 * Splits a list of command-line arguments into batches that each stay within a
 * character budget.
 *
 * Windows builds one string from an argument list and `CreateProcess` refuses it
 * past 32,767 characters: the spawn fails with ENAMETOOLONG before the program
 * starts. The length grows with the number of arguments, so a list that fits
 * today stops working as it grows — which is what `npm test` ran into once test/
 * held ~550 files.
 *
 * `overhead` is the length of the executable and the fixed arguments that every
 * batch carries; each item counts for its own length plus three characters for
 * the separating space and the quotes a shell or CreateProcess may add. Order is
 * preserved, so a failure is still reported in the same order on every run, and
 * an item longer than the budget on its own is kept rather than dropped: a spawn
 * that may fail beats a run that silently leaves tests out.
 */
export function batchByLength(items, budget, overhead = 0) {
  const batches = [];
  let batch = [];
  let length = overhead;

  for (const item of items) {
    const cost = item.length + 3;
    if (batch.length > 0 && length + cost > budget) {
      batches.push(batch);
      batch = [];
      length = overhead;
    }
    batch.push(item);
    length += cost;
  }
  if (batch.length > 0) batches.push(batch);

  return batches;
}
