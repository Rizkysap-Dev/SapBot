import assert from "node:assert/strict";
import { it } from "node:test";
import type { Message, ProviderAvailability } from "@sapbot/contracts";
import { describeChatFailure, originalPrompt, providerGuidance } from "../shared/chat-recovery.js";

const en = (text: string) => text;
it("distinguishes saved configuration, local availability and installed models", () => {
  const provider = {
    configured: true,
    available: false,
    displayName: "Ollama",
    detectedModels: [],
  } as unknown as ProviderAvailability;
  assert.match(providerGuidance(provider, "ollama", "local", en) ?? "", /ollama serve/);
  provider.available = true;
  assert.match(providerGuidance(provider, "ollama", "local", en) ?? "", /Load local/);
  provider.detectedModels = ["local:latest"];
  assert.equal(providerGuidance(provider, "ollama", "local", en), null);
  assert.match(
    providerGuidance({ ...provider, available: false }, "custom", "model", en) ?? "",
    /connection/,
  );
});

it("offers distinct recovery steps without rendering provider payloads", () => {
  const limited = describeChatFailure(
    '{"retry_after":12,"detail":"private text"} [http/429/rate_limit]',
    false,
    en,
  );
  assert.equal(limited.seconds, 12);
  assert.equal(limited.reference, "http/429/rate_limit");
  assert.doesNotMatch(JSON.stringify(limited), /private text/);
  assert.match(describeChatFailure("401", false, en).summary, /Sign in/);
  assert.match(describeChatFailure("ECONNREFUSED", false, en).summary, /network/);
  assert.match(describeChatFailure(null, true, en).summary, /completed work/);
  assert.equal(describeChatFailure("429 Retry-After: 1800ms", false, en).seconds, 2);
});

it("retries only the linked prompt in the original thread and rejects stale targets", () => {
  const first = { id: "first", agentId: "a", threadId: "one", role: "user", content: "first" } as Message;
  const later = { ...first, id: "later", content: "later" };
  const target: Message = { ...first, id: "reply", role: "assistant", replyToMessageId: first.id };
  assert.equal(originalPrompt([first, later, target], target), first);
  assert.equal(originalPrompt([later, target], target), undefined);
  assert.equal(originalPrompt([first, later], target), undefined);
  assert.equal(originalPrompt([{ ...first, threadId: "other" }, target], target), undefined);
});
