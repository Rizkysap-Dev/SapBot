import type { Agent, VaultItem, VaultItemType } from "@sapbot/contracts";
import {
  Check,
  ChevronDown,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  MapPin,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import type React from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { BotAvatar } from "./BotAvatar.js";
import { isSubmitShortcut } from "./K3Primitives.js";
import { MotionDialog } from "./MotionPrimitives.js";

interface VaultSettingsSectionProps {
  agents: Agent[];
  vaultItems: VaultItem[];
  onRefreshData: () => Promise<void>;
  onNotify: (msg: string) => void;
}

type ModalState = { kind: "create"; itemType: VaultItemType } | { kind: "edit"; item: VaultItem } | null;

type TotpDraftMode = "unchanged" | "set" | "clear";

function extractHostname(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withScheme).hostname;
  } catch {
    return trimmed.replace(/^https?:\/\//i, "").split("/")[0] ?? trimmed;
  }
}

function parseEnvLineAndNotes(rawNotes: string): { envVar: string; cleanNotes: string } {
  const lines = rawNotes.split("\n");
  let envVar = "";
  const rest: string[] = [];
  for (const line of lines) {
    const match = line.match(/^ENV=([A-Z0-9_]+)$/i);
    if (match?.[1] && !envVar) {
      envVar = match[1].toUpperCase();
    } else {
      rest.push(line);
    }
  }
  return { envVar, cleanNotes: rest.join("\n").trim() };
}

function combineEnvAndNotes(envVar: string, notes: string): string {
  const cleanEnv = envVar
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "");
  const cleanNotes = notes.trim();
  if (!cleanEnv) return cleanNotes;
  return cleanNotes ? `ENV=${cleanEnv}\n${cleanNotes}` : `ENV=${cleanEnv}`;
}

function itemTypeIcon(type: VaultItemType) {
  switch (type) {
    case "api-key":
      return KeyRound;
    case "card":
      return CreditCard;
    case "address":
      return MapPin;
    default:
      return KeyRound;
  }
}

export function VaultSettingsSection({
  agents,
  vaultItems,
  onRefreshData,
  onNotify,
}: VaultSettingsSectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [totpPreview, setTotpPreview] = useState<Record<string, { code: string; remainingSeconds: number }>>(
    {},
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Close "+ New item" dropdown on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKey);
    };
  }, [menuOpen]);

  // Tick live 1s countdown for any active 2FA code preview
  const hasActiveOtp = Object.keys(totpPreview).length > 0;
  useEffect(() => {
    if (!hasActiveOtp) return;
    const timer = window.setInterval(() => {
      setTotpPreview((prev) => {
        const next: Record<string, { code: string; remainingSeconds: number }> = {};
        let changed = false;
        for (const [id, entry] of Object.entries(prev)) {
          if (entry.remainingSeconds > 1) {
            next[id] = { ...entry, remainingSeconds: entry.remainingSeconds - 1 };
            changed = true;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveOtp]);

  const itemTypeOptions: Array<{
    type: VaultItemType;
    label: string;
    hint: string;
    Icon: typeof KeyRound;
  }> = [
    {
      type: "login",
      label: t("Login", "Login"),
      hint: t("Website credentials & 2FA", "Kredensial situs & 2FA"),
      Icon: KeyRound,
    },
    {
      type: "api-key",
      label: t("API key", "Kunci API"),
      hint: t("Token & env variable", "Token & variabel env"),
      Icon: KeyRound,
    },
    {
      type: "card",
      label: t("Card", "Kartu"),
      hint: t("Card number & security code", "Nomor kartu & kode keamanan"),
      Icon: CreditCard,
    },
    {
      type: "address",
      label: t("Address or note", "Alamat atau catatan"),
      hint: t("Private text or address", "Teks pribadi atau alamat"),
      Icon: MapPin,
    },
  ];

  const getTypeLabel = (type: VaultItemType) => {
    switch (type) {
      case "api-key":
        return t("API key", "Kunci API");
      case "card":
        return t("Card", "Kartu");
      case "address":
        return t("Note", "Catatan");
      default:
        return t("Login", "Login");
    }
  };

  const agentMap = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);

  return (
    <div className="space-y-5">
      {/* Header + Explanation + Primary Cobalt CTA */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 max-w-2xl space-y-1.5">
          <h2 className="text-sm font-semibold text-[color:var(--k3-text-primary)]">
            {t("Saved items", "Item tersimpan")}
          </h2>
          <p className="text-xs leading-relaxed text-[color:var(--k3-text-secondary)]">
            {t(
              "Each item is for the agents that you choose. SapBot types passwords, card numbers and security codes into the page, so agents never see them. Agents read API keys from a file, not from the chat. All agents run as the same system user, so an agent can also read an API key file that is for other agents.",
              "Setiap item berlaku untuk agen yang Anda pilih. SapBot mengetikkan kata sandi, nomor kartu, dan kode keamanan ke halaman sehingga agen tidak pernah melihatnya. Agen membaca kunci API dari berkas, bukan dari obrolan. Semua agen berjalan dengan pengguna sistem yang sama, jadi sebuah agen juga dapat membaca berkas kunci API milik agen lain.",
            )}
          </p>
        </div>

        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            data-testid="vault-new-item-button"
            onClick={() => setMenuOpen((open) => !open)}
            className="sapbot-linear-cta flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold shadow-sm transition"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("New item", "Item baru")}</span>
            <ChevronDown
              className={`h-3.5 w-3.5 opacity-85 transition-transform ${menuOpen ? "rotate-180" : ""}`}
            />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              className="k3-elevated absolute right-0 top-full z-30 mt-1.5 w-56 rounded-2xl p-1.5 shadow-2xl"
            >
              {itemTypeOptions.map(({ type, label, hint, Icon }) => (
                <button
                  key={type}
                  type="button"
                  role="menuitem"
                  data-testid={`vault-new-${type}`}
                  onClick={() => {
                    setMenuOpen(false);
                    setModal({ kind: "create", itemType: type });
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left transition hover:bg-white/[0.06]"
                >
                  <span className="k3-surface flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[color:var(--k3-text-secondary)]">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold text-[color:var(--k3-text-primary)]">
                      {label}
                    </span>
                    <span className="block truncate text-[10px] text-[color:var(--k3-text-secondary)]">
                      {hint}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {/* Saved Items List / Empty State */}
      <div className="k3-surface overflow-hidden rounded-2xl">
        {vaultItems.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-[color:var(--k3-text-secondary)]">
            {t(
              "No saved items yet. Add a login or API key with New item.",
              "Belum ada item tersimpan. Tambahkan login atau kunci API dengan Item baru.",
            )}
          </div>
        ) : (
          <div className="divide-y divide-[color:var(--k3-border-subtle)]">
            {vaultItems.map((item) => {
              const Icon = itemTypeIcon(item.itemType);
              const otp = totpPreview[item.id];
              const envInfo = item.itemType === "api-key" ? parseEnvLineAndNotes(item.notes) : null;
              const scopedAgents = item.allowedAgentIds
                .map((id) => agentMap.get(id))
                .filter((a): a is Agent => Boolean(a));
              const previewAvatars =
                item.allowedAgentIds.length === 0 ? agents.slice(0, 3) : scopedAgents.slice(0, 3);
              const scopeLabel =
                item.allowedAgentIds.length === 0
                  ? t("All agents", "Semua agen")
                  : scopedAgents[0] && scopedAgents.length === 1
                    ? scopedAgents[0].name
                    : t(`${item.allowedAgentIds.length} agents`, `${item.allowedAgentIds.length} agen`);
              const subtitleParts = [
                item.username,
                item.domain && item.domain !== item.label ? item.domain : "",
              ].filter(Boolean);

              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs transition hover:bg-white/[0.02]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="k3-elevated flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[color:var(--k3-text-secondary)]">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-[color:var(--k3-text-primary)]">
                          {item.label}
                        </span>
                        <span className="k3-elevated rounded-md px-1.5 py-0.5 text-[10px] font-medium text-[color:var(--k3-text-secondary)]">
                          {getTypeLabel(item.itemType)}
                        </span>
                        {item.hasTotp ? (
                          <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                            2FA
                          </span>
                        ) : null}
                        {envInfo?.envVar ? (
                          <span className="k3-elevated rounded-md px-1.5 py-0.5 font-mono text-[10px] text-[color:var(--k3-text-secondary)]">
                            {envInfo.envVar}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-[color:var(--k3-text-secondary)]">
                        {subtitleParts.length > 0
                          ? subtitleParts.join(" · ")
                          : envInfo?.cleanNotes || item.notes || `ID: ${item.id.slice(0, 8)}`}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {item.hasTotp ? (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await window.sapbot.generateVaultTotp(item.id);
                            if (res) {
                              setTotpPreview((prev) => ({
                                ...prev,
                                [item.id]: {
                                  code: res.code,
                                  remainingSeconds: res.remainingSeconds,
                                },
                              }));
                              void navigator.clipboard?.writeText(res.code).catch(() => {});
                              onNotify(t(`Copied 2FA code ${res.code}`, `Kode 2FA ${res.code} disalin`));
                            }
                          } catch (err) {
                            onNotify(
                              err instanceof Error
                                ? err.message
                                : t("Failed to generate 2FA code.", "Gagal membuat kode 2FA."),
                            );
                          }
                        }}
                        className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
                      >
                        {otp ? `${otp.code} (${otp.remainingSeconds}s)` : t("2FA Code", "Kode 2FA")}
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => setModal({ kind: "edit", item })}
                      title={t("Configure agent access", "Atur akses agen")}
                      className="k3-cta-secondary flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] transition"
                    >
                      {previewAvatars.length > 0 ? (
                        <span className="flex items-center">
                          {previewAvatars.map((ag, idx) => (
                            <span
                              key={ag.id}
                              className={idx > 0 ? "-ml-1.5 rounded-full" : "rounded-full"}
                              style={{ boxShadow: "0 0 0 1.5px var(--sapbot-frame, #0e0f12)" }}
                            >
                              <BotAvatar
                                accent={ag.accent}
                                shape={ag.avatarShape}
                                color={ag.chatColor}
                                size={15}
                              />
                            </span>
                          ))}
                        </span>
                      ) : null}
                      <span className="max-w-[110px] truncate">{scopeLabel}</span>
                    </button>

                    <button
                      type="button"
                      aria-label={t(`Edit ${item.label}`, `Edit ${item.label}`)}
                      onClick={() => setModal({ kind: "edit", item })}
                      className="k3-row-hover rounded-lg p-1.5 text-[color:var(--k3-text-secondary)] transition hover:text-[color:var(--k3-text-primary)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>

                    {confirmDeleteId === item.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await window.sapbot.deleteVaultItem(item.id);
                              setConfirmDeleteId(null);
                              await onRefreshData();
                              onNotify(t("Removed vault item.", "Item brankas dihapus."));
                            } catch (err) {
                              onNotify(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to remove vault item.", "Gagal menghapus item brankas."),
                              );
                            }
                          }}
                          className="rounded-lg border border-rose-500/50 bg-rose-500/20 px-2 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30"
                        >
                          {t("Confirm", "Hapus")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="k3-cta-secondary rounded-lg px-2 py-1 text-[11px]"
                        >
                          {t("Cancel", "Batal")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={t(`Delete ${item.label}`, `Hapus ${item.label}`)}
                        onClick={() => setConfirmDeleteId(item.id)}
                        className="rounded-lg p-1.5 text-[color:var(--k3-text-secondary)] transition hover:bg-rose-500/10 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {modal ? (
        <VaultItemModal
          state={modal}
          agents={agents}
          onClose={() => setModal(null)}
          onSaved={async () => {
            setModal(null);
            await onRefreshData();
          }}
          onNotify={onNotify}
        />
      ) : null}
    </div>
  );
}

interface VaultItemModalProps {
  state: NonNullable<ModalState>;
  agents: Agent[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (msg: string) => void;
}

function VaultItemModal({
  state,
  agents,
  onClose,
  onSaved,
  onNotify,
}: VaultItemModalProps): React.JSX.Element {
  const { t } = useI18n();
  const baseId = useId();
  const isEdit = state.kind === "edit";
  const editingItem = state.kind === "edit" ? state.item : null;
  const itemType: VaultItemType = state.kind === "edit" ? state.item.itemType : state.itemType;

  const initialEnvAndNotes = useMemo(() => {
    if (!editingItem) return { envVar: "", cleanNotes: "" };
    if (editingItem.itemType === "api-key") {
      return parseEnvLineAndNotes(editingItem.notes);
    }
    return { envVar: "", cleanNotes: editingItem.notes };
  }, [editingItem]);

  const [label, setLabel] = useState(editingItem?.label ?? "");
  const [domain, setDomain] = useState(editingItem?.domain ?? "");
  const [username, setUsername] = useState(editingItem?.username ?? "");
  const [secret, setSecret] = useState("");
  const [envVar, setEnvVar] = useState(initialEnvAndNotes.envVar);
  const [notes, setNotes] = useState(initialEnvAndNotes.cleanNotes);
  const [showSecret, setShowSecret] = useState(false);

  const [totpOpen, setTotpOpen] = useState(false);
  const [totpSecret, setTotpSecret] = useState("");
  const [totpMode, setTotpMode] = useState<TotpDraftMode>("unchanged");

  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>(editingItem?.allowedAgentIds ?? []);
  const [agentScopeMode, setAgentScopeMode] = useState<"all" | "selected">(
    (editingItem?.allowedAgentIds?.length ?? 0) > 0 ? "selected" : "all",
  );
  const [agentPickerOpen, setAgentPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const Icon = itemTypeIcon(itemType);

  const modalTitle = useMemo(() => {
    if (isEdit) {
      switch (itemType) {
        case "api-key":
          return t("Edit API key", "Edit kunci API");
        case "card":
          return t("Edit card", "Edit kartu");
        case "address":
          return t("Edit address or note", "Edit alamat atau catatan");
        default:
          return t("Edit login", "Edit login");
      }
    }
    switch (itemType) {
      case "api-key":
        return t("New API key", "Kunci API baru");
      case "card":
        return t("New card", "Kartu baru");
      case "address":
        return t("New address or note", "Alamat atau catatan baru");
      default:
        return t("New login", "Login baru");
    }
  }, [isEdit, itemType, t]);

  const derivedLoginLabel = extractHostname(domain) || domain.trim() || username.trim() || label.trim();

  const missingRestrictedSelection = agentScopeMode === "selected" && selectedAgentIds.length === 0;

  const canSave = useMemo(() => {
    if (saving || missingRestrictedSelection) return false;
    if (isEdit) {
      if (itemType === "login") return derivedLoginLabel.length > 0;
      return label.trim().length > 0;
    }
    if (itemType === "login") {
      return secret.trim().length > 0 && derivedLoginLabel.length > 0;
    }
    return label.trim().length > 0 && secret.trim().length > 0;
  }, [derivedLoginLabel, isEdit, itemType, label, missingRestrictedSelection, saving, secret]);

  const selectedAgentsList = useMemo(() => {
    const set = new Set(selectedAgentIds);
    return agents.filter((a) => set.has(a.id));
  }, [agents, selectedAgentIds]);

  const avatarStack = agentScopeMode === "all" ? agents.slice(0, 3) : selectedAgentsList.slice(0, 3);
  const agentsSummaryText =
    agentScopeMode === "all"
      ? t("All agents", "Semua agen")
      : selectedAgentIds.length === 0
        ? t("No agents selected (pick at least 1)", "Belum memilih agen (pilih minimal 1)")
        : selectedAgentsList[0] && selectedAgentsList.length === 1
          ? selectedAgentsList[0].name
          : selectedAgentsList.length > 1
            ? `${selectedAgentsList
                .slice(0, 2)
                .map((a) => a.name)
                .join(", ")}${selectedAgentsList.length > 2 ? ` +${selectedAgentsList.length - 2}` : ""}`
            : t(`${selectedAgentIds.length} agents`, `${selectedAgentIds.length} agen`);

  const hasTotpConfigured =
    totpMode === "set"
      ? totpSecret.trim().length > 0
      : totpMode === "clear"
        ? false
        : Boolean(editingItem?.hasTotp);

  const toggleAgentId = (agentId: string) => {
    setAgentScopeMode("selected");
    setSelectedAgentIds((prev) =>
      prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId],
    );
  };

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!canSave) return;
    setSaving(true);
    try {
      const finalDomain =
        itemType === "login"
          ? extractHostname(domain) || domain.trim()
          : itemType === "api-key"
            ? domain.trim() || "api-key"
            : domain.trim();
      const finalLabel =
        itemType === "login"
          ? label.trim() ||
            (editingItem?.label && editingItem.label !== editingItem.domain && !domain.trim()
              ? editingItem.label
              : derivedLoginLabel)
          : label.trim();
      const finalNotes = itemType === "api-key" ? combineEnvAndNotes(envVar, notes) : notes.trim();

      if (isEdit && editingItem) {
        const totpPayload =
          totpMode === "clear"
            ? null
            : totpMode === "set" && totpSecret.trim()
              ? totpSecret.trim()
              : undefined;
        await window.sapbot.updateVaultItem({
          id: editingItem.id,
          label: finalLabel,
          itemType,
          username: username.trim(),
          domain: finalDomain,
          notes: finalNotes,
          ...(secret ? { secret } : {}),
          ...(totpPayload !== undefined ? { totpSecret: totpPayload } : {}),
          allowedAgentIds: agentScopeMode === "all" ? [] : selectedAgentIds,
        });
        onNotify(t("Vault item updated.", "Item brankas diperbarui."));
      } else {
        await window.sapbot.createVaultItem({
          label: finalLabel,
          itemType,
          username: username.trim(),
          secret,
          totpSecret: totpSecret.trim() || undefined,
          domain: finalDomain,
          notes: finalNotes,
          allowedAgentIds: agentScopeMode === "all" ? [] : selectedAgentIds,
        });
        onNotify(t("Saved item to Vault.", "Item disimpan ke Brankas."));
      }
      await onSaved();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("Failed to save vault item.", "Gagal menyimpan item brankas."),
      );
    } finally {
      setSaving(false);
    }
  };

  const fieldLabelClass = "mb-1.5 block text-xs font-medium text-[color:var(--k3-text-primary)]";
  const inputClass =
    "k3-input w-full rounded-xl px-3 py-2 text-sm placeholder:text-[color:var(--k3-text-tertiary)] focus:outline-none";

  return (
    <MotionDialog
      open={true}
      onClose={() => {
        if (!saving) onClose();
      }}
      panelClassName="flex max-h-[90vh] w-full max-w-[440px]"
      ariaLabel={modalTitle}
    >
      <form
        onSubmit={handleSubmit}
        data-testid="vault-item-modal"
        className="k3-elevated relative z-10 flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-5 pb-3">
          <div className="flex items-center gap-3">
            <span className="k3-surface flex h-8 w-8 items-center justify-center rounded-xl text-[color:var(--k3-text-secondary)]">
              <Icon className="h-4 w-4" />
            </span>
            <h3
              id={`${baseId}-title`}
              className="text-[15px] font-semibold text-[color:var(--k3-text-primary)]"
            >
              {modalTitle}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "Tutup")}
            className="k3-row-hover rounded-lg p-1.5 text-[color:var(--k3-text-secondary)] transition hover:text-[color:var(--k3-text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-2">
          {itemType === "login" ? (
            <>
              <div>
                <label htmlFor={`${baseId}-login-label`} className={fieldLabelClass}>
                  {t("Title (optional)", "Judul (opsional)")}
                </label>
                <input
                  id={`${baseId}-login-label`}
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={extractHostname(domain) || domain.trim() || "example.com"}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor={`${baseId}-website`} className={fieldLabelClass}>
                  {t("Website", "Situs web")}
                </label>
                <input
                  id={`${baseId}-website`}
                  type="text"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  placeholder="example.com"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor={`${baseId}-username`} className={fieldLabelClass}>
                  {t("Username or email", "Nama pengguna atau email")}
                </label>
                <input
                  id={`${baseId}-username`}
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="name@example.com"
                  className={inputClass}
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <label htmlFor={`${baseId}-label`} className={fieldLabelClass}>
                  {itemType === "api-key"
                    ? t("Service or key name", "Nama layanan atau kunci")
                    : itemType === "card"
                      ? t("Card name", "Nama kartu")
                      : t("Title", "Judul")}
                </label>
                <input
                  id={`${baseId}-label`}
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={
                    itemType === "api-key"
                      ? "OpenAI API"
                      : itemType === "card"
                        ? "Company Visa"
                        : t("Home office address", "Alamat kantor")
                  }
                  className={inputClass}
                />
              </div>

              {itemType === "api-key" ? (
                <div>
                  <label htmlFor={`${baseId}-env`} className={fieldLabelClass}>
                    {t("Environment variable (optional)", "Variabel lingkungan (opsional)")}
                  </label>
                  <input
                    id={`${baseId}-env`}
                    type="text"
                    value={envVar}
                    onChange={(e) => setEnvVar(e.target.value.toUpperCase())}
                    placeholder="OPENAI_API_KEY"
                    className={`${inputClass} font-mono`}
                  />
                </div>
              ) : (
                <div>
                  <label htmlFor={`${baseId}-holder`} className={fieldLabelClass}>
                    {itemType === "card"
                      ? t("Cardholder or last 4 digits", "Nama pemegang atau 4 digit terakhir")
                      : t("Recipient or contact", "Penerima atau kontak")}
                  </label>
                  <input
                    id={`${baseId}-holder`}
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={itemType === "card" ? "Jane Doe · •••• 4242" : "Jane Doe"}
                    className={inputClass}
                  />
                </div>
              )}
            </>
          )}

          {/* Secret / Password */}
          <div>
            <label htmlFor={`${baseId}-secret`} className={fieldLabelClass}>
              {itemType === "api-key"
                ? t("API key", "Kunci API")
                : itemType === "card"
                  ? t("Card number & security code", "Nomor kartu & kode keamanan")
                  : itemType === "address"
                    ? t("Address or protected detail", "Alamat atau detail terlindungi")
                    : t("Password", "Kata sandi")}
            </label>
            {itemType === "address" ? (
              <textarea
                id={`${baseId}-secret`}
                rows={2}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                onKeyDown={(e) => {
                  if (isSubmitShortcut(e)) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder={
                  isEdit
                    ? t("Leave blank to keep existing value", "Kosongkan untuk tetap memakai nilai lama")
                    : t("Street, city, postal code...", "Jalan, kota, kode pos...")
                }
                className={`${inputClass} resize-y`}
              />
            ) : (
              <div className="relative">
                <input
                  id={`${baseId}-secret`}
                  type={showSecret ? "text" : "password"}
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder={
                    isEdit
                      ? t("Leave blank to keep current secret", "Kosongkan untuk tetap memakai sandi lama")
                      : ""
                  }
                  className={`${inputClass} pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  aria-label={showSecret ? t("Hide secret", "Sembunyikan") : t("Show secret", "Tampilkan")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[color:var(--k3-text-secondary)] transition hover:text-[color:var(--k3-text-primary)]"
                >
                  {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            )}
          </div>

          {/* Two-step code section (for Login items, matching screenshot 4) */}
          {itemType === "login" ? (
            <div className="k3-surface rounded-xl p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="k3-elevated flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[color:var(--k3-text-secondary)]">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                      {t("Two-step code", "Kode dua langkah")}
                    </div>
                    <div className="text-[11px] text-[color:var(--k3-text-secondary)]">
                      {hasTotpConfigured
                        ? t(
                            "On. SapBot generates the code automatically.",
                            "Aktif. SapBot membuat kode otomatis.",
                          )
                        : t("Off. Agents ask you for the code.", "Mati. Agen meminta kode kepada Anda.")}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTotpOpen((open) => !open)}
                  className="k3-cta-secondary shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition"
                >
                  {totpOpen
                    ? t("Done", "Selesai")
                    : hasTotpConfigured
                      ? t("Edit", "Ubah")
                      : t("Set up", "Atur")}
                </button>
              </div>

              {totpOpen ? (
                <div className="mt-3 space-y-2 border-t border-[color:var(--k3-border-subtle)] pt-2.5">
                  <label
                    htmlFor={`${baseId}-totp`}
                    className="block text-[11px] text-[color:var(--k3-text-secondary)]"
                  >
                    {t(
                      "Paste TOTP secret key or otpauth:// URI",
                      "Tempel kunci rahasia TOTP atau URI otpauth://",
                    )}
                  </label>
                  <input
                    id={`${baseId}-totp`}
                    type="text"
                    value={totpSecret}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTotpSecret(val);
                      setTotpMode(
                        val.trim() ? "set" : isEdit && editingItem?.hasTotp ? "unchanged" : "clear",
                      );
                    }}
                    placeholder="JBSWY3DPEHPK3PXP / otpauth://totp/..."
                    className={`${inputClass} py-1.5 font-mono text-xs`}
                  />
                  {isEdit && editingItem?.hasTotp ? (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setTotpSecret("");
                          setTotpMode("clear");
                          setTotpOpen(false);
                        }}
                        className="text-[11px] font-medium text-rose-400 hover:text-rose-300"
                      >
                        {t("Turn off two-step code", "Matikan kode dua langkah")}
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Notes */}
          <div>
            <label htmlFor={`${baseId}-notes`} className={fieldLabelClass}>
              {t("Notes", "Catatan")}
            </label>
            <textarea
              id={`${baseId}-notes`}
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onKeyDown={(e) => {
                if (isSubmitShortcut(e)) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              className={`${inputClass} resize-y`}
            />
          </div>

          {/* Agents selector row */}
          <div>
            <div className={fieldLabelClass}>{t("Agents", "Agen")}</div>
            <button
              type="button"
              data-testid="vault-agents-picker-toggle"
              onClick={() => setAgentPickerOpen((open) => !open)}
              className="k3-cta-secondary flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-medium transition"
            >
              {avatarStack.length > 0 ? (
                <span className="flex items-center">
                  {avatarStack.map((ag, idx) => (
                    <span
                      key={ag.id}
                      className={idx > 0 ? "-ml-1.5 rounded-full" : "rounded-full"}
                      style={{ boxShadow: "0 0 0 2px var(--sapbot-surface, #141518)" }}
                    >
                      <BotAvatar accent={ag.accent} shape={ag.avatarShape} color={ag.chatColor} size={18} />
                    </span>
                  ))}
                </span>
              ) : null}
              <span className="truncate">{agentsSummaryText}</span>
            </button>

            {agentPickerOpen ? (
              <div className="k3-surface mt-2 max-h-44 space-y-1 overflow-y-auto rounded-xl p-1.5">
                <button
                  type="button"
                  data-testid="vault-agents-scope-all"
                  onClick={() => {
                    setAgentScopeMode("all");
                    setSelectedAgentIds([]);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition ${
                    agentScopeMode === "all"
                      ? "sapbot-active-row font-semibold"
                      : "k3-row-hover text-[color:var(--k3-text-secondary)]"
                  }`}
                >
                  <span>{t("All agents (recommended)", "Semua agen (disarankan)")}</span>
                  {agentScopeMode === "all" ? (
                    <Check className="h-3.5 w-3.5 text-[color:var(--k3-text-primary)]" />
                  ) : null}
                </button>
                <div className="px-2.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-[color:var(--k3-text-tertiary)]">
                  {t("Or restrict to specific agents", "Atau batasi ke agen tertentu")}
                </div>
                {agents.map((ag) => {
                  const checked = agentScopeMode === "selected" && selectedAgentIds.includes(ag.id);
                  return (
                    <button
                      key={ag.id}
                      type="button"
                      onClick={() => toggleAgentId(ag.id)}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition ${
                        checked
                          ? "sapbot-active-row font-medium"
                          : "k3-row-hover text-[color:var(--k3-text-secondary)]"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <BotAvatar accent={ag.accent} shape={ag.avatarShape} color={ag.chatColor} size={16} />
                        <span className="truncate">{ag.name}</span>
                      </span>
                      {checked ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[color:var(--k3-text-primary)]" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
            {missingRestrictedSelection ? (
              <div
                data-testid="vault-agents-empty-warning"
                className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200"
              >
                {t(
                  "No agents selected. Pick at least one agent, or explicitly switch back to All agents to widen access.",
                  "Belum memilih agen. Pilih minimal satu agen, atau beralih secara eksplisit ke Semua agen untuk membuka akses.",
                )}
              </div>
            ) : null}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-[color:var(--k3-border-subtle)] px-5 py-3.5">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="k3-row-hover sapbot-press rounded-xl px-3.5 py-2 text-xs font-medium text-[color:var(--k3-text-secondary)] transition hover:text-[color:var(--k3-text-primary)] disabled:opacity-50"
          >
            {t("Cancel", "Batal")}
          </button>
          <button
            type="submit"
            disabled={!canSave}
            data-testid="vault-save-button"
            className={`sapbot-press rounded-xl px-4 py-2 text-xs font-semibold transition ${
              canSave
                ? "sapbot-linear-cta shadow-sm"
                : "cursor-not-allowed bg-[var(--k3-bg-surface)] text-[color:var(--k3-text-tertiary)]"
            }`}
          >
            {saving ? t("Saving...", "Menyimpan...") : t("Save", "Simpan")}
          </button>
        </div>
      </form>
    </MotionDialog>
  );
}
