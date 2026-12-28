import type { Agent } from "@sapbot/contracts";

export function remoteRecipient<T extends Pick<Agent, "id" | "hidden" | "name">>(
  agents: T[],
  active: string | null,
  chief: string | null,
) {
  return (
    agents.find((agent) => agent.id === active) ??
    agents.find((agent) => agent.id === chief) ??
    agents.find((agent) => !agent.hidden && agent.name.toLowerCase() === "chief")
  );
}

export function remoteInstruction(target: "VPS" | "Mac", text: string) {
  return `[Remote Target: ${target}] ${text.trim()}`;
}
