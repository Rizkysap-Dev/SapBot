import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  createChatAutoScrollState,
  handleScrollUpdate,
  handleUserScrollIntentUp,
  handleUserWheelUp,
  markProgrammaticSnap,
} from "../shared/chat-scroll-state.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

describe("Chat & Channel Scroll Stability (No Scroll-Fighting & No Sudden Jump-Up)", () => {
  it("1. immediately unpins on ANY upward wheel gesture even at distanceFromBottom=0 (eliminates bounce/fighting)", () => {
    const state = createChatAutoScrollState(true);
    markProgrammaticSnap(state, { scrollTop: 1200, scrollHeight: 2000, clientHeight: 800 }, 1000);
    assert.equal(state.pinnedToBottom, true);

    // User scrolls up by just -12px from the very bottom while streaming is active
    const wheelRes = handleUserWheelUp(state, -12, {
      scrollTop: 1200,
      scrollHeight: 2000,
      clientHeight: 800,
    });
    assert.equal(wheelRes.unpinned, true);
    assert.equal(wheelRes.shouldCancelScheduled, true);
    assert.equal(state.pinnedToBottom, false);

    // Resulting browser scroll event (now 12px above bottom — well inside old 140px trap!)
    // MUST stay unpinned and MUST NOT re-pin or snap back down
    const scrollRes = handleScrollUpdate(
      state,
      { scrollTop: 1188, scrollHeight: 2000, clientHeight: 800 },
      1016,
    );
    assert.equal(scrollRes.pinnedToBottom, false);
    assert.equal(scrollRes.shouldSnapToBottom, false);

    // Agent streams +240px of new tool output while user is reading slightly above bottom:
    // MUST stay unpinned and NEVER pull user down!
    const streamRes = handleScrollUpdate(
      state,
      { scrollTop: 1188, scrollHeight: 2240, clientHeight: 800 },
      1050,
    );
    assert.equal(streamRes.pinnedToBottom, false);
    assert.equal(streamRes.shouldSnapToBottom, false);
    assert.equal(streamRes.showScrollToBottom, true);
  });

  it("2. stays pinned without flashing 'Latest messages' when streaming/tool output grows scrollHeight or bottom bar shrinks clientHeight", () => {
    const state = createChatAutoScrollState(true);
    markProgrammaticSnap(state, { scrollTop: 1200, scrollHeight: 2000, clientHeight: 800 }, 1000);

    // Big tool output renders (+420px) before next RAF snap — distanceFromBottom temporarily 420px!
    const growthRes = handleScrollUpdate(
      state,
      { scrollTop: 1200, scrollHeight: 2420, clientHeight: 800 },
      1300,
    );
    assert.equal(growthRes.pinnedToBottom, true);
    assert.equal(growthRes.shouldSnapToBottom, true);
    assert.equal(growthRes.showScrollToBottom, false);

    // Next RAF snaps cleanly to bottom
    const nextTop = markProgrammaticSnap(
      state,
      { scrollTop: 1620, scrollHeight: 2420, clientHeight: 800 },
      1316,
    );
    assert.equal(nextTop, 1620);

    // Bottom active-processes bar mounts, shrinking clientHeight by 90px (800 -> 710)
    const shrinkRes = handleScrollUpdate(
      state,
      { scrollTop: 1620, scrollHeight: 2420, clientHeight: 710 },
      1600,
    );
    assert.equal(shrinkRes.pinnedToBottom, true);
    assert.equal(shrinkRes.shouldSnapToBottom, true);
    assert.equal(shrinkRes.showScrollToBottom, false);
  });

  it("respects a scrollbar drag even just after a programmatic snap", () => {
    const state = createChatAutoScrollState(true);
    markProgrammaticSnap(state, { scrollTop: 1200, scrollHeight: 2000, clientHeight: 800 }, 1000);
    const result = handleScrollUpdate(state, { scrollTop: 850, scrollHeight: 2000, clientHeight: 800 }, 1040);
    assert.equal(result.pinnedToBottom, false);
    assert.equal(result.shouldSnapToBottom, false);
  });
  it("3. unpins on scrollbar-thumb upward drag / keyboard ArrowUp and re-pins cleanly only when scrolling back to bottom", () => {
    const state = createChatAutoScrollState(true);
    markProgrammaticSnap(state, { scrollTop: 1200, scrollHeight: 2000, clientHeight: 800 }, 1000);

    // After programmatic guard window expires, user drags scrollbar thumb upward to 900
    const dragUp = handleScrollUpdate(state, { scrollTop: 900, scrollHeight: 2000, clientHeight: 800 }, 1500);
    assert.equal(dragUp.pinnedToBottom, false);
    assert.equal(dragUp.shouldCancelScheduled, true);
    assert.equal(dragUp.showScrollToBottom, true);

    // User scrolls partially down (still 100px away from bottom) -> remains unpinned
    const midDown = handleScrollUpdate(
      state,
      { scrollTop: 1100, scrollHeight: 2000, clientHeight: 800 },
      1600,
    );
    assert.equal(midDown.pinnedToBottom, false);
    assert.equal(midDown.showScrollToBottom, true);

    // User scrolls all the way down into bottom threshold (<= 24px) -> cleanly re-pins
    const backAtBottom = handleScrollUpdate(
      state,
      { scrollTop: 1185, scrollHeight: 2000, clientHeight: 800 },
      1700,
    );
    assert.equal(backAtBottom.pinnedToBottom, true);
    assert.equal(backAtBottom.showScrollToBottom, false);

    // Keyboard ArrowUp immediately unpins
    handleUserScrollIntentUp(state);
    assert.equal(state.pinnedToBottom, false);
  });

  it("4. wires overflowAnchor:none, ResizeObserver on both inner & viewport, stable message wrappers & wheel-up unpin across Chat, Channel & StepsDrawer", () => {
    const chatSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/chat/ChatWorkspaceView.tsx"),
      "utf8",
    );
    const channelSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/ChannelWorkspaceView.tsx"),
      "utf8",
    );
    const cardSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/chat/MessageCard.tsx"),
      "utf8",
    );

    for (const [label, src] of [
      ["ChatWorkspaceView", chatSrc],
      ["ChannelWorkspaceView", channelSrc],
      ["MessageCard", cardSrc],
    ] as const) {
      assert.ok(src.includes("handleUserWheelUp"), `${label} must wire handleUserWheelUp`);
      assert.ok(src.includes("handleScrollUpdate"), `${label} must wire handleScrollUpdate`);
      assert.ok(src.includes('overflowAnchor: "none"'), `${label} must set overflowAnchor: "none"`);
    }

    // Both Chat and Channel observe viewport AND inner content resizes
    assert.ok(chatSrc.includes("if (inner) observer.observe(inner);"));
    assert.ok(chatSrc.includes("if (scroller) observer.observe(scroller);"));
    assert.ok(channelSrc.includes("if (inner) observer.observe(inner);"));
    assert.ok(channelSrc.includes("if (scroller) observer.observe(scroller);"));

    // Neither Chat nor Channel conditionally unmounts/remounts wrapper <div> on sapbot-message-item
    assert.ok(
      !chatSrc.includes(
        'idx < visibleMessages.length - 6 ? (\n                          <div key={msg.id} className="sapbot-message-item">',
      ),
    );
    assert.ok(
      !channelSrc.includes(
        'idx < messages.length - 6 ? (\n          <div key={msg.id} className="sapbot-message-item">',
      ),
    );
  });
});
