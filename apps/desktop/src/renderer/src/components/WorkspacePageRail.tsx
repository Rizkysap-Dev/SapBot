import type { PersonalSettings } from "@sapbot/contracts";
import {
  Bot,
  CalendarClock,
  ChartArea,
  Ellipsis,
  GalleryVerticalEnd,
  HelpCircle,
  ListChecks,
  Monitor,
  Pin,
  PinOff,
  Radar,
  Server,
  Settings,
  Store,
  Waypoints,
  Workflow,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n.js";
import { SAPBOT_EXIT_TRANSITION, SAPBOT_FAST_SPRING } from "./MotionPrimitives.js";

export type RailPageId =
  | "agents"
  | "command-center"
  | "remote-desktop"
  | "routines"
  | "workflows"
  | "tasks"
  | "schedule"
  | "usage"
  | "library"
  | "marketplace"
  | "settings"
  | "server-settings";

export type PinnableRailPageId = PersonalSettings["pinnedRailPages"][number];

interface PinnablePageMeta {
  id: PinnableRailPageId;
  labelKey: "commandCenter" | "routines" | "workflows" | "tasks" | "schedule" | "usage" | "library";
  icon: React.ComponentType<{ className?: string }>;
}

export const PINNABLE_RAIL_PAGES: readonly PinnablePageMeta[] = [
  { id: "command-center", labelKey: "commandCenter", icon: Radar },
  { id: "routines", labelKey: "routines", icon: Workflow },
  { id: "workflows", labelKey: "workflows", icon: Waypoints },
  { id: "tasks", labelKey: "tasks", icon: ListChecks },
  { id: "schedule", labelKey: "schedule", icon: CalendarClock },
  { id: "usage", labelKey: "usage", icon: ChartArea },
  { id: "library", labelKey: "library", icon: GalleryVerticalEnd },
];

interface WorkspacePageRailProps {
  activePage: RailPageId;
  onSelectPage: (page: RailPageId) => void;
  pinnedPages: PinnableRailPageId[];
  onTogglePinPage: (pageId: PinnableRailPageId) => void;
  computerName: string;
  runningAgentsCount: number;
  onExportDiagnostics: () => void;
}

export function WorkspacePageRail({
  activePage,
  onSelectPage,
  pinnedPages,
  onTogglePinPage,
  computerName,
  runningAgentsCount,
  onExportDiagnostics,
}: WorkspacePageRailProps): React.JSX.Element {
  const { strings, t } = useI18n();
  const [moreOpen, setMoreOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const navRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!moreOpen && !helpOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
        setHelpOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMoreOpen(false);
        setHelpOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [moreOpen, helpOpen]);

  const visiblePinnedMeta = PINNABLE_RAIL_PAGES.filter((p) => pinnedPages.includes(p.id));

  return (
    <nav
      ref={navRef}
      aria-label={t("Workspace navigation rail", "Bilah navigasi workspace")}
      className="no-drag relative z-30 flex w-[52px] shrink-0 flex-col items-center justify-between border-r border-slate-800/80 bg-[#070a10] pt-10 pb-3 select-none"
    >
      {/* Top Page Group */}
      <div className="flex flex-col items-center gap-1.5">
        <RailIconButton
          active={activePage === "agents"}
          label={strings.agentsAndChannels}
          onClick={() => onSelectPage("agents")}
          badge={runningAgentsCount > 0 ? String(runningAgentsCount) : undefined}
        >
          <Bot className="h-4 w-4" />
        </RailIconButton>

        <RailIconButton
          active={activePage === "remote-desktop"}
          label={t("Remote Screen (Peek & Control VPS)", "Layar VPS (Intip & Kendalikan)")}
          onClick={() => onSelectPage("remote-desktop")}
        >
          <Monitor className="h-4 w-4" />
        </RailIconButton>

        {visiblePinnedMeta.map((page) => {
          const Icon = page.icon;
          return (
            <RailIconButton
              key={page.id}
              active={activePage === page.id}
              label={strings[page.labelKey]}
              onClick={() => onSelectPage(page.id)}
            >
              <Icon className="h-4 w-4" />
            </RailIconButton>
          );
        })}

        <div className="relative">
          <RailIconButton
            active={moreOpen}
            sharedIndicator={false}
            label={t("More pages & pin controls", "Halaman lainnya & atur sematan")}
            onClick={() => {
              setMoreOpen((v) => !v);
              setHelpOpen(false);
            }}
          >
            <Ellipsis className="h-4 w-4" />
          </RailIconButton>

          <AnimatePresence>
            {moreOpen ? (
              <motion.div
                initial={{ opacity: 0, x: -6, scale: 0.97 }}
                animate={{ opacity: 1, x: 0, scale: 1, transition: SAPBOT_FAST_SPRING }}
                exit={{ opacity: 0, x: -4, scale: 0.97, transition: SAPBOT_EXIT_TRANSITION }}
                className="sapbot-matte-panel absolute top-0 left-12 z-50 w-56 rounded-xl border p-1.5 shadow-2xl"
              >
                <div className="px-2.5 py-1.5 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                  {t("Workspace Pages", "Halaman Workspace")}
                </div>
                {PINNABLE_RAIL_PAGES.map((page) => {
                  const Icon = page.icon;
                  const isPinned = pinnedPages.includes(page.id);
                  const isActive = activePage === page.id;
                  const pinLabel = isPinned
                    ? t(
                        `Unpin ${strings[page.labelKey]} from rail`,
                        `Lepas sematan ${strings[page.labelKey]}`,
                      )
                    : t(
                        `Pin ${strings[page.labelKey]} to rail`,
                        `Sematkan ${strings[page.labelKey]} ke bilah`,
                      );
                  return (
                    <div
                      key={page.id}
                      className={`flex items-center justify-between rounded-lg px-2 py-1.5 text-xs transition ${
                        isActive
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "text-slate-300 hover:bg-slate-800/70"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectPage(page.id);
                          setMoreOpen(false);
                        }}
                        className="sapbot-press flex flex-1 items-center gap-2 text-left font-medium"
                      >
                        <Icon className="h-3.5 w-3.5 text-slate-400" />
                        <span>{strings[page.labelKey]}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePinPage(page.id);
                        }}
                        title={pinLabel}
                        aria-label={pinLabel}
                        className={`sapbot-press rounded p-1 transition ${
                          isPinned
                            ? "text-emerald-400 hover:bg-emerald-500/20"
                            : "text-slate-500 hover:bg-slate-800 hover:text-slate-300"
                        }`}
                      >
                        {isPinned ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
                      </button>
                    </div>
                  );
                })}
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>

      {/* Bottom Rail Group */}
      <div className="flex flex-col items-center gap-1.5">
        <RailIconButton
          active={activePage === "marketplace"}
          label={t("Marketplace (Agents, Apps & Skills)", "Marketplace (Agen, Aplikasi & Skill)")}
          onClick={() => onSelectPage("marketplace")}
        >
          <Store className="h-4 w-4" />
        </RailIconButton>

        <div className="relative">
          <RailIconButton
            active={helpOpen}
            sharedIndicator={false}
            label={t("Help & Diagnostics", "Bantuan & Diagnostik")}
            onClick={() => {
              setHelpOpen((v) => !v);
              setMoreOpen(false);
            }}
          >
            <HelpCircle className="h-4 w-4" />
          </RailIconButton>

          <AnimatePresence>
            {helpOpen ? (
              <motion.div
                initial={{ opacity: 0, x: -6, scale: 0.97 }}
                animate={{ opacity: 1, x: 0, scale: 1, transition: SAPBOT_FAST_SPRING }}
                exit={{ opacity: 0, x: -4, scale: 0.97, transition: SAPBOT_EXIT_TRANSITION }}
                className="sapbot-matte-panel absolute bottom-0 left-12 z-50 w-52 rounded-xl border p-1.5 shadow-2xl"
              >
                <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                  {t("SapBot Help", "Bantuan SapBot")}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelectPage("settings");
                    setHelpOpen(false);
                  }}
                  className="sapbot-press flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-300 hover:bg-slate-800/70"
                >
                  <span>{t("What's New in v0.2", "Fitur Baru v0.2")}</span>
                  <span className="text-[10px] text-emerald-400">{t("Complete", "Lengkap")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onExportDiagnostics();
                    setHelpOpen(false);
                  }}
                  className="sapbot-press flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-300 hover:bg-slate-800/70"
                >
                  <span>{t("Copy Diagnostics JSON", "Salin JSON Diagnostik")}</span>
                </button>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>

        <RailIconButton
          active={activePage === "settings"}
          label={`${strings.settings} (⌘,)`}
          onClick={() => onSelectPage("settings")}
        >
          <Settings className="h-4 w-4" />
        </RailIconButton>

        <div className="my-0.5 h-px w-6 bg-slate-800" />

        <button
          type="button"
          onClick={() => onSelectPage("server-settings")}
          title={`${computerName} — ${t("Host & Server Settings", "Pengaturan Host & Server")}`}
          aria-label={`${computerName} — ${t("Host & Server Settings", "Pengaturan Host & Server")}`}
          className={`sapbot-press group relative flex h-9 w-9 items-center justify-center rounded-xl border transition ${
            activePage === "server-settings"
              ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-300 shadow-sm"
              : "border-slate-800 bg-slate-900/90 text-slate-300 hover:border-slate-700 hover:text-white"
          }`}
        >
          <Server className="h-4 w-4" />
          <span className="sapbot-live-ring pointer-events-none absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400/50" />
          <span className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#070a10] bg-emerald-400" />
        </button>
      </div>
    </nav>
  );
}

function RailIconButton({
  active,
  sharedIndicator = true,
  label,
  badge,
  onClick,
  children,
}: {
  active?: boolean;
  sharedIndicator?: boolean;
  label: string;
  badge?: string;
  onClick: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`sapbot-press relative flex h-9 w-9 items-center justify-center rounded-xl transition ${
        active
          ? sharedIndicator
            ? "text-emerald-300"
            : "bg-emerald-500/20 text-emerald-300 shadow-inner ring-1 ring-emerald-500/40"
          : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-200"
      }`}
    >
      {active && sharedIndicator ? (
        <motion.span
          layoutId="sapbot-rail-active"
          transition={SAPBOT_FAST_SPRING}
          className="absolute inset-0 rounded-xl bg-emerald-500/20 shadow-inner ring-1 ring-emerald-500/40"
        />
      ) : null}
      <span className="relative z-10 flex items-center justify-center">{children}</span>
      {badge ? (
        <span className="sapbot-linear-cta absolute -top-0.5 -right-0.5 z-20 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold">
          {badge}
        </span>
      ) : null}
    </button>
  );
}
