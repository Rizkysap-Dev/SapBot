import type {
  Agent,
  AgentGovernanceDraft,
  AgentGovernanceDraftSource,
  AgentMailItem,
  AttachmentRef,
  BrowserActionInput,
  Channel,
  ChannelMessage,
  CreateAgentInput,
  CreateChannelInput,
  CreateHostedSiteInput,
  CreateMcpServerInput,
  HostedSite,
  McpServer,
  MessageBlock,
  RoutineItem,
  SendAgentMailInput,
  SendChannelMessageInput,
  ServerSettings,
  UpdateAgentInput,
  UpdateChannelInput,
  UpdateMcpServerInput,
  UpdateRoutineInput,
  WorkflowRun,
  WsServerEvent,
} from "@sapbot/contracts";
import type { McpManager } from "../mcp/mcp-manager";
import type { ComputerUseController } from "../services/computer-use.js";
import type { ConnectorsManager } from "../services/connectors-manager.js";
import type { GoogleWorkspaceConnectorService } from "../services/google-workspace-connector.js";
import type { LinkedInConnectorService } from "../services/linkedin-connector.js";
import type { MacNodeHub, MacNodeTriggerOrigin } from "../services/mac-node-hub.js";
import type { LifecycleHookRegistry } from "../services/plugin-hooks.js";
import type { PublicFetchFn } from "../services/web-search-service.js";
import type { SapBotDatabase } from "../storage/database";
import type { WorkspaceManager } from "../workspace/workspace-manager";
import type { AgentDataDatabase } from "./agent-data-db";
import type { ShadowCheckpointManager } from "./checkpoint-manager.js";
import type { InteractionManager } from "./interaction-manager";
import type { ToolRisk } from "./tool-security";

export interface DelegationTrace {
  rootId: string;
  chain: string[];
}

export interface DelegateToAgentInput {
  fromAgentId: string;
  fromAgentName: string;
  targetAgent: string;
  taskPrompt: string;
  waitForCompletion?: boolean;
  timeoutMs?: number;
  worktreeIsolation?: boolean;
  delegationChain?: readonly string[];
  delegationRootId?: string;
  nonInteractive?: boolean;
  triggerOrigin?: MacNodeTriggerOrigin;
  signal?: AbortSignal;
}

export interface DelegateToAgentResult {
  ok: boolean;
  mode: "sync" | "async";
  targetAgentId: string;
  targetAgentName: string;
  targetAgentRole: string;
  threadId?: string;
  mailId?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  worktreeKept?: boolean;
  response: string;
  attachments?: AttachmentRef[];
  error?: string | null;
}

export interface ToolExecutionContext {
  agent: Agent;
  threadId: string;
  channelId?: string;
  messageId: string;
  runKey?: string;
  signal: AbortSignal;
  serverSettings: ServerSettings;
  nonInteractive?: boolean;
  triggerOrigin?: MacNodeTriggerOrigin;
  delegationChain?: readonly string[];
  delegationRootId?: string;
  emitBlock: (block: MessageBlock) => void;
  addAttachment: (attachment: AttachmentRef) => void;
}

export interface BuiltinTool {
  name: string;
  description: string;
  risk: ToolRisk;
  parameters: Record<string, unknown>;
  execute: (args: Record<string, unknown>, ctx: ToolExecutionContext) => Promise<string>;
}

export interface BuiltinToolDeps {
  db: SapBotDatabase;
  agentDataDb: AgentDataDatabase;
  workspaceManager: WorkspaceManager;
  mcpManager: McpManager;
  interactions: InteractionManager;
  hooks?: LifecycleHookRegistry;
  computerUse: ComputerUseController;
  macNodeHub?: MacNodeHub;
  checkpoints?: ShadowCheckpointManager;
  connectors?: ConnectorsManager;
  googleWorkspace?: GoogleWorkspaceConnectorService;
  linkedIn?: LinkedInConnectorService;
  webSearchFetchFn?: PublicFetchFn;
  webSearchLocalFetchFn?: typeof fetch;
  webSearchEnv?: Record<string, string | undefined>;
  hostMode?: "local" | "vps";
  getBrowserHandler: () =>
    | ((
        input: BrowserActionInput,
        agentId?: string,
        signal?: AbortSignal,
      ) => Promise<Record<string, unknown>>)
    | undefined;
  createAgent: (input: CreateAgentInput) => Agent;
  updateAgent: (input: UpdateAgentInput) => Agent | null;
  listGovernanceDrafts?: (agentId?: string) => AgentGovernanceDraft[];
  proposeGovernanceDraft?: (input: {
    agentId: string;
    proposedByAgentId?: string | null;
    proposedByAgentName: string;
    sourceTool: AgentGovernanceDraftSource;
    mandatePolicy: string;
    systemPromptLocked: boolean;
    systemPrompt?: string;
    nonInteractive?: boolean;
    triggerOrigin?: MacNodeTriggerOrigin;
  }) => AgentGovernanceDraft;
  sendChannelMessage: (input: SendChannelMessageInput) => Promise<ChannelMessage>;
  sendAgentMail: (input: SendAgentMailInput, options?: { trace?: DelegationTrace }) => Promise<AgentMailItem>;
  delegateToAgent?: (input: DelegateToAgentInput) => Promise<DelegateToAgentResult>;
  runWorkflow: (workflowId: string, input: string) => Promise<WorkflowRun>;
  runRoutineNow: (routineId: string) => Promise<RoutineItem | null>;
  updateRoutine?: (input: UpdateRoutineInput) => RoutineItem;
  toggleRoutine?: (id: string, enabled: boolean) => RoutineItem | null;
  deleteRoutine?: (id: string) => boolean;
  getServerSettings: () => ServerSettings;
  emitEvent?: (event: WsServerEvent) => void;
  createChannel?: (input: CreateChannelInput) => Channel;
  updateChannel?: (input: UpdateChannelInput) => Channel;
  listHostedSites?: () => HostedSite[];
  createHostedSite?: (input: CreateHostedSiteInput) => Promise<HostedSite>;
  replaceHostedSite?: (siteId: string, directoryPath: string) => Promise<HostedSite | null>;
  deleteHostedSite?: (siteId: string) => Promise<boolean>;
  createMcpServer?: (input: CreateMcpServerInput) => Promise<McpServer>;
  updateMcpServer?: (input: UpdateMcpServerInput) => Promise<McpServer | null>;
  toggleMcpServer?: (id: string, enabled: boolean) => Promise<McpServer | null>;
  probeMcpServer?: (id: string) => Promise<McpServer | null>;
  deleteMcpServer?: (id: string) => boolean;
}
