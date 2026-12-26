import { z } from "zod";

export const PROVIDER_IDS = [
  "claude",
  "codex",
  "grok",
  "opencode",
  "antigravity",
  "gemini",
  "cursor",
  "cline",
  "kimi",
  "devin",
  "copilot",
  "mistral",
  "pi",
  "muse",
  "inception",
  "deepseek",
  "openrouter",
  "hermes",
  "acp",
  "anthropic",
  "openai",
  "ollama",
  "lmstudio",
] as const;

export const ProviderIdSchema = z.enum(PROVIDER_IDS);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const AnyProviderIdSchema = z.string().trim().min(1).max(120);
export type AnyProviderId = z.infer<typeof AnyProviderIdSchema>;

export function isBuiltinProviderId(id: string): id is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(id);
}

export function getProviderDescriptor(id: string): ProviderDescriptor | undefined {
  return isBuiltinProviderId(id) ? PROVIDER_CATALOG[id] : undefined;
}

export type ProviderTransport = "cli" | "acp" | "openai-api" | "anthropic-api";

export type ProviderAuthType = "subscription-or-key" | "subscription" | "api-key" | "local" | "custom";

export type ProviderReasoningLevel =
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "ultra";

export interface ProviderModelOption {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly defaultReasoningEffort?: ProviderReasoningLevel;
  readonly supportedReasoningEfforts?: readonly ProviderReasoningLevel[];
  readonly fastModeSupported?: boolean;
  readonly ultrafastSupported?: boolean;
  readonly free?: boolean;
  readonly legacy?: boolean;
  readonly isNew?: boolean;
}

export interface ProviderDescriptor {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly cliName: string;
  readonly onboardingDescription: string;
  readonly signInMessage: string;
  readonly transport: ProviderTransport;
  readonly authType: ProviderAuthType;
  readonly subscriptionLabel: string | null;
  readonly loginCommand: string | null;
  readonly logoutCommand: string | null;
  readonly installCommand: string | null;
  readonly cliBinary: string | null;
  readonly acpArgs: readonly string[];
  readonly defaultModel: string;
  readonly models: readonly ProviderModelOption[];
  readonly description: string;
  readonly supportsResume: boolean;
  readonly requiresApiKey: boolean;
  readonly supportsCustomBaseUrl: boolean;
  readonly defaultBaseUrl: string | null;
  readonly envKeyName: string | null;
  readonly pickerOrder: number;
  readonly reportsUsage: boolean;
  readonly steer: "native" | "deferred";
  readonly skillFolders: readonly string[];
  readonly workspaceInstructionFiles: readonly string[];
}

export const PROVIDER_CATALOG: Record<ProviderId, ProviderDescriptor> = {
  claude: {
    id: "claude",
    displayName: "Claude",
    cliName: "Claude Code",
    onboardingDescription: "Claude Pro / Max subscription or API key",
    signInMessage: "Connect Claude Pro/Max subscription or add ANTHROPIC_API_KEY.",
    transport: "cli",
    authType: "subscription-or-key",
    subscriptionLabel: "Claude Pro / Max / Team",
    loginCommand: "claude auth login --claudeai",
    logoutCommand: "claude auth logout",
    installCommand: "npm install -g @anthropic-ai/claude-code",
    cliBinary: "claude",
    acpArgs: [],
    defaultModel: "claude-sonnet-5-5",
    models: [
      {
        id: "claude-opus-5-5",
        name: "Claude Opus 5.5",
        description: "Most capable frontier model for complex multi-step engineering",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
        fastModeSupported: true,
      },
      {
        id: "claude-sonnet-5-5",
        name: "Claude Sonnet 5.5",
        description: "Latest balanced frontier speed and intelligence for everyday coding",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
        fastModeSupported: true,
      },
      {
        id: "claude-fable-5-2",
        name: "Claude Fable 5.2",
        description: "Latest high-context synthesis and long-horizon reasoning model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
        fastModeSupported: true,
      },
      {
        id: "claude-haiku-5-5",
        name: "Claude Haiku 5.5",
        description: "Fastest model for quick answers and lightweight edits",
        defaultReasoningEffort: "low",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "claude-sonnet-5",
        name: "Claude Sonnet 5",
        description: "Next-generation balanced intelligence and fast tool execution",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high", "max"],
        fastModeSupported: true,
      },
      {
        id: "claude-opus-5",
        name: "Claude Opus 5",
        description: "Deep analytical reasoning for complex tasks",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "max"],
        fastModeSupported: true,
      },
      {
        id: "claude-fable-5",
        name: "Claude Fable 5",
        description: "High-context synthesis, writing, and long-horizon reasoning",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "max"],
        fastModeSupported: true,
      },
      {
        id: "claude-sonnet-4-6",
        name: "Claude Sonnet 4.6",
        description: "Previous-generation balanced coding model",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
        fastModeSupported: true,
        legacy: true,
      },
      {
        id: "claude-opus-4-6",
        name: "Claude Opus 4.6",
        description: "Previous-generation deep reasoning model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "max"],
        fastModeSupported: true,
        legacy: true,
      },
      {
        id: "claude-haiku-4-5",
        name: "Claude Haiku 4.5",
        description: "Fast, low-latency model for quick tasks",
        defaultReasoningEffort: "low",
        supportedReasoningEfforts: ["low", "medium", "high"],
        legacy: true,
      },
    ],
    description: "Anthropic Claude Code CLI with persistent sessions and full tool execution.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: true,
    defaultBaseUrl: null,
    envKeyName: "ANTHROPIC_API_KEY",
    pickerOrder: 0,
    reportsUsage: true,
    steer: "native",
    skillFolders: [".claude/skills", ".agents/skills"],
    workspaceInstructionFiles: ["CLAUDE.md", "AGENTS.md"],
  },
  codex: {
    id: "codex",
    displayName: "ChatGPT",
    cliName: "Codex CLI",
    onboardingDescription: "ChatGPT Plus / Pro subscription or OpenAI key",
    signInMessage: "Connect ChatGPT Plus/Pro subscription or add OPENAI_API_KEY.",
    transport: "cli",
    authType: "subscription-or-key",
    subscriptionLabel: "ChatGPT Plus / Pro / Team",
    loginCommand: "codex login",
    logoutCommand: "codex logout",
    installCommand: "npm install -g @openai/codex",
    cliBinary: "codex",
    acpArgs: [],
    defaultModel: "gpt-6-luna",
    models: [
      {
        id: "gpt-6-luna",
        name: "GPT-6 Luna",
        description: "Fast and affordable frontier model for everyday tasks",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
        fastModeSupported: true,
      },
      {
        id: "gpt-6.1-sol",
        name: "GPT-6.1 Sol",
        description: "Latest flagship frontier reasoning and coding model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
        fastModeSupported: true,
      },
      {
        id: "gpt-6-astra",
        name: "GPT-6 Astra",
        description: "Deep analytical frontier coding and architecture model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
        fastModeSupported: true,
      },
      {
        id: "gpt-5.6-terra",
        name: "GPT-5.6 Terra",
        description: "Balanced model for straightforward and deep work",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
        fastModeSupported: true,
      },
      {
        id: "gpt-5.6-luna",
        name: "GPT-5.6 Luna",
        description: "Fast and efficient agentic coding model",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
        fastModeSupported: true,
      },
      {
        id: "gpt-5.6-sol",
        name: "GPT-5.6 Sol",
        description: "Deep frontier reasoning for complex software engineering",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
        fastModeSupported: true,
      },
      {
        id: "gpt-5.4",
        name: "GPT-5.4",
        description: "Previous-generation OpenAI coding and reasoning model",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
        fastModeSupported: true,
        legacy: true,
      },
      {
        id: "gpt-5.4-mini",
        name: "GPT-5.4 Mini",
        description: "High-speed lightweight model for rapid iteration",
        defaultReasoningEffort: "low",
        supportedReasoningEfforts: ["low", "medium", "high"],
        legacy: true,
      },
      {
        id: "gpt-5.3-codex",
        name: "GPT-5.3 Codex",
        description: "Specialized software engineering model optimized for Codex CLI",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
        legacy: true,
      },
      {
        id: "o3",
        name: "OpenAI o3",
        description: "Deep analytical reasoning model for hard problems",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
        legacy: true,
      },
      {
        id: "o4-mini",
        name: "OpenAI o4-mini",
        description: "Fast STEM and coding reasoning model",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
        legacy: true,
      },
    ],
    description: "OpenAI Codex CLI with workspace execution and resumable threads.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: "OPENAI_API_KEY",
    pickerOrder: 1,
    reportsUsage: true,
    steer: "native",
    skillFolders: [".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  grok: {
    id: "grok",
    displayName: "Grok",
    cliName: "Grok CLI",
    onboardingDescription: "xAI API key or Grok CLI subscription",
    signInMessage: "Set your XAI_API_KEY (instant) or install Grok CLI to sign in with SuperGrok.",
    transport: "acp",
    authType: "subscription-or-key",
    subscriptionLabel: "SuperGrok / xAI Subscription",
    loginCommand: "grok --no-auto-update login",
    logoutCommand: "grok --no-auto-update logout",
    installCommand: "managed:xai-org/grok-cli",
    cliBinary: "grok",
    acpArgs: ["agent", "stdio"],
    defaultModel: "grok-4.7",
    models: [
      {
        id: "grok-4.7",
        name: "Grok 4.7",
        description: "xAI's latest frontier reasoning and coding model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
      },
      {
        id: "grok-4.6",
        name: "Grok 4.6",
        description: "Fast frontier coding and reasoning model",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
      },
      {
        id: "grok-code-fast-1",
        name: "Grok Code Fast 1",
        description: "High-speed agentic coding specialist",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
        fastModeSupported: true,
      },
      {
        id: "grok-4",
        name: "Grok 4",
        description: "Multimodal frontier reasoning model",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
        legacy: true,
      },
    ],
    description: "xAI Grok CLI over Agent Client Protocol.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: "XAI_API_KEY",
    pickerOrder: 2,
    reportsUsage: true,
    steer: "native",
    skillFolders: [".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  opencode: {
    id: "opencode",
    displayName: "OpenCode",
    cliName: "OpenCode CLI",
    onboardingDescription: "Free models built-in, no account needed",
    signInMessage:
      "Use built-in free models immediately without signing in, or add an optional OpenCode Go key.",
    transport: "cli",
    authType: "subscription-or-key",
    subscriptionLabel: "Free Built-In + OpenCode Go",
    loginCommand: null,
    logoutCommand: null,
    installCommand: "npm install -g opencode-ai",
    cliBinary: "opencode",
    acpArgs: ["acp"],
    defaultModel: "opencode/big-pickle",
    models: [
      {
        id: "opencode/big-pickle",
        name: "Big Pickle (Free)",
        description: "OpenCode flagship free agentic coding model",
        free: true,
      },
      {
        id: "opencode/beam-free",
        name: "Beam (Free)",
        description: "Fast free reasoning and coding model",
        free: true,
      },
      {
        id: "opencode/deepseek-v4.1-flash-free",
        name: "DeepSeek V4.1 Flash (Free)",
        description: "Fast free DeepSeek V4.1 coding and reasoning model",
        free: true,
      },
      {
        id: "opencode/flint-40b-free",
        name: "Flint 40B (Free)",
        description: "OpenCode free 40B agentic coding model",
        free: true,
      },
      {
        id: "opencode/hy4-flash-free",
        name: "HY4 Flash (Free)",
        description: "High-speed OpenCode free coding model",
        free: true,
      },
      {
        id: "opencode/iceman-free",
        name: "Iceman (Free)",
        description: "Free reasoning and engineering model on OpenCode",
        free: true,
      },
      {
        id: "opencode/longcat-2.5-free",
        name: "LongCat 2.5 (Free)",
        description: "Long-context free coding model on OpenCode",
        free: true,
      },
      {
        id: "opencode/mimo-v2.6-flash-free",
        name: "MiMo V2.6 Flash (Free)",
        description: "Fast free MiMo coding model on OpenCode",
        free: true,
      },
      {
        id: "opencode/grok-4.6-fast-free",
        name: "Grok 4.6 Fast (Free)",
        description: "Previous-generation Grok coding model on OpenCode free tier",
        free: true,
        legacy: true,
      },
      {
        id: "opencode/kimi-k2.5-free",
        name: "Kimi K2.5 (Free)",
        description: "Previous-generation Moonshot Kimi K2.5 coding model",
        free: true,
        legacy: true,
      },
      {
        id: "opencode/glm-5.3-flash-free",
        name: "GLM 5.3 Flash (Free)",
        description: "Previous-generation fast GLM free model",
        free: true,
        legacy: true,
      },
      {
        id: "opencode/glm-5.3-free",
        name: "GLM 5.3 (Free)",
        description: "Previous-generation balanced GLM free model",
        free: true,
        legacy: true,
      },
      {
        id: "opencode/qwen3.6-plus-free",
        name: "Qwen3.6 Plus (Free)",
        description: "Previous-generation Alibaba Qwen 3.6 Plus model",
        free: true,
        legacy: true,
      },
      {
        id: "opencode/minimax-m3.1-flash-free",
        name: "MiniMax M3.1 Flash (Free)",
        description: "Previous-generation MiniMax M3.1 Flash model",
        free: true,
        legacy: true,
      },
      {
        id: "opencode/minimax-m3.1-free",
        name: "MiniMax M3.1 (Free)",
        description: "Previous-generation MiniMax M3.1 reasoning model",
        free: true,
        legacy: true,
      },
      {
        id: "opencode/nemotron-3-super-free",
        name: "Nemotron 3 Super (Free)",
        description: "Previous-generation NVIDIA Nemotron 3 Super model",
        free: true,
        legacy: true,
      },
      {
        id: "opencode/trinity-large-preview-free",
        name: "Trinity Large Preview (Free)",
        description: "Previous experimental frontier preview model",
        free: true,
        legacy: true,
      },
      {
        id: "opencode/gpt-5-nano",
        name: "GPT 5 Nano (Free)",
        description: "Previous lightweight GPT-5 Nano model",
        free: true,
        legacy: true,
      },
    ],
    description: "OpenCode CLI supporting free built-in models and multi-provider routing.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: "OPENCODE_API_KEY",
    pickerOrder: 3,
    reportsUsage: true,
    steer: "native",
    skillFolders: [".opencode/skills", ".agents/skills", ".claude/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  antigravity: {
    id: "antigravity",
    displayName: "Antigravity",
    cliName: "Antigravity CLI",
    onboardingDescription: "Antigravity CLI (Google AI Pro/Ultra) or Gemini API Key",
    signInMessage:
      "Install Antigravity CLI (`antigravity`) directly on Mac or Linux VPS and sign in with Google OAuth, or set GEMINI_API_KEY.",
    transport: "acp",
    authType: "subscription-or-key",
    subscriptionLabel: "Google AI Pro / Ultra Plan",
    loginCommand: "antigravity acp --login",
    logoutCommand: null,
    installCommand: "managed:google-antigravity/antigravity-cli",
    cliBinary: "agy",
    acpArgs: ["acp"],
    defaultModel: "gemini-4-hydrogen-high",
    models: [
      {
        id: "gemini-4-neon-high",
        name: "Gemini 4 Neon (High)",
        description: "Fast frontier reasoning and multimodal coding model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
      },
      {
        id: "gemini-4-neon-xhigh",
        name: "Gemini 4 Neon (XHigh)",
        description: "Maximum-depth Gemini 4 Neon reasoning model",
        defaultReasoningEffort: "xhigh",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
      },
      {
        id: "gemini-4-hydrogen-high",
        name: "Gemini 4 Hydrogen (High)",
        description: "Google Antigravity flagship frontier reasoning and coding model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
      },
      {
        id: "gemini-4-hydrogen-xhigh",
        name: "Gemini 4 Hydrogen (XHigh)",
        description: "Maximum-depth Gemini 4 Hydrogen reasoning model",
        defaultReasoningEffort: "xhigh",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
      },
      {
        id: "gemini-4-argon-medium",
        name: "Gemini 4 Argon (Medium)",
        description: "Google AI Ultra balanced deep reasoning model",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "gemini-4-argon-high",
        name: "Gemini 4 Argon (High)",
        description: "Google AI Ultra deep reasoning model (High)",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "gemini-pro-orchestrator-neon",
        name: "Orchestrator (Neon)",
        description: "Antigravity multi-step orchestration model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["medium", "high"],
      },
      {
        id: "gemini-pro-orchestrator-g1-pro",
        name: "Orchestrator (Argon)",
        description: "Antigravity Argon multi-step orchestration model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["medium", "high"],
      },
      {
        id: "gemini-3.8-flash-high",
        name: "Gemini 3.8 Flash (High)",
        description: "High-speed next-gen multimodal coding model",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
        fastModeSupported: true,
      },
      {
        id: "claude-opus-5-5-high",
        name: "Claude Opus 5.5 (High)",
        description: "Anthropic Claude Opus 5.5 routed through Antigravity",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "claude-sonnet-5-5-high",
        name: "Claude Sonnet 5.5 (High)",
        description: "Anthropic Claude Sonnet 5.5 routed through Antigravity",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "gpt-oss-120b-medium",
        name: "GPT-OSS 120B (Medium)",
        description: "Open-weights 120B reasoning model on Antigravity",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["medium"],
      },
      {
        id: "gemini-3.1-pro",
        name: "Gemini 3.1 Pro",
        description: "Previous generation Gemini Pro model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "max"],
        legacy: true,
      },
      {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro",
        description: "1M-token context coding and deep thinking model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
        legacy: true,
      },
      {
        id: "gemini-2.5-flash",
        name: "Gemini 2.5 Flash",
        description: "Fast low-latency multimodal and agentic model",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
        fastModeSupported: true,
        legacy: true,
      },
    ],
    description: "Antigravity ACP CLI (`agy`) with Gemini 4, Claude, Orchestrator & OSS models.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: "GEMINI_API_KEY",
    pickerOrder: 4,
    reportsUsage: true,
    steer: "native",
    skillFolders: [".gemini/skills", ".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  gemini: {
    id: "gemini",
    displayName: "Gemini CLI",
    cliName: "Gemini CLI",
    onboardingDescription: "Google account OAuth or GEMINI_API_KEY",
    signInMessage: "Sign in with Google in Gemini CLI or set GEMINI_API_KEY.",
    transport: "acp",
    authType: "subscription-or-key",
    subscriptionLabel: "Google Account / Gemini Code Assist",
    loginCommand: "gemini",
    logoutCommand: null,
    installCommand: "npm install -g @google/gemini-cli",
    cliBinary: "gemini",
    acpArgs: ["--experimental-acp"],
    defaultModel: "gemini-2.5-pro",
    models: [
      {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro",
        description: "Deep thinking and 1M context coding model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "gemini-2.5-flash",
        name: "Gemini 2.5 Flash",
        description: "Fast low-latency multimodal model",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "gemini-3.1-pro",
        name: "Gemini 3.1 Pro",
        description: "Latest frontier Gemini Pro model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "gemini-2.5-flash-lite",
        name: "Gemini 2.5 Flash Lite",
        description: "Ultra-lightweight high-throughput model",
        defaultReasoningEffort: "low",
        supportedReasoningEfforts: ["low", "medium"],
        legacy: true,
      },
    ],
    description: "Google Gemini CLI over Agent Client Protocol.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: "GEMINI_API_KEY",
    pickerOrder: 5,
    reportsUsage: true,
    steer: "native",
    skillFolders: [".gemini/skills", ".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  cursor: {
    id: "cursor",
    displayName: "Cursor",
    cliName: "Cursor CLI",
    onboardingDescription: "Cursor Pro / Ultra plan or API key",
    signInMessage: "Sign in with your Cursor subscription (`cursor-agent login`) or set CURSOR_API_KEY.",
    transport: "acp",
    authType: "subscription-or-key",
    subscriptionLabel: "Cursor Pro / Business / Ultra",
    loginCommand: "cursor-agent login",
    logoutCommand: "cursor-agent logout",
    installCommand: "curl https://cursor.com/install -fsS | bash",
    cliBinary: "cursor-agent",
    acpArgs: ["acp"],
    defaultModel: "claude-4.6-sonnet",
    models: [
      {
        id: "claude-4.6-sonnet",
        name: "Claude 4.6 Sonnet (Cursor)",
        description: "Anthropic Claude Sonnet 4.6 via Cursor subscription",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "claude-4.6-opus",
        name: "Claude 4.6 Opus (Cursor)",
        description: "Anthropic Claude Opus 4.6 via Cursor subscription",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "max"],
      },
      {
        id: "gpt-5.4",
        name: "GPT-5.4 (Cursor)",
        description: "OpenAI GPT-5.4 via Cursor subscription",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "gemini-3.1-pro",
        name: "Gemini 3.1 Pro (Cursor)",
        description: "Google Gemini 3.1 Pro via Cursor subscription",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "grok-4.7",
        name: "Grok 4.7 (Cursor)",
        description: "xAI Grok 4.7 via Cursor subscription",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "cursor-fast",
        name: "Cursor Fast",
        description: "Ultra-fast Cursor inline and agentic edit model",
        fastModeSupported: true,
      },
    ],
    description: "Cursor CLI agent over ACP using your Cursor subscription.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: "CURSOR_API_KEY",
    pickerOrder: 6,
    reportsUsage: true,
    steer: "deferred",
    skillFolders: [".cursor/skills", ".claude/skills", ".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
  },
  cline: {
    id: "cline",
    displayName: "Cline",
    cliName: "Cline CLI",
    onboardingDescription: "Cline account or CLINE_API_KEY",
    signInMessage: "Sign in with Cline (`cline auth -p cline`) or set CLINE_API_KEY.",
    transport: "acp",
    authType: "subscription-or-key",
    subscriptionLabel: "Cline Account",
    loginCommand: "cline auth -p cline",
    logoutCommand: "cline auth logout",
    installCommand: "npm install -g cline",
    cliBinary: "cline",
    acpArgs: ["--acp"],
    defaultModel: "claude-sonnet-4-6",
    models: [
      {
        id: "claude-sonnet-4-6",
        name: "Claude Sonnet 4.6",
        description: "Anthropic Claude Sonnet 4.6 on Cline",
      },
      {
        id: "claude-opus-4-6",
        name: "Claude Opus 4.6",
        description: "Anthropic Claude Opus 4.6 on Cline",
      },
      {
        id: "gpt-5.4",
        name: "GPT-5.4",
        description: "OpenAI GPT-5.4 on Cline",
      },
      {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro",
        description: "Google Gemini 2.5 Pro on Cline",
      },
      {
        id: "deepseek-r1",
        name: "DeepSeek R1",
        description: "DeepSeek R1 reasoning model on Cline",
        free: true,
      },
    ],
    description: "Cline CLI over ACP.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: "CLINE_API_KEY",
    pickerOrder: 7,
    reportsUsage: false,
    steer: "deferred",
    skillFolders: [".cline/skills", ".clinerules/skills", ".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  kimi: {
    id: "kimi",
    displayName: "Kimi",
    cliName: "Kimi Code CLI",
    onboardingDescription: "Kimi Code subscription or Moonshot API key",
    signInMessage: "Sign in with Kimi (`kimi login`) to use Kimi Code.",
    transport: "acp",
    authType: "subscription-or-key",
    subscriptionLabel: "Kimi Code Account",
    loginCommand: "kimi login",
    logoutCommand: "kimi logout",
    installCommand: "uv tool install kimi-cli",
    cliBinary: "kimi",
    acpArgs: ["acp"],
    defaultModel: "kimi-k2.5",
    models: [
      {
        id: "kimi-k2.5",
        name: "Kimi K2.5",
        description: "Moonshot flagship agentic coding and reasoning model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "kimi-k2-thinking",
        name: "Kimi K2 Thinking",
        description: "Extended chain-of-thought reasoning specialist",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["medium", "high", "max"],
      },
      {
        id: "kimi-latest",
        name: "Kimi Latest",
        description: "Auto-updated latest Moonshot Kimi model",
      },
    ],
    description: "Moonshot Kimi Code CLI over ACP.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: "MOONSHOT_API_KEY",
    pickerOrder: 8,
    reportsUsage: true,
    steer: "deferred",
    skillFolders: [".kimi/skills", ".claude/skills", ".codex/skills", ".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  devin: {
    id: "devin",
    displayName: "Devin",
    cliName: "Devin CLI",
    onboardingDescription: "Cognition Devin subscription",
    signInMessage: "Sign in with Devin (`devin auth login`) to use Devin.",
    transport: "acp",
    authType: "subscription",
    subscriptionLabel: "Devin Plan",
    loginCommand: "devin auth login",
    logoutCommand: "devin auth logout",
    installCommand: "npm install -g @cognitionai/devin-cli",
    cliBinary: "devin",
    acpArgs: ["acp"],
    defaultModel: "devin-swe-2",
    models: [
      {
        id: "devin-swe-2",
        name: "Devin SWE-2",
        description: "Cognition autonomous software engineering frontier model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "devin-fast",
        name: "Devin Fast",
        description: "Low-latency interactive coding model",
        fastModeSupported: true,
      },
    ],
    description: "Cognition Devin CLI over ACP.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: null,
    pickerOrder: 9,
    reportsUsage: false,
    steer: "deferred",
    skillFolders: [".devin/skills", ".claude/skills", ".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
  },
  copilot: {
    id: "copilot",
    displayName: "GitHub Copilot",
    cliName: "GitHub Copilot CLI",
    onboardingDescription: "GitHub Copilot Pro / Pro+ / Enterprise subscription",
    signInMessage: "Sign in with GitHub (`copilot login`) or set GITHUB_TOKEN.",
    transport: "acp",
    authType: "subscription-or-key",
    subscriptionLabel: "GitHub Copilot Plan",
    loginCommand: "copilot login",
    logoutCommand: "copilot logout",
    installCommand: "npm install -g @github/copilot",
    cliBinary: "copilot",
    acpArgs: ["--acp", "--no-auto-update"],
    defaultModel: "claude-sonnet-4.6",
    models: [
      {
        id: "claude-sonnet-4.6",
        name: "Claude Sonnet 4.6 (Copilot)",
        description: "Anthropic Claude Sonnet 4.6 via GitHub Copilot",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "claude-opus-4.6",
        name: "Claude Opus 4.6 (Copilot)",
        description: "Anthropic Claude Opus 4.6 via GitHub Copilot",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "gpt-5.4",
        name: "GPT-5.4 (Copilot)",
        description: "OpenAI GPT-5.4 via GitHub Copilot",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro (Copilot)",
        description: "Google Gemini 2.5 Pro via GitHub Copilot",
      },
      {
        id: "o3-mini",
        name: "OpenAI o3-mini (Copilot)",
        description: "Fast reasoning model via GitHub Copilot",
      },
    ],
    description: "GitHub Copilot CLI over ACP.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: "GITHUB_TOKEN",
    pickerOrder: 10,
    reportsUsage: false,
    steer: "deferred",
    skillFolders: [".github/skills", ".agents/skills", ".claude/skills"],
    workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
  },
  mistral: {
    id: "mistral",
    displayName: "Mistral",
    cliName: "Mistral Vibe",
    onboardingDescription: "Mistral Le Chat Pro / AI Studio or MISTRAL_API_KEY",
    signInMessage: "Sign in with Mistral or set MISTRAL_API_KEY.",
    transport: "acp",
    authType: "subscription-or-key",
    subscriptionLabel: "Mistral Account / API Key",
    loginCommand: null,
    logoutCommand: null,
    installCommand: "uv tool install mistral-vibe",
    cliBinary: "vibe-acp",
    acpArgs: [],
    defaultModel: "mistral-large-3",
    models: [
      {
        id: "mistral-large-3",
        name: "Mistral Large 3",
        description: "Mistral flagship reasoning and multilingual coding model",
      },
      {
        id: "codestral-latest",
        name: "Codestral Latest",
        description: "High-speed code generation and completion specialist",
        fastModeSupported: true,
      },
      {
        id: "devstral-medium",
        name: "Devstral Medium",
        description: "Agentic software engineering model by Mistral",
      },
      {
        id: "mistral-medium-3.5",
        name: "Mistral Medium 3.5",
        description: "Balanced everyday Mistral model",
      },
    ],
    description: "Mistral Vibe ACP server.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: "MISTRAL_API_KEY",
    pickerOrder: 11,
    reportsUsage: false,
    steer: "deferred",
    skillFolders: [".vibe/skills", ".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  pi: {
    id: "pi",
    displayName: "Pi",
    cliName: "Pi CLI",
    onboardingDescription: "Multi-provider coding agent CLI",
    signInMessage:
      "Run `pi` in Terminal and configure authentication for the selected backend with `/login` or Pi settings.",
    transport: "acp",
    authType: "subscription",
    subscriptionLabel: "Pi Multi-Provider Login",
    loginCommand: "pi",
    logoutCommand: null,
    installCommand: "npm install -g @mariozechner/pi-coding-agent",
    cliBinary: "pi",
    acpArgs: ["--mode", "rpc"],
    defaultModel: "claude-sonnet-4-6",
    models: [
      {
        id: "claude-sonnet-4-6",
        name: "Claude Sonnet 4.6 (Pi)",
        description: "Anthropic Claude Sonnet 4.6 via Pi agent harness",
      },
      {
        id: "claude-opus-4-6",
        name: "Claude Opus 4.6 (Pi)",
        description: "Anthropic Claude Opus 4.6 via Pi agent harness",
      },
      {
        id: "gpt-5.4",
        name: "GPT-5.4 (Pi)",
        description: "OpenAI GPT-5.4 via Pi agent harness",
      },
      {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro (Pi)",
        description: "Google Gemini 2.5 Pro via Pi agent harness",
      },
    ],
    description: "Pi coding agent CLI.",
    supportsResume: false,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: null,
    pickerOrder: 12,
    reportsUsage: true,
    steer: "native",
    skillFolders: [".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
  },
  muse: {
    id: "muse",
    displayName: "Muse",
    cliName: "Muse CLI",
    onboardingDescription: "Meta Muse subscription or API key",
    signInMessage: "Sign in to Muse (`muse login`) on this computer to continue.",
    transport: "acp",
    authType: "subscription-or-key",
    subscriptionLabel: "Muse Account",
    loginCommand: "muse login",
    logoutCommand: "muse logout",
    installCommand: null,
    cliBinary: "muse",
    acpArgs: ["acp"],
    defaultModel: "llama-4-maverick",
    models: [
      {
        id: "llama-4-maverick",
        name: "Llama 4 Maverick",
        description: "Meta flagship Mixture-of-Experts coding & reasoning model",
      },
      {
        id: "llama-4-scout",
        name: "Llama 4 Scout",
        description: "High-speed 10M-context multimodal model",
        fastModeSupported: true,
      },
      {
        id: "muse-pro",
        name: "Muse Pro",
        description: "Specialized software engineering model",
      },
    ],
    description: "Muse coding CLI with rate limit reporting.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: "MUSE_API_KEY",
    pickerOrder: 13,
    reportsUsage: true,
    steer: "native",
    skillFolders: [".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  inception: {
    id: "inception",
    displayName: "Inception",
    cliName: "Inception API",
    onboardingDescription: "Mercury diffusion models with an Inception API key",
    signInMessage: "Add an Inception API key to continue.",
    transport: "openai-api",
    authType: "api-key",
    subscriptionLabel: null,
    loginCommand: null,
    logoutCommand: null,
    installCommand: null,
    cliBinary: null,
    acpArgs: [],
    defaultModel: "mercury-3",
    models: [
      {
        id: "mercury-3",
        name: "Mercury 3",
        description: "Frontier diffusion LLM with >1,000 tok/s generation speed",
        ultrafastSupported: true,
        fastModeSupported: true,
      },
      {
        id: "mercury-coder-small",
        name: "Mercury Coder Small",
        description: "Ultra-low-latency diffusion coding model",
        ultrafastSupported: true,
        fastModeSupported: true,
      },
    ],
    description: "Inception Labs Mercury diffusion-LLM coding models.",
    supportsResume: false,
    requiresApiKey: true,
    supportsCustomBaseUrl: true,
    defaultBaseUrl: "https://api.inceptionlabs.ai/v1",
    envKeyName: "INCEPTION_API_KEY",
    pickerOrder: 14,
    reportsUsage: false,
    steer: "native",
    skillFolders: [".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
  },
  deepseek: {
    id: "deepseek",
    displayName: "DeepSeek",
    cliName: "DeepSeek API",
    onboardingDescription: "DeepSeek models with a DeepSeek API key",
    signInMessage: "Add a DeepSeek API key to continue.",
    transport: "openai-api",
    authType: "api-key",
    subscriptionLabel: null,
    loginCommand: null,
    logoutCommand: null,
    installCommand: null,
    cliBinary: null,
    acpArgs: [],
    defaultModel: "deepseek-chat",
    models: [
      {
        id: "deepseek-chat",
        name: "DeepSeek V3.2 (Chat)",
        description: "Fast frontier coding and tool-use model (`deepseek-chat`)",
        fastModeSupported: true,
      },
      {
        id: "deepseek-reasoner",
        name: "DeepSeek R1 (Reasoner)",
        description: "Deep chain-of-thought reasoning model (`deepseek-reasoner`)",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["medium", "high"],
      },
      {
        id: "deepseek-v4-pro",
        name: "DeepSeek V4 Pro",
        description: "Next-gen DeepSeek flagship coding model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
    ],
    description: "DeepSeek direct streaming API.",
    supportsResume: false,
    requiresApiKey: true,
    supportsCustomBaseUrl: true,
    defaultBaseUrl: "https://api.deepseek.com/v1",
    envKeyName: "DEEPSEEK_API_KEY",
    pickerOrder: 15,
    reportsUsage: false,
    steer: "native",
    skillFolders: [".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
  },
  openrouter: {
    id: "openrouter",
    displayName: "OpenRouter",
    cliName: "OpenRouter API",
    onboardingDescription: "300+ models with an OpenRouter API key",
    signInMessage: "Add an OpenRouter API key to continue.",
    transport: "openai-api",
    authType: "api-key",
    subscriptionLabel: null,
    loginCommand: null,
    logoutCommand: null,
    installCommand: null,
    cliBinary: null,
    acpArgs: [],
    defaultModel: "anthropic/claude-sonnet-4.6",
    models: [
      {
        id: "anthropic/claude-sonnet-4.6",
        name: "Claude Sonnet 4.6 (OpenRouter)",
        description: "Anthropic Claude Sonnet 4.6 via OpenRouter",
      },
      {
        id: "anthropic/claude-opus-4.6",
        name: "Claude Opus 4.6 (OpenRouter)",
        description: "Anthropic Claude Opus 4.6 via OpenRouter",
      },
      {
        id: "openai/gpt-5.4",
        name: "GPT-5.4 (OpenRouter)",
        description: "OpenAI GPT-5.4 via OpenRouter",
      },
      {
        id: "google/gemini-2.5-pro",
        name: "Gemini 2.5 Pro (OpenRouter)",
        description: "Google Gemini 2.5 Pro via OpenRouter",
      },
      {
        id: "x-ai/grok-4.7",
        name: "Grok 4.7 (OpenRouter)",
        description: "xAI Grok 4.7 via OpenRouter",
      },
      {
        id: "deepseek/deepseek-r1",
        name: "DeepSeek R1 (OpenRouter)",
        description: "DeepSeek R1 reasoning model via OpenRouter",
      },
      {
        id: "qwen/qwen3-coder-plus",
        name: "Qwen3 Coder Plus (OpenRouter)",
        description: "Alibaba Qwen3 Coder Plus via OpenRouter",
      },
      {
        id: "meta-llama/llama-4-maverick",
        name: "Llama 4 Maverick (OpenRouter)",
        description: "Meta Llama 4 Maverick via OpenRouter",
      },
    ],
    description: "OpenRouter unified API gateway for hundreds of models.",
    supportsResume: false,
    requiresApiKey: true,
    supportsCustomBaseUrl: true,
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    envKeyName: "OPENROUTER_API_KEY",
    pickerOrder: 16,
    reportsUsage: false,
    steer: "native",
    skillFolders: [".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
  },
  hermes: {
    id: "hermes",
    displayName: "Hermes",
    cliName: "Hermes Agent",
    onboardingDescription: "Nous Portal subscription or Hermes setup",
    signInMessage: "Sign in with Nous Portal (`hermes auth add nous --type oauth`) or run `hermes setup`.",
    transport: "acp",
    authType: "subscription-or-key",
    subscriptionLabel: "Nous Portal Subscription",
    loginCommand: "hermes auth add nous --type oauth",
    logoutCommand: null,
    installCommand: "curl -fsSL https://nousresearch.com/install-hermes.sh | sh",
    cliBinary: "hermes",
    acpArgs: ["acp"],
    defaultModel: "hermes-4-405b",
    models: [
      {
        id: "hermes-4-405b",
        name: "Hermes 4 405B",
        description: "Nous Research flagship open-weights reasoning & agent model",
      },
      {
        id: "hermes-4-70b",
        name: "Hermes 4 70B",
        description: "Fast, uncensored steerable agentic model",
      },
      {
        id: "deepseek-r1",
        name: "DeepSeek R1 (Nous)",
        description: "DeepSeek R1 hosted on Nous Portal",
      },
    ],
    description: "Nous Research Hermes Agent over ACP.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: "NOUS_API_KEY",
    pickerOrder: 17,
    reportsUsage: false,
    steer: "deferred",
    skillFolders: [".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  acp: {
    id: "acp",
    displayName: "Custom agent",
    cliName: "ACP agent",
    onboardingDescription: "An agent you run by command",
    signInMessage: "Sign in with the agent's own command, then try again.",
    transport: "acp",
    authType: "custom",
    subscriptionLabel: null,
    loginCommand: null,
    logoutCommand: null,
    installCommand: null,
    cliBinary: null,
    acpArgs: [],
    defaultModel: "default",
    models: [
      {
        id: "default",
        name: "Default Agent Model",
        description: "Uses the model configured by the custom ACP executable",
      },
      {
        id: "acp-custom",
        name: "Custom ACP Session Model",
        description: "Custom model identifier negotiated via ACP session/new",
      },
    ],
    description: "Any custom Agent Client Protocol executable over stdio.",
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: true,
    defaultBaseUrl: null,
    envKeyName: null,
    pickerOrder: 18,
    reportsUsage: false,
    steer: "deferred",
    skillFolders: [".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  anthropic: {
    id: "anthropic",
    displayName: "Anthropic API",
    cliName: "Anthropic API",
    onboardingDescription: "Direct Anthropic Messages API with ANTHROPIC_API_KEY",
    signInMessage: "Add an Anthropic API key to continue.",
    transport: "anthropic-api",
    authType: "api-key",
    subscriptionLabel: null,
    loginCommand: null,
    logoutCommand: null,
    installCommand: null,
    cliBinary: null,
    acpArgs: [],
    defaultModel: "claude-sonnet-4-6",
    models: [
      {
        id: "claude-sonnet-4-6",
        name: "Claude Sonnet 4.6",
        description: "Flagship balanced Anthropic Messages API model",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high", "max"],
        fastModeSupported: true,
      },
      {
        id: "claude-opus-4-6",
        name: "Claude Opus 4.6",
        description: "Deep analytical reasoning via Anthropic Messages API",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high", "max"],
        fastModeSupported: true,
      },
      {
        id: "claude-haiku-4-5-20251001",
        name: "Claude Haiku 4.5",
        description: "Fast low-latency Anthropic API model",
        defaultReasoningEffort: "low",
        supportedReasoningEfforts: ["low", "medium", "high"],
        fastModeSupported: true,
      },
      {
        id: "claude-3-7-sonnet-latest",
        name: "Claude 3.7 Sonnet",
        description: "Legacy extended-thinking Claude API model",
        legacy: true,
      },
    ],
    description: "Direct Anthropic Messages API (/v1/messages) with streaming SSE and tool calling.",
    supportsResume: false,
    requiresApiKey: true,
    supportsCustomBaseUrl: true,
    defaultBaseUrl: "https://api.anthropic.com/v1",
    envKeyName: "ANTHROPIC_API_KEY",
    pickerOrder: 19,
    reportsUsage: false,
    steer: "native",
    skillFolders: [".claude/skills", ".agents/skills"],
    workspaceInstructionFiles: ["CLAUDE.md", "AGENTS.md"],
  },
  openai: {
    id: "openai",
    displayName: "OpenAI / Custom API",
    cliName: "OpenAI API",
    onboardingDescription: "Direct OpenAI or compatible endpoint",
    signInMessage: "Add an OpenAI API key to continue.",
    transport: "openai-api",
    authType: "api-key",
    subscriptionLabel: null,
    loginCommand: null,
    logoutCommand: null,
    installCommand: null,
    cliBinary: null,
    acpArgs: [],
    defaultModel: "gpt-5.4",
    models: [
      {
        id: "gpt-5.4",
        name: "GPT-5.4",
        description: "Flagship OpenAI frontier model via Chat Completions API",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
      },
      {
        id: "gpt-5.4-mini",
        name: "GPT-5.4 Mini",
        description: "Fast cost-efficient OpenAI model",
        fastModeSupported: true,
      },
      {
        id: "gpt-4.1",
        name: "GPT-4.1",
        description: "1M-context coding and instruction-following model",
        legacy: true,
      },
      {
        id: "gpt-4.1-mini",
        name: "GPT-4.1 Mini",
        description: "Fast everyday coding and chat model",
        fastModeSupported: true,
        legacy: true,
      },
      {
        id: "gpt-4o",
        name: "GPT-4o",
        description: "Omni multimodal model",
        legacy: true,
      },
      {
        id: "o3",
        name: "OpenAI o3",
        description: "Deep reasoning model",
        defaultReasoningEffort: "high",
        supportedReasoningEfforts: ["low", "medium", "high"],
        legacy: true,
      },
      {
        id: "o4-mini",
        name: "OpenAI o4-mini",
        description: "Fast reasoning model",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["low", "medium", "high"],
        legacy: true,
      },
    ],
    description: "Direct OpenAI or any OpenAI-compatible streaming Chat Completions endpoint.",
    supportsResume: false,
    requiresApiKey: true,
    supportsCustomBaseUrl: true,
    defaultBaseUrl: "https://api.openai.com/v1",
    envKeyName: "OPENAI_API_KEY",
    pickerOrder: 20,
    reportsUsage: false,
    steer: "native",
    skillFolders: [".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  ollama: {
    id: "ollama",
    displayName: "Ollama (Local)",
    cliName: "Ollama",
    onboardingDescription: "Local models on 127.0.0.1:11434",
    signInMessage: "Start `ollama serve` on this computer.",
    transport: "openai-api",
    authType: "local",
    subscriptionLabel: "Local Offline Runtime",
    loginCommand: "ollama serve",
    logoutCommand: null,
    installCommand: "brew install ollama",
    cliBinary: "ollama",
    acpArgs: [],
    defaultModel: "qwen2.5-coder:latest",
    models: [
      {
        id: "qwen2.5-coder:latest",
        name: "Qwen 2.5 Coder (Local)",
        description: "Fast local open-weights coding model on Ollama",
        free: true,
      },
      {
        id: "qwen3:8b",
        name: "Qwen 3 8B (Local)",
        description: "Hybrid thinking & fast local model on Ollama",
        free: true,
      },
      {
        id: "deepseek-r1:14b",
        name: "DeepSeek R1 14B (Local)",
        description: "Local reasoning model on Ollama",
        free: true,
      },
      {
        id: "llama3.3:latest",
        name: "Llama 3.3 (Local)",
        description: "Meta Llama 3.3 local model on Ollama",
        free: true,
      },
      {
        id: "gemma3:12b",
        name: "Gemma 3 12B (Local)",
        description: "Google Gemma 3 multimodal local model on Ollama",
        free: true,
      },
    ],
    description: "Local offline models running on Ollama (127.0.0.1:11434).",
    supportsResume: false,
    requiresApiKey: false,
    supportsCustomBaseUrl: true,
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    envKeyName: null,
    pickerOrder: 21,
    reportsUsage: false,
    steer: "native",
    skillFolders: [".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
  lmstudio: {
    id: "lmstudio",
    displayName: "LM Studio (Local)",
    cliName: "LM Studio",
    onboardingDescription: "Local models on 127.0.0.1:1234",
    signInMessage: "Start the LM Studio local server on port 1234.",
    transport: "openai-api",
    authType: "local",
    subscriptionLabel: "Local Offline Server",
    loginCommand: null,
    logoutCommand: null,
    installCommand: "brew install --cask lm-studio",
    cliBinary: null,
    acpArgs: [],
    defaultModel: "local-model",
    models: [
      {
        id: "local-model",
        name: "Loaded Local Model",
        description: "Currently active GGUF/MLX model in LM Studio",
        free: true,
      },
      {
        id: "qwen2.5-coder-14b-instruct",
        name: "Qwen 2.5 Coder 14B Instruct",
        description: "Local coding model served by LM Studio",
        free: true,
      },
      {
        id: "deepseek-r1-distill-qwen-14b",
        name: "DeepSeek R1 Distill Qwen 14B",
        description: "Local reasoning model served by LM Studio",
        free: true,
      },
    ],
    description: "Local models served by LM Studio (127.0.0.1:1234).",
    supportsResume: false,
    requiresApiKey: false,
    supportsCustomBaseUrl: true,
    defaultBaseUrl: "http://127.0.0.1:1234/v1",
    envKeyName: null,
    pickerOrder: 22,
    reportsUsage: false,
    steer: "native",
    skillFolders: [".agents/skills"],
    workspaceInstructionFiles: ["AGENTS.md"],
  },
};

export function listProviders(): ProviderDescriptor[] {
  return PROVIDER_IDS.map((id) => PROVIDER_CATALOG[id]).sort((a, b) => a.pickerOrder - b.pickerOrder);
}

/** Merge catalog models with any live-discovered models from CLI caches, CLI tools, or Cloud APIs.
 * Live-discovered non-legacy models always appear first in live order, followed by remaining
 * active catalog fallbacks, and finally legacy models.
 */
export function getProviderModels(
  providerId: string,
  liveModels?: readonly string[],
  liveModelLabels?: Readonly<Record<string, string>>,
  modelBadges?: Readonly<Record<string, "new">>,
): ProviderModelOption[] {
  const descriptor = getProviderDescriptor(providerId);
  const allCatalog = descriptor
    ? descriptor.models.map((m) => {
        const liveLabel = liveModelLabels?.[m.id]?.trim();
        const isNew = modelBadges?.[m.id] === "new" ? true : m.isNew;
        return liveLabel || isNew
          ? { ...m, ...(liveLabel ? { name: liveLabel } : {}), ...(isNew ? { isNew } : {}) }
          : m;
      })
    : [];

  const catalogById = new Map(allCatalog.map((m) => [m.id, m]));
  const seen = new Set<string>();
  const liveActive: ProviderModelOption[] = [];
  const liveLegacy: ProviderModelOption[] = [];

  if (liveModels) {
    for (const rawId of liveModels) {
      const id = rawId.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const existing = catalogById.get(id);
      if (existing) {
        if (existing.legacy) {
          liveLegacy.push(existing);
        } else {
          liveActive.push(existing);
        }
        continue;
      }
      const liveLabel = liveModelLabels?.[id]?.trim();
      const lowerId = id.toLowerCase();
      const isFree = lowerId.endsWith("-free") || lowerId.endsWith(":free");
      const badgeIsNew = modelBadges ? modelBadges[id] === "new" : true;
      liveActive.push({
        id,
        name: liveLabel || humanizeModelId(id),
        description: liveLabel
          ? `Live model on ${descriptor?.displayName ?? providerId}`
          : `Discovered on ${descriptor?.displayName ?? providerId}`,
        ...(isFree ? { free: true } : {}),
        ...(badgeIsNew ? { isNew: true } : {}),
      });
    }
  }

  const remainingActiveCatalog = allCatalog.filter((m) => !m.legacy && !seen.has(m.id));
  const remainingLegacyCatalog = allCatalog.filter((m) => m.legacy && !seen.has(m.id));
  return [...liveActive, ...remainingActiveCatalog, ...liveLegacy, ...remainingLegacyCatalog];
}

export function findModelOption(
  providerId: string,
  modelId: string,
  liveModels?: readonly string[],
  liveModelLabels?: Readonly<Record<string, string>>,
  modelBadges?: Readonly<Record<string, "new">>,
): ProviderModelOption | undefined {
  return getProviderModels(providerId, liveModels, liveModelLabels, modelBadges).find(
    (m) => m.id === modelId,
  );
}

export function humanizeModelId(modelId: string): string {
  const cleaned = modelId.replace(/^opencode\//, "");
  return cleaned
    .split(/[-_/]+/)
    .map((part) => {
      const lower = part.toLowerCase();
      if (lower === "gpt") return "GPT";
      if (lower === "llm") return "LLM";
      if (lower === "glm") return "GLM";
      if (lower === "swe") return "SWE";
      if (lower === "oss") return "OSS";
      if (lower === "r1") return "R1";
      if (lower === "v3" || lower === "v4") return lower.toUpperCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(" ");
}

export function formatModelDisplayName(
  providerId: string,
  modelId: string,
  liveModels?: readonly string[],
  liveModelLabels?: Readonly<Record<string, string>>,
): string {
  if (!modelId) {
    const fallback = getProviderDescriptor(providerId)?.defaultModel ?? "default";
    return findModelOption(providerId, fallback, liveModels, liveModelLabels)?.name ?? fallback;
  }
  const found = findModelOption(providerId, modelId, liveModels, liveModelLabels);
  return found ? found.name : liveModelLabels?.[modelId]?.trim() || humanizeModelId(modelId);
}

export type ProviderAuthStrategy =
  | "browser"
  | "acp"
  | "device"
  | "api-key"
  | "free-or-key"
  | "local"
  | "custom";

export type PolicyEnforcementScope = "full" | "native-with-cli" | "delegated-cli";

export interface ProviderCapabilities {
  readonly supportsManagedInstall: boolean;
  readonly supportsMultiAccountOAuth: boolean;
  readonly headlessAuthSupported: boolean;
  readonly noAuthRequired: boolean;
  readonly authStrategy: ProviderAuthStrategy;
  readonly acpPrimaryAuthMethod: string | null;
  readonly acpHeadlessAuthMethod: string | null;
  readonly policyEnforcementScope: PolicyEnforcementScope;
}

const MULTI_ACCOUNT_OAUTH_PROVIDERS: ReadonlySet<string> = new Set([
  "codex",
  "claude",
  "antigravity",
  "gemini",
  "grok",
]);

const ACP_AUTH_METHODS: Readonly<Record<string, { primary: string; headless?: string }>> = {
  antigravity: { primary: "oauth-personal" },
  gemini: { primary: "oauth-personal" },
  cursor: { primary: "cursor_login" },
  cline: { primary: "cline" },
  devin: { primary: "devin-browser" },
  mistral: { primary: "browser-auth", headless: "browser-auth-delegated" },
};

/** Describe concrete auth, install, and multi-account capabilities for a built-in or custom provider. */
export function getProviderCapabilities(providerId: string): ProviderCapabilities {
  const desc = getProviderDescriptor(providerId);
  if (!desc) {
    return {
      supportsManagedInstall: false,
      supportsMultiAccountOAuth: false,
      headlessAuthSupported: false,
      noAuthRequired: false,
      authStrategy: "custom",
      acpPrimaryAuthMethod: null,
      acpHeadlessAuthMethod: null,
      policyEnforcementScope: "delegated-cli",
    };
  }

  const policyEnforcementScope: PolicyEnforcementScope =
    desc.transport === "openai-api" || desc.transport === "anthropic-api"
      ? "full"
      : desc.transport === "cli"
        ? "native-with-cli"
        : "delegated-cli";

  if (desc.authType === "api-key") {
    return {
      supportsManagedInstall: false,
      supportsMultiAccountOAuth: false,
      headlessAuthSupported: false,
      noAuthRequired: false,
      authStrategy: "api-key",
      acpPrimaryAuthMethod: null,
      acpHeadlessAuthMethod: null,
      policyEnforcementScope,
    };
  }

  if (desc.authType === "local") {
    return {
      supportsManagedInstall: Boolean(desc.installCommand),
      supportsMultiAccountOAuth: false,
      headlessAuthSupported: false,
      noAuthRequired: true,
      authStrategy: "local",
      acpPrimaryAuthMethod: null,
      acpHeadlessAuthMethod: null,
      policyEnforcementScope,
    };
  }

  if (desc.authType === "custom") {
    return {
      supportsManagedInstall: false,
      supportsMultiAccountOAuth: false,
      headlessAuthSupported: true,
      noAuthRequired: false,
      authStrategy: "custom",
      acpPrimaryAuthMethod: null,
      acpHeadlessAuthMethod: null,
      policyEnforcementScope,
    };
  }

  if (providerId === "opencode" || providerId === "pi") {
    return {
      supportsManagedInstall: Boolean(desc.installCommand),
      supportsMultiAccountOAuth: false,
      headlessAuthSupported: false,
      noAuthRequired: providerId === "opencode",
      authStrategy: "free-or-key",
      acpPrimaryAuthMethod: null,
      acpHeadlessAuthMethod: null,
      policyEnforcementScope,
    };
  }

  const acpMethods = ACP_AUTH_METHODS[providerId];
  const strategy: ProviderAuthStrategy =
    acpMethods || providerId === "antigravity"
      ? "acp"
      : providerId === "kimi" || providerId === "copilot" || providerId === "hermes" || providerId === "muse"
        ? "device"
        : "browser";

  return {
    supportsManagedInstall: Boolean(desc.installCommand),
    supportsMultiAccountOAuth: MULTI_ACCOUNT_OAUTH_PROVIDERS.has(providerId),
    headlessAuthSupported: true,
    noAuthRequired: false,
    authStrategy: strategy,
    acpPrimaryAuthMethod: acpMethods?.primary ?? null,
    acpHeadlessAuthMethod: acpMethods?.headless ?? null,
    policyEnforcementScope,
  };
}

/** Return true if a provider supports interactive Terminal sign-in (OAuth or multi-provider CLI login). */
export function supportsTerminalSubscriptionLogin(providerId: string): boolean {
  const desc = getProviderDescriptor(providerId);
  if (!desc?.loginCommand) return false;
  const caps = getProviderCapabilities(providerId);
  return caps.headlessAuthSupported || caps.authStrategy === "free-or-key";
}

/** Return true if a provider supports CLI or native ACP sign-out. */
export function supportsCliSignOut(providerId: string): boolean {
  const desc = getProviderDescriptor(providerId);
  if (!desc) return false;
  if (desc.logoutCommand) return true;
  return (
    desc.transport === "acp" && (desc.id === "antigravity" || desc.id === "copilot" || desc.id === "mistral")
  );
}

/** Format a provider's list title so CLI aliases like ChatGPT (Codex) remain easy to spot. */
export function formatProviderDisplayTitle(providerId: string, fallbackDisplayName?: string): string {
  const desc = getProviderDescriptor(providerId);
  const displayName = desc?.displayName ?? fallbackDisplayName ?? providerId;
  if (desc && desc.transport !== "openai-api" && desc.transport !== "anthropic-api") {
    const cliAlias = desc.cliName.replace(/ CLI$/i, "").trim();
    const normalizedDisplay = displayName.replace(/ CLI$/i, "").trim().toLowerCase();
    if (cliAlias && cliAlias.toLowerCase() !== normalizedDisplay) {
      return `${displayName} (${cliAlias})`;
    }
  }
  return displayName;
}
