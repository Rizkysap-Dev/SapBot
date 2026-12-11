import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { isLoopbackHttpUrl, resolveMobileOAuthRedirectUri } from "../utils/oauthRedirect";

describe("Wave 8 Phase 3 — Mobile iOS Parity & VPS OAuth Redirect", () => {
  it("translates empty or loopback redirect URIs to the paired VPS public callback URL", () => {
    expect(isLoopbackHttpUrl("http://127.0.0.1:43820/oauth/callback")).toBe(true);
    expect(isLoopbackHttpUrl("https://sapbot-aws.example.com")).toBe(false);

    expect(
      resolveMobileOAuthRedirectUri({
        providedRedirectUri: "http://127.0.0.1:43820/oauth/callback",
        serverBaseUrl: "https://sapbot-aws.example.com/",
        callbackPath: "/api/connectors/oauth/callback",
      }),
    ).toBe("https://sapbot-aws.example.com/api/connectors/oauth/callback");

    expect(
      resolveMobileOAuthRedirectUri({
        providedRedirectUri: undefined,
        serverBaseUrl: "https://sapbot-aws.example.com",
        callbackPath: "/api/mcp/oauth/callback",
      }),
    ).toBe("https://sapbot-aws.example.com/api/mcp/oauth/callback");

    expect(
      resolveMobileOAuthRedirectUri({
        providedRedirectUri: "https://custom-redirect.example.com/cb",
        serverBaseUrl: "https://sapbot-aws.example.com",
        callbackPath: "/api/connectors/oauth/callback",
      }),
    ).toBe("https://custom-redirect.example.com/cb");

    expect(
      resolveMobileOAuthRedirectUri({
        providedRedirectUri: "http://127.0.0.1:43820/oauth/callback",
        serverBaseUrl: "http://127.0.0.1:43110",
        callbackPath: "/api/connectors/oauth/callback",
      }),
    ).toBe("http://127.0.0.1:43820/oauth/callback");
  });

  it("wires Channel interactions, Voice HUD cards, permission.blocked & governanceDrafts on Mobile", () => {
    const mobileRoot = path.resolve(import.meta.dirname, "..", "..");
    const hostCtx = readFileSync(path.join(mobileRoot, "src", "context", "HostContext.tsx"), "utf8");
    const channelsView = readFileSync(
      path.join(mobileRoot, "src", "components", "agents", "ChannelsTabView.tsx"),
      "utf8",
    );
    const voiceHud = readFileSync(
      path.join(mobileRoot, "src", "components", "MobileVoiceHudModal.tsx"),
      "utf8",
    );
    const mobileShell = readFileSync(path.join(mobileRoot, "src", "components", "MobileShell.tsx"), "utf8");
    const agentsScreen = readFileSync(path.join(mobileRoot, "app", "agents.tsx"), "utf8");

    expect(hostCtx).toContain('event.type === "permission.blocked"');
    expect(hostCtx).toContain('event.type === "governance.draft.updated"');
    expect(hostCtx).toContain("resolveGovernanceDraft");

    expect(channelsView).toContain("<MobileInteractionCard");
    expect(channelsView).toContain("req.channelId === item.id");

    expect(voiceHud).toContain("<MobileInteractionCard");
    expect(voiceHud).toContain("pendingInteractions");

    expect(mobileShell).toContain("firstPending.channelId");

    expect(agentsScreen).toContain("blockedPermissionNotices");
    expect(agentsScreen).toContain("governanceDrafts");
    expect(agentsScreen).not.toContain("pendingInteractions.slice(0, 2)");
  });
});
