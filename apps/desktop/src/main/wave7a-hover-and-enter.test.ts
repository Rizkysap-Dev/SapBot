import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { isSubmitShortcut } from "../shared/form-shortcuts.js";

function readRendererComponent(relPath: string): string {
  return readFileSync(path.resolve(import.meta.dirname, "../renderer/src/components", relPath), "utf8");
}

describe("Wave 7A: Bubble-scoped Hover & Enter-to-Submit Standardization", () => {
  it("scopes floating action hover tightly to message bubbles via group/msg in Chat and Channel views", () => {
    const messageCard = readRendererComponent("chat/MessageCard.tsx");
    const channelView = readRendererComponent("ChannelWorkspaceView.tsx");

    // Outer full-width rows must not use bare `group` that expands hover hit area across empty gutters
    assert.ok(messageCard.includes("group/msg"));
    assert.ok(messageCard.includes("group-hover/msg:opacity-100"));
    assert.ok(messageCard.includes("group-focus-within/msg:opacity-100"));
    assert.ok(!/data-testid="chat-message-user"[\s\S]{0,160}\bgroup\b(?!\/msg)/.test(messageCard));

    assert.ok(channelView.includes("group/msg"));
    assert.ok(channelView.includes("group-hover/msg:opacity-100"));
    assert.ok(channelView.includes("group-focus-within/msg:opacity-100"));
    assert.ok(
      channelView.includes(
        "group/msg relative inline-flex max-w-[min(100%,36rem)] min-w-0 flex-col items-end",
      ),
    );
    assert.ok(
      channelView.includes(
        "group/msg relative inline-flex w-fit max-w-[min(100%,42rem)] min-w-0 flex-col items-start",
      ),
    );
    assert.ok(
      messageCard.includes("group/msg relative inline-flex max-w-[min(100%,78%)] min-w-0 flex-col items-end"),
    );
    assert.ok(
      messageCard.includes(
        "group/msg relative inline-flex w-fit max-w-[min(100%,48rem)] min-w-0 flex-col items-start",
      ),
    );
  });

  it("isSubmitShortcut triggers only on Cmd+Enter or Ctrl+Enter outside IME composition", () => {
    assert.equal(
      isSubmitShortcut({ key: "Enter", metaKey: true, ctrlKey: false, nativeEvent: { isComposing: false } }),
      true,
    );
    assert.equal(
      isSubmitShortcut({ key: "Enter", metaKey: false, ctrlKey: true, nativeEvent: { isComposing: false } }),
      true,
    );
    assert.equal(
      isSubmitShortcut({ key: "Enter", metaKey: false, ctrlKey: false, nativeEvent: { isComposing: false } }),
      false,
    );
    assert.equal(
      isSubmitShortcut({ key: "Enter", metaKey: true, ctrlKey: false, nativeEvent: { isComposing: true } }),
      false,
    );
    assert.equal(
      isSubmitShortcut({ key: "Escape", metaKey: true, ctrlKey: false, nativeEvent: { isComposing: false } }),
      false,
    );
  });

  it("wires native form onSubmit and submit buttons across key modals, interaction cards, and settings", () => {
    const componentsWithForms = [
      "InteractionCards.tsx",
      "ProvidersModal.tsx",
      "ServerSwitcherModal.tsx",
      "settings/server/ProviderDetailPanel.tsx",
      "FirstRunFlow.tsx",
      "SkillStudioModal.tsx",
      "GovernanceDraftReviewModal.tsx",
      "settings/server/ConnectorsAndBrowserSection.tsx",
      "VaultSettingsSection.tsx",
      "AgentModal.tsx",
    ];

    for (const relPath of componentsWithForms) {
      const source = readRendererComponent(relPath);
      assert.ok(source.includes("<form"), `${relPath} should render a <form>`);
      assert.ok(source.includes('type="submit"'), `${relPath} should have a type="submit" button`);
    }

    const interactionCards = readRendererComponent("InteractionCards.tsx");
    const skillStudio = readRendererComponent("SkillStudioModal.tsx");
    const firstRun = readRendererComponent("FirstRunFlow.tsx");
    const expandableEditor = readRendererComponent("ExpandablePromptEditor.tsx");

    assert.ok(interactionCards.includes("isSubmitShortcut(e)"));
    assert.ok(skillStudio.includes("isSubmitShortcut(e)"));
    assert.ok(firstRun.includes('form="firstrun-step-form"'));
    assert.ok(firstRun.includes("isSubmitShortcut(e)") || firstRun.includes("submitFormOnModEnter"));
    assert.ok(expandableEditor.includes("isSubmitShortcut(e)"));
  });
});
