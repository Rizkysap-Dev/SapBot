export interface FlowchartNode {
  id: string;
  label: string;
}

export interface FlowchartEdge {
  from: string;
  to: string;
  label?: string;
}

export interface SequenceMessage {
  from: string;
  to: string;
  label: string;
  dashed: boolean;
}

export type ParsedMermaidDiagram =
  | {
      kind: "flowchart";
      direction: "TD" | "LR";
      nodes: FlowchartNode[];
      edges: FlowchartEdge[];
    }
  | {
      kind: "sequence";
      participants: string[];
      messages: SequenceMessage[];
    }
  | { kind: "unsupported" };

function cleanNodeLabel(rawId: string, rawBracket?: string): { id: string; label: string } {
  const id = rawId.trim();
  const inner = rawBracket?.trim();
  if (!inner) return { id, label: id };
  const stripped = inner
    .replace(/^(\[\[|\(\(|\{\{|\[\(|\(\[|\[|\(|\{|<)/, "")
    .replace(/(\]\]|\)\)|\}\}|\]\)|\)\]|\]|\)|\}|>)$/, "")
    .replace(/^["']|["']$/g, "")
    .trim();
  return { id, label: stripped || id };
}

export function parseMermaidDiagram(code: string): ParsedMermaidDiagram {
  const lines = code
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("%%"));
  if (lines.length === 0) return { kind: "unsupported" };

  const header = lines[0]?.toLowerCase() ?? "";
  if (header.startsWith("sequencediagram")) {
    const participants: string[] = [];
    const messages: SequenceMessage[] = [];
    const ensureParticipant = (p: string) => {
      const name = p.trim();
      if (name && !participants.includes(name)) participants.push(name);
      return name;
    };
    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      const pMatch = line.match(
        /^(?:participant|actor)\s+([A-Za-z0-9_.]+(?:-[A-Za-z0-9_.]+)*)(?:\s+as\s+(.+))?$/i,
      );
      if (pMatch?.[1]) {
        ensureParticipant(pMatch[1]);
        continue;
      }
      const msgMatch = line.match(
        /^([A-Za-z0-9_.]+(?:-[A-Za-z0-9_.]+)*)\s*(-->>|->>|-->|->)\s*([A-Za-z0-9_.]+(?:-[A-Za-z0-9_.]+)*)\s*:\s*(.+)$/,
      );
      if (msgMatch?.[1] && msgMatch[2] && msgMatch[3] && msgMatch[4]) {
        const from = ensureParticipant(msgMatch[1]);
        const to = ensureParticipant(msgMatch[3]);
        messages.push({
          from,
          to,
          label: msgMatch[4].trim(),
          dashed: msgMatch[2].startsWith("--"),
        });
      }
    }
    if (participants.length === 0 || messages.length === 0) {
      return { kind: "unsupported" };
    }
    return { kind: "sequence", participants, messages };
  }

  const flowHeader = header.match(/^(?:flowchart|graph)\s+(td|tb|lr|rl|bt)?/i);
  if (!flowHeader) return { kind: "unsupported" };

  const dirToken = (flowHeader[1] ?? "td").toLowerCase();
  const direction: "TD" | "LR" = dirToken === "lr" || dirToken === "rl" ? "LR" : "TD";

  const nodeMap = new Map<string, FlowchartNode>();
  const edges: FlowchartEdge[] = [];

  const registerNode = (token: string): string => {
    const m = token.trim().match(/^([A-Za-z0-9_.-]+)\s*([[({<].*[\])}>])?$/);
    if (!m?.[1]) {
      const id = token.trim().replace(/[^A-Za-z0-9_.-]/g, "") || `n${nodeMap.size}`;
      if (!nodeMap.has(id)) nodeMap.set(id, { id, label: token.trim() });
      return id;
    }
    const cleaned = cleanNodeLabel(m[1], m[2]);
    const existing = nodeMap.get(cleaned.id);
    if (!existing || (existing.label === existing.id && cleaned.label !== cleaned.id)) {
      nodeMap.set(cleaned.id, cleaned);
    }
    return cleaned.id;
  };

  for (let i = 1; i < lines.length; i += 1) {
    const line = (lines[i] ?? "").replace(/;\s*$/, "");
    if (!line || /^(?:subgraph|end|classdef|class|style|linkstyle|click)\b/i.test(line)) {
      continue;
    }
    const edgeMatch = line.match(/^(.+?)\s*(?:--+>?|==+>?|-\.+->?)(?:\|([^|]+)\|)?\s*(.+)$/);
    if (edgeMatch?.[1] && edgeMatch[3]) {
      const from = registerNode(edgeMatch[1]);
      const to = registerNode(edgeMatch[3]);
      edges.push({
        from,
        to,
        label: edgeMatch[2]?.trim(),
      });
    } else if (/^[A-Za-z0-9_.-]+(?:\s*[[({].*[\])}])?$/.test(line)) {
      registerNode(line);
    }
  }

  const nodes = [...nodeMap.values()];
  if (nodes.length === 0) return { kind: "unsupported" };
  return { kind: "flowchart", direction, nodes, edges };
}
