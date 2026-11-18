import type { SapBotDesktopApi } from "../../shared/desktop-api.js";

declare global {
  interface Window {
    sapbot: SapBotDesktopApi;
  }
}
