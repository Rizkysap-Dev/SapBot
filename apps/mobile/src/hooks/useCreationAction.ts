import { useLayoutEffect, useMemo, useState } from "react";
import { type AdminPinPrompt, BridgeHttpError, type SapBotMobileClient } from "../client";
import { useOptionalAppPinLock } from "../components/AppPinLockGate";
import { isAdminPinUnconfiguredError } from "../components/agents/shared";
import { useHost } from "../context/HostContext";
import { useI18n } from "../i18n";

interface Options<T> {
  client: SapBotMobileClient | null;
  visible: boolean;
  draftKey: string;
  label: string;
  isVpsHost: boolean;
  requireAgentPin?: boolean;
  validationError?: string;
  fallbackError: string;
  create: (
    client: SapBotMobileClient,
    pin: string | undefined,
    prompt: AdminPinPrompt,
    confirmed: boolean,
  ) => Promise<T>;
  onCreated: (value: T) => void | Promise<void>;
  onClose: () => void;
}

export function useCreationAction<T extends { id: string }>(options: Options<T>) {
  const { client, visible, draftKey } = options;
  const { sessionAdminPin, pendingAdminPinChallenge, requestAdminUnlock } = useHost();
  const locked = Boolean(useOptionalAppPinLock()?.locked);
  const { strings } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Editing invalidates the PIN retry. Keep the submit guard until any
  // already dispatched request settles, even if the user changes the draft.
  const form = useMemo(
    () => ({
      client,
      visible,
      mounted: false,
      pending: null as AbortController | null,
    }),
    [client, visible],
  );
  const draft = useMemo(
    () => ({
      form,
      locked,
      draftKey,
      active: false,
      pin: "",
      latest: null as Options<T> | null,
    }),
    [form, locked, draftKey],
  );

  useLayoutEffect(() => {
    form.mounted = true;
    setBusy(false);
    return () => {
      form.mounted = false;
    };
  }, [form]);

  useLayoutEffect(() => {
    draft.active = draft.form.visible && !draft.locked;
    setError(null);
    return () => {
      draft.active = false;
      draft.pin = "";
      draft.form.pending?.abort();
      draft.latest = null;
    };
  }, [draft]);

  useLayoutEffect(() => {
    draft.pin = draft.active ? sessionAdminPin.trim() : "";
    draft.latest = options;
  });

  function close() {
    if (!draft.active) return;
    draft.active = false;
    form.pending?.abort();
    draft.latest?.onClose();
  }

  async function submit() {
    const current = draft.latest;
    if (!draft.active || !form.client || !current || form.pending) return;
    if (current.validationError) {
      setError(current.validationError);
      return;
    }
    const controller = new AbortController();
    form.pending = controller;
    setBusy(true);
    setError(null);
    const prompt = { label: current.label, signal: controller.signal, onCancel: () => controller.abort() };
    try {
      let pin = draft.pin || undefined;
      // Keep the existing privileged-agent gate before sending the payload.
      const confirmFirst = Boolean(current.requireAgentPin && !pin);
      if (confirmFirst) {
        const result = await requestAdminUnlock({
          path: "/api/agents",
          method: "POST",
          tier: "critical",
          prompt,
        });
        if (!result?.pin || controller.signal.aborted) return;
        pin = result.pin;
      }
      const created = await current.create(form.client, pin, prompt, confirmFirst);
      if (!draft.active || controller.signal.aborted) return;
      if (!created?.id) throw new Error(current.fallbackError);
      await draft.latest?.onCreated(created);
      close();
    } catch (err) {
      if (!draft.active || controller.signal.aborted) return;
      if (
        isAdminPinUnconfiguredError(err) ||
        (err instanceof BridgeHttpError && err.code === "ADMIN_PIN_NOT_CONFIGURED")
      ) {
        setError(current.isVpsHost ? strings.hubBotPinUnsetVps : strings.hubBotPinUnsetMac);
      } else {
        setError(err instanceof Error ? err.message : current.fallbackError);
      }
    } finally {
      form.pending = null;
      if (form.mounted) setBusy(false);
    }
  }

  return {
    showSheet: visible && !locked && !pendingAdminPinChallenge,
    busy,
    error,
    setError,
    submit,
    close,
    isCurrent: () => draft.active,
  };
}
