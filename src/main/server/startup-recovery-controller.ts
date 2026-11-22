/** Gate automatic recovery until the host has completed required startup work. */
export function createStartupRecoveryController(startRecovery: () => void, deferred: boolean): () => void {
  let started = false;
  const resume = () => {
    if (started) return;
    started = true;
    startRecovery();
  };
  if (!deferred) setTimeout(resume, 0);
  return resume;
}
