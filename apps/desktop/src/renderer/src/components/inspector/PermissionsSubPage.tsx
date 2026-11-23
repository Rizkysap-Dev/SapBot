import type { Agent, UpdateAgentInput } from "@sapbot/contracts";
import { useI18n } from "../../i18n";

export interface PermissionsSubPageProps {
  agent: Agent;
  isRemoteHost: boolean;
  onUpdateAgent: (input: UpdateAgentInput) => Promise<void>;
}

export function PermissionsSubPage({ agent, isRemoteHost, onUpdateAgent }: PermissionsSubPageProps) {
  const { t } = useI18n();

  return (
    <div className="space-y-4">
      <div className="sapbot-matte-card rounded-2xl border p-3.5 space-y-3">
        <div>
          <div className="mb-1.5 block text-xs font-semibold text-slate-200">
            {t("Access Level", "Tingkat Akses")}
          </div>
          <select
            aria-label={t("Access Level", "Tingkat Akses")}
            value={agent.permissionMode}
            onChange={(e) =>
              void onUpdateAgent({
                id: agent.id,
                permissionMode: e.target.value as Agent["permissionMode"],
              })
            }
            className="sapbot-matte-inset w-full rounded-xl border px-3 py-2 text-xs text-slate-100"
          >
            <option value="workspace-only">
              {t(
                "Workspace only (Confined to agent folders)",
                "Hanya ruang kerja (Terbatas pada folder agen)",
              )}
            </option>
            <option value="ask">
              {t(
                "Ask before acting (Prompt before outside edits)",
                "Tanya sebelum bertindak (Konfirmasi sebelum ubah di luar folder)",
              )}
            </option>
            <option value="full-access">
              {t("Full access (Unrestricted local tools)", "Akses penuh (Alat lokal tanpa batas)")}
            </option>
          </select>
          <p className="mt-2 text-[11px] text-slate-400">
            {agent.permissionMode === "workspace-only" &&
              t(
                "Agent tools are restricted to its own workspace directory and any added folders.",
                "Alat agen dibatasi hanya pada direktori ruang kerjanya sendiri dan folder tambahan.",
              )}
            {agent.permissionMode === "ask" &&
              t(
                "Agent can read files and asks before executing destructive shell commands.",
                "Agen dapat membaca file dan meminta persetujuan sebelum menjalankan perintah shell berisiko.",
              )}
            {agent.permissionMode === "full-access" &&
              (isRemoteHost
                ? t(
                    "Agent has full autonomous access to run commands and edit files on this host.",
                    "Agen memiliki akses otonom penuh untuk menjalankan perintah dan mengedit file di host ini.",
                  )
                : t(
                    "Agent has full autonomous access to run commands and edit files on this Mac.",
                    "Agen memiliki akses otonom penuh untuk menjalankan perintah dan mengedit file di Mac ini.",
                  ))}
          </p>
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 pt-3">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              {t("Computer Use", "Kontrol Komputer")}
            </div>
            <div className="text-[11px] text-slate-400">
              {isRemoteHost
                ? t(
                    "Allow this agent to capture screenshots and control desktop apps on this host.",
                    "Izinkan agen ini mengambil tangkapan layar dan mengontrol aplikasi desktop di host ini.",
                  )
                : t(
                    "Allow this agent to capture screenshots and control macOS apps.",
                    "Izinkan agen ini mengambil tangkapan layar dan mengontrol aplikasi macOS.",
                  )}
            </div>
          </div>
          <input
            type="checkbox"
            aria-label={t("Computer Use (Screenshots & UI)", "Penggunaan Komputer (Tangkapan Layar & UI)")}
            checked={agent.computerUse}
            onChange={(e) => void onUpdateAgent({ id: agent.id, computerUse: e.target.checked })}
            className="h-4 w-4 accent-emerald-500"
          />
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 pt-3">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              {t("Local scripts & automation", "Skrip lokal & otomasi")}
            </div>
            <div className="text-[11px] text-slate-400">
              {t(
                "Allow this agent to run scheduled routines and local bash scripts.",
                "Izinkan agen ini menjalankan rutinitas terjadwal dan skrip bash lokal.",
              )}
            </div>
          </div>
          <input
            type="checkbox"
            aria-label={t("Local scripts & automation", "Skrip lokal & otomasi")}
            checked={agent.allowAutomation}
            onChange={(e) => void onUpdateAgent({ id: agent.id, allowAutomation: e.target.checked })}
            className="h-4 w-4 accent-emerald-500"
          />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-3">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              {t("Execution Sandbox", "Sandbox Eksekusi")}
            </div>
            <div className="text-[11px] text-slate-400">
              {t(
                "Isolate shell commands inside an ephemeral Docker container (requires Docker).",
                "Isolasi perintah shell di dalam container Docker sementara (butuh Docker).",
              )}
            </div>
          </div>
          <select
            aria-label={t("Execution Sandbox", "Sandbox Eksekusi")}
            value={agent.executionSandbox ?? "host"}
            onChange={(e) =>
              void onUpdateAgent({
                id: agent.id,
                executionSandbox: e.target.value as "host" | "docker",
              })
            }
            className="sapbot-matte-inset rounded-lg border px-2.5 py-1 text-xs text-slate-100"
          >
            <option value="host">{t("Host (OS Sandbox)", "Host (Sandbox OS)")}</option>
            <option value="docker">{t("Docker Container", "Container Docker")}</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-800/80 pt-3">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              {t("Max Turns / Hour (Rate Limit)", "Batas Maksimal Putaran / Jam")}
            </div>
            <div className="text-[11px] text-slate-400">
              {t("0 = unlimited turns per hour.", "0 = tanpa batas putaran per jam.")}
            </div>
          </div>
          <input
            type="number"
            aria-label={t("Max Turns / Hour (Rate Limit)", "Batas Maksimal Putaran / Jam")}
            min={0}
            max={500}
            value={agent.maxTurnsPerHour ?? 0}
            onChange={(e) => {
              const parsed = Math.max(0, Math.min(500, Number(e.target.value) || 0));
              void onUpdateAgent({ id: agent.id, maxTurnsPerHour: parsed });
            }}
            className="sapbot-matte-inset w-20 rounded-lg border px-2.5 py-1 text-right font-mono text-xs text-slate-100"
          />
        </div>
      </div>
    </div>
  );
}
