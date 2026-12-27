import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import {
  UpdateDailyBriefConfigInputSchema,
  UpdateKnowledgeSyncConfigInputSchema,
  UpdateNotificationPreferencesInputSchema,
} from "@sapbot/contracts";
import { updateKnowledgeSyncGovernanceConfig } from "./services/knowledge-sync.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

it("keeps omitted settings on partial brief, notification and knowledge sync updates across restarts", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "settings-patch-"));
  const file = path.join(dir, "host.db");
  let db = new SapBotDatabase(file);
  try {
    const original = db.dailyBriefs.updateConfig({
      enabled: true,
      hour: 17,
      timezone: "Asia/Jakarta",
      language: "en",
      requireDailyProof: true,
      deliverToInbox: false,
      includeKanbanSummary: false,
      deliverToBridgeIds: ["ops"],
    });
    db.dailyBriefs.updateConfig(
      UpdateDailyBriefConfigInputSchema.parse({ briefMode: "delta", lastScheduledDateKey: "ignored" }),
    );
    const prefs = db.notifications.updatePreferences({
      pushEnabled: false,
      dndStartHour: 21,
      dndEndHour: 6,
      dndTimezone: "Asia/Jakarta",
      escalateApprovalMinutes: 45,
    });
    db.notifications.updatePreferences(UpdateNotificationPreferencesInputSchema.parse({ dndEnabled: true }));
    const wm = new WorkspaceManager(path.join(dir, "workspaces"));
    const notes = path.join(dir, "notes");
    const backup = path.join(dir, "backup");
    const sync = updateKnowledgeSyncGovernanceConfig(db, wm, {
      obsidianVaultPath: notes,
      conflictPolicy: "halt-sync",
      twoWaySyncEnabled: true,
    });
    updateKnowledgeSyncGovernanceConfig(
      db,
      wm,
      UpdateKnowledgeSyncConfigInputSchema.parse({ backupTargetPath: backup }),
    );
    db.close();
    db = new SapBotDatabase(file);
    assert.deepEqual(db.dailyBriefs.getConfig(), { ...original, briefMode: "delta" });
    assert.deepEqual(db.notifications.getPreferences(), { ...prefs, dndEnabled: true });
    const saved = db.getKnowledgeSyncConfig();
    assert.deepEqual(saved, { ...sync, backupTargetPath: backup, updatedAt: saved.updatedAt });
    for (const schema of [
      UpdateDailyBriefConfigInputSchema,
      UpdateNotificationPreferencesInputSchema,
      UpdateKnowledgeSyncConfigInputSchema,
    ])
      assert.deepEqual(schema.parse({}), {});
    const explicit = { pushEnabled: false, escalateApprovalMinutes: 0, escalateBridgeId: null };
    assert.deepEqual(UpdateNotificationPreferencesInputSchema.parse(explicit), explicit);
    assert.deepEqual(UpdateKnowledgeSyncConfigInputSchema.parse({ backupTargetPath: null }), {
      backupTargetPath: null,
    });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
