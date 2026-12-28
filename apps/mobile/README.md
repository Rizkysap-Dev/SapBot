# SapBot Mobile Companion (`@sapbot/mobile`)

Native iOS and Android companion built with **Expo SDK 58** and **React Native** for managing local Mac and 24/7 Linux VPS **SapBot** hosts over Wi-Fi LAN, Tailscale, or Caddy HTTPS.

## Highlights

- **Scan-to-Pair & Multi-Host Switching**: Pair via `sapbot://pair?...#token=...&env=...` QR codes with `EnvironmentId` verification, fastest-route probing, and strict HTTPS enforcement for public endpoints.
- **Biometric & Admin PIN Protection**: Face ID / Touch ID / Android Biometrics lock (`expo-local-authentication`) and `expo-secure-store` encrypted per-host Remote Admin PIN storage.
- **Full Chat & Team Channels Parity**: Live streaming Markdown, native SVG charts (`bar`/`line`/`pie`), LaTeX math formatting, syntax-highlighted code blocks, Mermaid diagrams, interactive `a2ui` cards, tappable workspace file previews, voice dictation, quote-reply, and turn checkpoint undo.
- **Workspace Hub**: Built-in **Daily Brief** viewer & generator, full **Kanban Board** CRUD (create, edit, direct status chips, delete), **Swarm** monitor & launcher, **Knowledge Base RAG** search/re-index, and **Canvas Artifacts** editor.
- **Remote Desktop** streams a VPS or Mac display over H.264 with JPEG fallback. The app uses the shared biometric or Security PIN prompt when the host requires authorization.

## Remote Desktop controls

Use the top bar to switch targets, rotate the canvas, or hide the controls. Tap the sliders icon to bring the controls back.

- **Touch** places the pointer where you tap. **Trackpad** moves it relative to your finger. Tap to click, double-tap to open, or hold briefly to right-click. To drag, hold the second tap and move your finger.
- **Two fingers** scroll in either direction. Pinch to zoom up to 5×. Tap with two fingers to right-click or double-tap with three fingers to reset zoom.
- **Keyboard** sends each edit directly to the selected target. Cmd and Ctrl apply to the next key. Swipe the shortcut row for arrows. Paste sends the phone clipboard to the remote app.
- **Apps** opens the launcher. **Ask Sap** sends an instruction with the target name to the displayed agent. Check the recipient before sending.
- **More** contains monitor selection, frame rate (4–30 FPS), zoom presets, clipboard transfers, shortcuts, and the gesture guide. The Mac Node disconnect action appears only when controlling a Mac Node.

## Offline chat delivery

Check **Inbox → Offline Outbox** on the original paired host after a network failure. Each host has room for 40 queued messages. If the queue is full or storage fails, the composer keeps your current draft. The browser preview stores its queue in memory only.

On reconnect, the app retries in order when the host supports message receipts. A missing or mismatched receipt stops the queue. Messages migrated from earlier versions and deliveries attempted without confirmed receipt support need manual review. Check the conversation first. Remove messages already received, then confirm **Retry All** for the remaining messages on this host. Removing an item cannot cancel a request already in flight.

The first read migrates matching messages to separate host keys. Older app versions cannot read the new queues. Resolve outstanding messages before downgrading.

## Local Development

```bash
# From repository root
bun install

# Typecheck Mobile workspace
bun run typecheck:mobile

# Run Mobile unit tests
bun test apps/mobile/src/__tests__/

# Start Expo Metro dev server
bun --cwd apps/mobile start --clear
```

## Security & Transport Rules

- Public host addresses require `https://`; cleartext `http://` is permitted only on loopback (`127.0.0.1` / `localhost`), RFC 1918 LAN, or Tailscale `100.64.0.0/10` ranges.
- Remote Admin PINs are never persisted in plaintext and are gated by OS biometrics when enabled.
