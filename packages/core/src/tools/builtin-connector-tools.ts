import { ExternalOAuthConnectorManager } from "../services/external-oauth-connector.js";
import { GoogleWorkspaceConnectorService } from "../services/google-workspace-connector.js";
import { LinkedInConnectorService } from "../services/linkedin-connector.js";
import type { BuiltinTool, BuiltinToolDeps } from "./builtin-types";

function resolveServices(deps: BuiltinToolDeps): {
  google: GoogleWorkspaceConnectorService;
  linkedin: LinkedInConnectorService;
} {
  if (deps.googleWorkspace && deps.linkedIn) {
    return { google: deps.googleWorkspace, linkedin: deps.linkedIn };
  }
  const oauth = new ExternalOAuthConnectorManager(deps.db);
  return {
    google: deps.googleWorkspace ?? new GoogleWorkspaceConnectorService(deps.db, oauth),
    linkedin: deps.linkedIn ?? new LinkedInConnectorService(deps.db, oauth),
  };
}

/**
 * Registers native Google Workspace and LinkedIn connector tools. Read tools are
 * automatically screened for prompt injection; outbound send/publish/delete tools
 * are gated by mandatory Owner confirmation cards.
 */
export function createConnectorTools(deps: BuiltinToolDeps): BuiltinTool[] {
  const { google, linkedin } = resolveServices(deps);

  return [
    {
      name: "gmail_search",
      description:
        "Search messages in the connected Gmail account (e.g. 'is:unread', 'from:alice@acme.com', 'invoice').",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Gmail search query string." },
          maxResults: { type: "number", description: "Max messages to return (1-25, default 10)." },
        },
        required: ["query"],
      },
      execute: async (args) => {
        const items = await google.searchGmail(
          String(args.query ?? ""),
          typeof args.maxResults === "number" ? args.maxResults : 10,
        );
        return JSON.stringify(items, null, 2);
      },
    },
    {
      name: "gmail_read",
      description: "Read the headers and body text of a specific Gmail message by ID.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          messageId: { type: "string", description: "Gmail message ID returned by gmail_search." },
        },
        required: ["messageId"],
      },
      execute: async (args) => {
        const msg = await google.readGmailMessage(String(args.messageId ?? ""));
        return JSON.stringify(msg, null, 2);
      },
    },
    {
      name: "gmail_create_draft",
      description: "Create a Gmail draft without sending it.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          to: { type: "string", description: "Recipient email address(es)." },
          subject: { type: "string", description: "Email subject line." },
          body: { type: "string", description: "Plain text email body." },
          cc: { type: "string", description: "Optional CC addresses." },
          bcc: { type: "string", description: "Optional BCC addresses." },
          threadId: { type: "string", description: "Optional Gmail threadId to reply in-thread." },
        },
        required: ["to", "subject", "body"],
      },
      execute: async (args) => {
        const draft = await google.createGmailDraft({
          to: String(args.to ?? ""),
          subject: String(args.subject ?? ""),
          body: String(args.body ?? ""),
          cc: typeof args.cc === "string" ? args.cc : undefined,
          bcc: typeof args.bcc === "string" ? args.bcc : undefined,
          threadId: typeof args.threadId === "string" ? args.threadId : undefined,
        });
        return JSON.stringify(draft, null, 2);
      },
    },
    {
      name: "gmail_send",
      description:
        "Send an email via connected Gmail (either direct or by draftId). Always triggers a mandatory confirmation card before delivery.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          to: { type: "string", description: "Recipient email address(es)." },
          subject: { type: "string", description: "Email subject line." },
          body: { type: "string", description: "Plain text email body." },
          cc: { type: "string", description: "Optional CC addresses." },
          bcc: { type: "string", description: "Optional BCC addresses." },
          threadId: { type: "string", description: "Optional Gmail threadId." },
          draftId: { type: "string", description: "Optional existing draftId to send directly." },
        },
        required: ["to", "subject", "body"],
      },
      execute: async (args) => {
        const sent = await google.sendGmail({
          to: String(args.to ?? ""),
          subject: String(args.subject ?? ""),
          body: String(args.body ?? ""),
          cc: typeof args.cc === "string" ? args.cc : undefined,
          bcc: typeof args.bcc === "string" ? args.bcc : undefined,
          threadId: typeof args.threadId === "string" ? args.threadId : undefined,
          draftId: typeof args.draftId === "string" ? args.draftId : undefined,
        });
        return JSON.stringify(sent, null, 2);
      },
    },
    {
      name: "gcal_list_events",
      description: "List upcoming or range-filtered events from connected Google Calendar.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          calendarId: { type: "string", description: "Calendar ID (default 'primary')." },
          timeMin: { type: "string", description: "ISO 8601 lower time bound (defaults to now)." },
          timeMax: { type: "string", description: "ISO 8601 upper time bound." },
          query: { type: "string", description: "Optional free-text filter." },
          maxResults: { type: "number", description: "Max events to return (1-50, default 15)." },
        },
      },
      execute: async (args) => {
        const events = await google.listCalendarEvents({
          calendarId: typeof args.calendarId === "string" ? args.calendarId : undefined,
          timeMin: typeof args.timeMin === "string" ? args.timeMin : undefined,
          timeMax: typeof args.timeMax === "string" ? args.timeMax : undefined,
          query: typeof args.query === "string" ? args.query : undefined,
          maxResults: typeof args.maxResults === "number" ? args.maxResults : undefined,
        });
        return JSON.stringify(events, null, 2);
      },
    },
    {
      name: "gcal_create_event",
      description:
        "Create an event in connected Google Calendar (triggers confirmation card when attendees are invited).",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          calendarId: { type: "string", description: "Calendar ID (default 'primary')." },
          summary: { type: "string", description: "Event title." },
          startIso: { type: "string", description: "Event start ISO 8601 datetime with offset." },
          endIso: { type: "string", description: "Event end ISO 8601 datetime with offset." },
          description: { type: "string", description: "Optional event notes." },
          location: { type: "string", description: "Optional event location or meeting link." },
          attendees: {
            type: "array",
            items: { type: "string" },
            description: "Optional attendee email addresses.",
          },
        },
        required: ["summary", "startIso", "endIso"],
      },
      execute: async (args) => {
        const attendees = Array.isArray(args.attendees)
          ? args.attendees.map((v) => String(v)).filter(Boolean)
          : undefined;
        const created = await google.createCalendarEvent({
          calendarId: typeof args.calendarId === "string" ? args.calendarId : undefined,
          summary: String(args.summary ?? ""),
          startIso: String(args.startIso ?? ""),
          endIso: String(args.endIso ?? ""),
          description: typeof args.description === "string" ? args.description : undefined,
          location: typeof args.location === "string" ? args.location : undefined,
          attendees,
        });
        return JSON.stringify(created, null, 2);
      },
    },
    {
      name: "gdrive_search",
      description: "Search files, Google Docs, and Google Sheets in connected Google Drive.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search keyword matching file name or text." },
          mimeType: { type: "string", description: "Optional Google Drive MIME filter." },
          maxResults: { type: "number", description: "Max files to return (1-30, default 15)." },
        },
      },
      execute: async (args) => {
        const files = await google.searchDriveFiles({
          query: typeof args.query === "string" ? args.query : undefined,
          mimeType: typeof args.mimeType === "string" ? args.mimeType : undefined,
          maxResults: typeof args.maxResults === "number" ? args.maxResults : undefined,
        });
        return JSON.stringify(files, null, 2);
      },
    },
    {
      name: "gdrive_read",
      description: "Read or export the text/CSV contents of a Google Drive file, Doc, or Sheet by ID.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          fileId: { type: "string", description: "Google Drive file ID." },
          maxChars: { type: "number", description: "Max characters to read (default 16000)." },
        },
        required: ["fileId"],
      },
      execute: async (args) => {
        const file = await google.readDriveFile(
          String(args.fileId ?? ""),
          typeof args.maxChars === "number" ? args.maxChars : 16_000,
        );
        return JSON.stringify(file, null, 2);
      },
    },
    {
      name: "gdrive_create_doc",
      description: "Create a new Google Doc with optional initial body text.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Document title." },
          content: { type: "string", description: "Optional initial plain text content." },
        },
        required: ["title"],
      },
      execute: async (args) => {
        const doc = await google.createGoogleDoc({
          title: String(args.title ?? ""),
          content: typeof args.content === "string" ? args.content : undefined,
        });
        return JSON.stringify(doc, null, 2);
      },
    },
    {
      name: "gsheets_append_rows",
      description: "Append rows into a Google Sheets spreadsheet range.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          spreadsheetId: { type: "string", description: "Google Sheets spreadsheet ID." },
          range: { type: "string", description: "A1 range such as 'Sheet1!A1:D1'." },
          values: {
            type: "array",
            items: { type: "array", items: { type: "string" } },
            description: "2D array of rows to append.",
          },
        },
        required: ["spreadsheetId", "range", "values"],
      },
      execute: async (args) => {
        const rows = Array.isArray(args.values)
          ? args.values.map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? "")) : []))
          : [];
        const res = await google.appendGoogleSheetValues({
          spreadsheetId: String(args.spreadsheetId ?? ""),
          range: String(args.range ?? ""),
          values: rows,
        });
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "linkedin_get_profile",
      description: "Fetch the authenticated LinkedIn member profile and URN.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {},
      },
      execute: async () => {
        const profile = await linkedin.getProfile();
        return JSON.stringify(profile, null, 2);
      },
    },
    {
      name: "linkedin_create_post",
      description:
        "Publish a post to the connected LinkedIn profile. Always requires explicit Owner confirmation card before publishing.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "Post commentary body text." },
          visibility: {
            type: "string",
            enum: ["PUBLIC", "CONNECTIONS"],
            description: "Audience visibility (default PUBLIC).",
          },
          articleUrl: { type: "string", description: "Optional article URL attachment." },
          articleTitle: { type: "string", description: "Optional article title." },
        },
        required: ["text"],
      },
      execute: async (args) => {
        const result = await linkedin.createPost({
          text: String(args.text ?? ""),
          visibility: args.visibility === "CONNECTIONS" ? "CONNECTIONS" : "PUBLIC",
          articleUrl: typeof args.articleUrl === "string" ? args.articleUrl : undefined,
          articleTitle: typeof args.articleTitle === "string" ? args.articleTitle : undefined,
        });
        return JSON.stringify(result, null, 2);
      },
    },
    {
      name: "linkedin_delete_post",
      description:
        "Delete an existing LinkedIn post by URN. Always requires explicit destructive confirmation card.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          postUrn: { type: "string", description: "LinkedIn post URN to delete." },
        },
        required: ["postUrn"],
      },
      execute: async (args) => {
        const result = await linkedin.deletePost(String(args.postUrn ?? ""));
        return JSON.stringify(result, null, 2);
      },
    },
  ];
}
