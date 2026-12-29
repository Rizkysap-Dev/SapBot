import { GOOGLE_WORKSPACE_FULL_SCOPES, type GoogleWorkspaceConnectorStatus } from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import { stripUnsafeInvisibleUnicode } from "../tools/external-content-guard.js";
import {
  type ExternalOAuthConnectorManager,
  maskClientId,
  type OAuthConnectorProviderSpec,
  type StoredExternalOAuthRecord,
} from "./external-oauth-connector.js";

export const GOOGLE_WORKSPACE_DEFAULT_SCOPES = GOOGLE_WORKSPACE_FULL_SCOPES;

export const GOOGLE_WORKSPACE_OAUTH_SPEC: OAuthConnectorProviderSpec = {
  connectorId: "google_workspace",
  storageKey: "google_workspace",
  authorizeEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth2.googleapis.com/token",
  defaultScopes: GOOGLE_WORKSPACE_DEFAULT_SCOPES,
  preferredLoopbackPort: 43820,
  supportsPkce: true,
  extraAuthorizeParams: {
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
  },
};

interface GmailHeader {
  name?: string;
  value?: string;
}

interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
}

function decodeBase64UrlUtf8(encoded?: string): string {
  if (!encoded) return "";
  const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf8");
}

function encodeBase64UrlUtf8(raw: string): string {
  return Buffer.from(raw, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function extractGmailBodyText(payload?: GmailPart): string {
  if (!payload) return "";
  if (payload.mimeType === "text/plain" && payload.body?.data) {
    return stripUnsafeInvisibleUnicode(decodeBase64UrlUtf8(payload.body.data)).sanitized;
  }
  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      const nested = extractGmailBodyText(part);
      if (nested.trim()) return nested;
    }
  }
  if (payload.body?.data) {
    const decoded = decodeBase64UrlUtf8(payload.body.data)
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return stripUnsafeInvisibleUnicode(decoded).sanitized;
  }
  return "";
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function buildRawRfc2822Email(params: {
  to: string;
  subject: string;
  body: string;
  cc?: string;
  bcc?: string;
}): string {
  const lines = [
    `To: ${sanitizeHeaderValue(params.to)}`,
    ...(params.cc?.trim() ? [`Cc: ${sanitizeHeaderValue(params.cc)}`] : []),
    ...(params.bcc?.trim() ? [`Bcc: ${sanitizeHeaderValue(params.bcc)}`] : []),
    `Subject: ${sanitizeHeaderValue(params.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    params.body,
  ];
  return encodeBase64UrlUtf8(lines.join("\r\n"));
}

/**
 * Native Google Workspace REST & OAuth2 connector covering Gmail, Google Calendar,
 * Google Drive, Docs, and Sheets without requiring external STDIO servers.
 */
export class GoogleWorkspaceConnectorService {
  constructor(
    private readonly db: SapBotDatabase,
    private readonly oauth: ExternalOAuthConnectorManager,
  ) {}

  async getStatus(): Promise<GoogleWorkspaceConnectorStatus> {
    const stored = this.oauth.getStoredRecord(GOOGLE_WORKSPACE_OAUTH_SPEC);
    const defaultRedirectUri = await this.oauth.resolveDefaultRedirectUri(GOOGLE_WORKSPACE_OAUTH_SPEC);
    if (!stored) {
      return {
        configured: false,
        connected: false,
        hasClientSecret: false,
        clientIdPreview: null,
        accountEmail: null,
        accountName: null,
        scopes: [...GOOGLE_WORKSPACE_DEFAULT_SCOPES],
        expiresAt: null,
        defaultRedirectUri,
        error: null,
        authState: "disconnected",
        reconnectRequired: false,
      };
    }

    let accountEmail = stored.accountEmail ?? null;
    let accountName = stored.accountName ?? null;
    let error: string | null = null;

    if (stored.accessToken && !accountEmail) {
      try {
        const res = await this.oauth.authorizedFetch(
          GOOGLE_WORKSPACE_OAUTH_SPEC,
          "https://openidconnect.googleapis.com/v1/userinfo",
        );
        if (res.ok) {
          const info = (await res.json()) as { email?: string; name?: string };
          accountEmail = info.email ?? null;
          accountName = info.name ?? null;
          // Re-read record AFTER authorizedFetch so a refreshed accessToken/expiresAt is never clobbered.
          const latestStored = this.oauth.getStoredRecord(GOOGLE_WORKSPACE_OAUTH_SPEC) ?? stored;
          const updated: StoredExternalOAuthRecord = {
            ...latestStored,
            accountEmail: accountEmail ?? undefined,
            accountName: accountName ?? undefined,
            updatedAt: new Date().toISOString(),
          };
          this.db.saveConnectorConfig(GOOGLE_WORKSPACE_OAUTH_SPEC.storageKey, updated);
        } else {
          await res.body?.cancel().catch(() => {});
        }
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
    }

    const current = this.oauth.getStoredRecord(GOOGLE_WORKSPACE_OAUTH_SPEC) ?? stored;
    const isExpiredWithoutRefresh = Boolean(
      current.accessToken &&
        typeof current.expiresAtMs === "number" &&
        current.expiresAtMs <= Date.now() &&
        !current.refreshToken,
    );
    const terminalAuthError = Boolean(current.lastAuthError);
    return {
      configured: Boolean(current.clientId),
      connected: Boolean(current.accessToken) && !isExpiredWithoutRefresh && !terminalAuthError,
      hasClientSecret: Boolean(current.clientSecret),
      clientIdPreview: maskClientId(current.clientId),
      accountEmail,
      accountName,
      scopes: current.scopes.length > 0 ? current.scopes : [...GOOGLE_WORKSPACE_DEFAULT_SCOPES],
      expiresAt: current.expiresAtMs ? new Date(current.expiresAtMs).toISOString() : null,
      defaultRedirectUri,
      error:
        error ??
        current.lastAuthError ??
        (isExpiredWithoutRefresh
          ? "Google Workspace OAuth token expired without a refresh token. Please reconnect."
          : null),
      authState:
        isExpiredWithoutRefresh || terminalAuthError
          ? "expired"
          : current.accessToken
            ? "connected"
            : current.clientId
              ? "ready"
              : "disconnected",
      reconnectRequired: isExpiredWithoutRefresh || terminalAuthError,
    };
  }

  // ---- Gmail ----

  async searchGmail(query: string, maxResults = 10): Promise<Array<Record<string, unknown>>> {
    const url = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
    if (query.trim()) url.searchParams.set("q", query.trim());
    url.searchParams.set("maxResults", String(Math.max(1, Math.min(25, maxResults))));
    const listRes = await this.oauth.authorizedFetch(GOOGLE_WORKSPACE_OAUTH_SPEC, url.toString());
    if (!listRes.ok) {
      throw new Error(
        `Gmail search failed (HTTP ${listRes.status}): ${(await listRes.text()).slice(0, 300)}`,
      );
    }
    const listJson = (await listRes.json()) as { messages?: Array<{ id?: string; threadId?: string }> };
    const refs = (listJson.messages ?? []).slice(0, 15);
    const items: Array<Record<string, unknown>> = [];
    for (const ref of refs) {
      if (!ref.id) continue;
      const metaUrl = new URL(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}`,
      );
      metaUrl.searchParams.set("format", "metadata");
      for (const h of ["Subject", "From", "To", "Date"]) {
        metaUrl.searchParams.append("metadataHeaders", h);
      }
      const msgRes = await this.oauth.authorizedFetch(GOOGLE_WORKSPACE_OAUTH_SPEC, metaUrl.toString());
      if (!msgRes.ok) {
        await msgRes.body?.cancel().catch(() => {});
        continue;
      }
      const msgJson = (await msgRes.json()) as {
        id?: string;
        threadId?: string;
        snippet?: string;
        payload?: { headers?: GmailHeader[] };
      };
      const headerMap: Record<string, string> = {};
      for (const hdr of msgJson.payload?.headers ?? []) {
        if (hdr.name && hdr.value) headerMap[hdr.name.toLowerCase()] = hdr.value;
      }
      items.push({
        id: msgJson.id ?? ref.id,
        threadId: msgJson.threadId ?? ref.threadId,
        subject: headerMap.subject ?? "(no subject)",
        from: headerMap.from ?? "",
        to: headerMap.to ?? "",
        date: headerMap.date ?? "",
        snippet: msgJson.snippet ?? "",
      });
    }
    return items;
  }

  async readGmailMessage(messageId: string): Promise<Record<string, unknown>> {
    const url = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`;
    const res = await this.oauth.authorizedFetch(GOOGLE_WORKSPACE_OAUTH_SPEC, url);
    if (!res.ok) {
      throw new Error(`Gmail read failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
    }
    const json = (await res.json()) as {
      id?: string;
      threadId?: string;
      snippet?: string;
      labelIds?: string[];
      payload?: GmailPart & { headers?: GmailHeader[] };
    };
    const headerMap: Record<string, string> = {};
    for (const hdr of json.payload?.headers ?? []) {
      if (hdr.name && hdr.value) headerMap[hdr.name.toLowerCase()] = hdr.value;
    }
    const body = extractGmailBodyText(json.payload).slice(0, 16_000);
    return {
      id: json.id ?? messageId,
      threadId: json.threadId,
      labels: json.labelIds ?? [],
      subject: headerMap.subject ?? "(no subject)",
      from: headerMap.from ?? "",
      to: headerMap.to ?? "",
      date: headerMap.date ?? "",
      body: body || json.snippet || "",
    };
  }

  async createGmailDraft(input: {
    to: string;
    subject: string;
    body: string;
    cc?: string;
    bcc?: string;
    threadId?: string;
  }): Promise<Record<string, unknown>> {
    const raw = buildRawRfc2822Email(input);
    const res = await this.oauth.authorizedFetch(
      GOOGLE_WORKSPACE_OAUTH_SPEC,
      "https://gmail.googleapis.com/gmail/v1/users/me/drafts",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            raw,
            ...(input.threadId?.trim() ? { threadId: input.threadId.trim() } : {}),
          },
        }),
      },
    );
    if (!res.ok) {
      throw new Error(`Gmail draft failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async sendGmail(input: {
    to: string;
    subject: string;
    body: string;
    cc?: string;
    bcc?: string;
    threadId?: string;
    draftId?: string;
  }): Promise<Record<string, unknown>> {
    if (input.draftId?.trim()) {
      const res = await this.oauth.authorizedFetch(
        GOOGLE_WORKSPACE_OAUTH_SPEC,
        "https://gmail.googleapis.com/gmail/v1/users/me/drafts/send",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: input.draftId.trim() }),
        },
      );
      if (!res.ok) {
        throw new Error(`Gmail draft send failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
      }
      return (await res.json()) as Record<string, unknown>;
    }

    const raw = buildRawRfc2822Email(input);
    const res = await this.oauth.authorizedFetch(
      GOOGLE_WORKSPACE_OAUTH_SPEC,
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          raw,
          ...(input.threadId?.trim() ? { threadId: input.threadId.trim() } : {}),
        }),
      },
    );
    if (!res.ok) {
      throw new Error(`Gmail send failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  // ---- Google Calendar ----

  async listCalendarEvents(input: {
    calendarId?: string;
    timeMin?: string;
    timeMax?: string;
    query?: string;
    maxResults?: number;
  }): Promise<Array<Record<string, unknown>>> {
    const calId = input.calendarId?.trim() || "primary";
    const url = new URL(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events`,
    );
    url.searchParams.set("singleEvents", "true");
    url.searchParams.set("orderBy", "startTime");
    url.searchParams.set("timeMin", input.timeMin?.trim() || new Date().toISOString());
    if (input.timeMax?.trim()) url.searchParams.set("timeMax", input.timeMax.trim());
    if (input.query?.trim()) url.searchParams.set("q", input.query.trim());
    url.searchParams.set("maxResults", String(Math.max(1, Math.min(50, input.maxResults ?? 15))));

    const res = await this.oauth.authorizedFetch(GOOGLE_WORKSPACE_OAUTH_SPEC, url.toString());
    if (!res.ok) {
      throw new Error(`Calendar list failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
    }
    const json = (await res.json()) as { items?: Array<Record<string, unknown>> };
    return (json.items ?? []).map((ev) => ({
      id: ev.id,
      summary: ev.summary ?? "(untitled)",
      start: ev.start,
      end: ev.end,
      location: ev.location,
      status: ev.status,
      htmlLink: ev.htmlLink,
      attendees: Array.isArray(ev.attendees)
        ? ev.attendees.map((a) => (a as Record<string, unknown>).email).filter(Boolean)
        : [],
    }));
  }

  async createCalendarEvent(input: {
    calendarId?: string;
    summary: string;
    startIso: string;
    endIso: string;
    description?: string;
    location?: string;
    attendees?: string[];
  }): Promise<Record<string, unknown>> {
    const calId = input.calendarId?.trim() || "primary";
    const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events`;
    const body = {
      summary: input.summary,
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      ...(input.location?.trim() ? { location: input.location.trim() } : {}),
      start: { dateTime: input.startIso },
      end: { dateTime: input.endIso },
      ...(input.attendees && input.attendees.length > 0
        ? { attendees: input.attendees.map((email) => ({ email: email.trim() })) }
        : {}),
    };
    const res = await this.oauth.authorizedFetch(GOOGLE_WORKSPACE_OAUTH_SPEC, url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(`Calendar create failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  // ---- Google Drive, Docs & Sheets ----

  async searchDriveFiles(input: {
    query?: string;
    mimeType?: string;
    maxResults?: number;
  }): Promise<Array<Record<string, unknown>>> {
    const url = new URL("https://www.googleapis.com/drive/v3/files");
    const qParts = ["trashed = false"];
    if (input.query?.trim()) {
      const escaped = input.query.trim().replace(/\\/g, "\\\\").replace(/'/g, "\\'");
      qParts.push(`(name contains '${escaped}' or fullText contains '${escaped}')`);
    }
    if (input.mimeType?.trim()) {
      const escapedMime = input.mimeType.trim().replace(/\\/g, "\\\\").replace(/'/g, "\\'");
      qParts.push(`mimeType = '${escapedMime}'`);
    }
    url.searchParams.set("q", qParts.join(" and "));
    url.searchParams.set("pageSize", String(Math.max(1, Math.min(30, input.maxResults ?? 15))));
    url.searchParams.set("fields", "files(id,name,mimeType,modifiedTime,webViewLink,size)");

    const res = await this.oauth.authorizedFetch(GOOGLE_WORKSPACE_OAUTH_SPEC, url.toString());
    if (!res.ok) {
      throw new Error(`Drive search failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
    }
    const json = (await res.json()) as { files?: Array<Record<string, unknown>> };
    return json.files ?? [];
  }

  async readDriveFile(fileId: string, maxChars = 16_000): Promise<Record<string, unknown>> {
    const metaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,modifiedTime,webViewLink,size`;
    const metaRes = await this.oauth.authorizedFetch(GOOGLE_WORKSPACE_OAUTH_SPEC, metaUrl);
    if (!metaRes.ok) {
      throw new Error(
        `Drive metadata failed (HTTP ${metaRes.status}): ${(await metaRes.text()).slice(0, 300)}`,
      );
    }
    const meta = (await metaRes.json()) as {
      id?: string;
      name?: string;
      mimeType?: string;
      webViewLink?: string;
    };

    const mimeType = meta.mimeType ?? "";
    let downloadUrl: string;
    if (mimeType === "application/vnd.google-apps.document") {
      downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text/plain`;
    } else if (mimeType === "application/vnd.google-apps.spreadsheet") {
      downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text/csv`;
    } else if (mimeType === "application/vnd.google-apps.presentation") {
      downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text/plain`;
    } else {
      downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
    }

    const contentRes = await this.oauth.authorizedFetch(GOOGLE_WORKSPACE_OAUTH_SPEC, downloadUrl);
    if (!contentRes.ok) {
      throw new Error(
        `Drive content read failed (HTTP ${contentRes.status}): ${(await contentRes.text()).slice(0, 300)}`,
      );
    }
    const clampedMaxChars = Math.max(200, Math.min(32_000, maxChars));
    const maxBytes = Math.min(512 * 1024, clampedMaxChars * 4 + 4096);
    let rawText = "";
    if (contentRes.body) {
      const reader = contentRes.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      try {
        while (totalBytes < maxBytes) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const remaining = maxBytes - totalBytes;
          if (value.byteLength > remaining) {
            chunks.push(value.subarray(0, remaining));
            totalBytes += remaining;
            await reader.cancel().catch(() => {});
            break;
          }
          chunks.push(value);
          totalBytes += value.byteLength;
        }
      } finally {
        reader.releaseLock();
      }
      rawText = Buffer.concat(chunks).toString("utf8");
    } else {
      rawText = await contentRes.text();
    }
    return {
      id: meta.id ?? fileId,
      name: meta.name ?? "",
      mimeType,
      webViewLink: meta.webViewLink,
      content: rawText.slice(0, clampedMaxChars),
    };
  }

  async createGoogleDoc(input: { title: string; content?: string }): Promise<Record<string, unknown>> {
    const createRes = await this.oauth.authorizedFetch(
      GOOGLE_WORKSPACE_OAUTH_SPEC,
      "https://docs.googleapis.com/v1/documents",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: input.title }),
      },
    );
    if (!createRes.ok) {
      throw new Error(
        `Google Docs create failed (HTTP ${createRes.status}): ${(await createRes.text()).slice(0, 300)}`,
      );
    }
    const doc = (await createRes.json()) as { documentId?: string; title?: string };
    if (doc.documentId && input.content?.trim()) {
      const updateRes = await this.oauth.authorizedFetch(
        GOOGLE_WORKSPACE_OAUTH_SPEC,
        `https://docs.googleapis.com/v1/documents/${encodeURIComponent(doc.documentId)}:batchUpdate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requests: [
              {
                insertText: {
                  location: { index: 1 },
                  text: input.content,
                },
              },
            ],
          }),
        },
      );
      if (!updateRes.ok) {
        const errDetail = (await updateRes.text().catch(() => "")).slice(0, 300);
        throw new Error(
          `Google Docs content insert failed for document "${doc.documentId}" (HTTP ${updateRes.status}): ${errDetail}`,
        );
      }
      await updateRes.body?.cancel().catch(() => {});
    }
    return {
      documentId: doc.documentId,
      title: doc.title ?? input.title,
      url: doc.documentId ? `https://docs.google.com/document/d/${doc.documentId}/edit` : undefined,
    };
  }

  async appendGoogleSheetValues(input: {
    spreadsheetId: string;
    range: string;
    values: Array<Array<string | number | boolean>>;
  }): Promise<Record<string, unknown>> {
    const url = new URL(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(input.spreadsheetId)}/values/${encodeURIComponent(input.range)}:append`,
    );
    url.searchParams.set("valueInputOption", "USER_ENTERED");
    const res = await this.oauth.authorizedFetch(GOOGLE_WORKSPACE_OAUTH_SPEC, url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values: input.values }),
    });
    if (!res.ok) {
      throw new Error(
        `Google Sheets append failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`,
      );
    }
    return (await res.json()) as Record<string, unknown>;
  }
}
