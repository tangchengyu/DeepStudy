const { withSyncError } = require("../../../renderer/sync-ipc-result");

/**
 * Account sync channels. Errors travel as data, so their code and status reach the page.
 * @param {{
 *   ipcMain: Electron.IpcMain, desktopSyncService: object, syncCredentialStore: object,
 *   legacyBackupStore: object, turnstile: object, onLongTasksChanged: (tasks: object[]) => void,
 * }} options
 *   onLongTasksChanged runs after a backup or sync has replaced the stored long-term tasks.
 */
function registerSyncIpc({ ipcMain, desktopSyncService, syncCredentialStore, legacyBackupStore, turnstile, onLongTasksChanged }) {
  function handleSyncIpc(channel, handler) {
    ipcMain.handle(channel, withSyncError(handler));
  }

  handleSyncIpc("sync:config", (_event, input) => desktopSyncService.config(input));
  handleSyncIpc("sync:turnstile-verify", (event, input) => turnstile.verify(event.sender, input));
  handleSyncIpc("sync:turnstile-cancel", (event) => turnstile.cancel(event.sender));
  handleSyncIpc("sync:auth-register", (_event, input) => desktopSyncService.register(input));
  handleSyncIpc("sync:auth-sign-in", (_event, input) => desktopSyncService.signIn(input));
  handleSyncIpc("sync:auth-recover", (_event, input) => desktopSyncService.recover(input));
  handleSyncIpc("sync:auth-sign-out", () => desktopSyncService.signOut());
  handleSyncIpc("sync:session", () => desktopSyncService.session());
  handleSyncIpc("sync:unlock", () => syncCredentialStore.unlock());
  handleSyncIpc("sync:status", () => desktopSyncService.status());
  handleSyncIpc("sync:device-register", (_event, input, expected) => desktopSyncService.registerDevice(input, expected));
  handleSyncIpc("sync:snapshot-capture-long-tasks", () => legacyBackupStore.captureLongTasks());
  handleSyncIpc("sync:snapshot-verify-long-tasks", (_event, fingerprint) => legacyBackupStore.verifyLongTasks(fingerprint));
  handleSyncIpc("sync:import-preview", (_event, records) => desktopSyncService.previewImport(records));
  handleSyncIpc("sync:import-commit", (_event, input, expected) => desktopSyncService.commitImport(input, expected));
  handleSyncIpc("sync:import-progress", () => desktopSyncService.importProgress());
  handleSyncIpc("sync:import-progress-save", (_event, progress) => desktopSyncService.saveImportProgress(progress));
  handleSyncIpc("sync:push", (_event, mutations, expected) => desktopSyncService.push(mutations, expected));
  handleSyncIpc("sync:pull", (_event, input) => desktopSyncService.pull(input));
  handleSyncIpc("sync:pull-commit", (_event, input) => desktopSyncService.commitPull(input));
  handleSyncIpc("sync:outbox-state", (_event, expected) => desktopSyncService.outboxState(expected));
  handleSyncIpc("sync:outbox-queue", (_event, mutations, expected) => desktopSyncService.queueOutbox(mutations, expected));
  handleSyncIpc("sync:outbox-settle", (_event, results, expected) => desktopSyncService.settleOutbox(results, expected));
  handleSyncIpc("sync:records-remember", (_event, records, expected) => desktopSyncService.recordPulled(records, expected));
  handleSyncIpc("sync:enrollment-finish", (_event, records) => desktopSyncService.finishEnrollment(records));
  handleSyncIpc("sync:conflicts", (_event, expected) => desktopSyncService.conflicts(expected));
  handleSyncIpc("sync:conflict-status", (_event, conflictId, expected) => desktopSyncService.conflictStatus(conflictId, expected));
  handleSyncIpc("sync:conflict-reconcile", (_event, input, expected) => desktopSyncService.reconcileConflict(input, expected));
  handleSyncIpc("sync:conflict-resolve", (_event, conflictId, input, expected) => desktopSyncService.resolveConflict(conflictId, input, expected));
  handleSyncIpc("sync:timer-current", (_event, expected) => desktopSyncService.currentTimer(expected));
  handleSyncIpc("sync:timer-claim", (_event, input, expected) => desktopSyncService.claimTimer(input, expected));
  handleSyncIpc("sync:timer-release", (_event, input, expected) => desktopSyncService.releaseTimer(input, expected));
  handleSyncIpc("sync:backup-create", (_event, snapshot) => legacyBackupStore.createBackup(snapshot));
  handleSyncIpc("sync:backup-write-long-tasks", (_event, tasks, backupId, longTaskImageChunks) => {
    const result = legacyBackupStore.writeLongTasks(tasks, backupId, longTaskImageChunks);
    onLongTasksChanged(result);
    return result;
  });
  handleSyncIpc("sync:backup-read-long-tasks", () => legacyBackupStore.readLongTasks());
  handleSyncIpc("sync:backup-restore", (_event, backupId) => {
    const result = legacyBackupStore.restoreBackup(backupId);
    const tasks = legacyBackupStore.readLongTasks();
    onLongTasksChanged(tasks);
    return result;
  });
}

module.exports = { registerSyncIpc };
