let restoreInProgress = false;

export function isBackupRestoreActive(): boolean {
  return restoreInProgress;
}

export function tryBeginBackupRestore(): boolean {
  if (restoreInProgress) return false;
  restoreInProgress = true;
  return true;
}

export function endBackupRestore(): void {
  restoreInProgress = false;
}
