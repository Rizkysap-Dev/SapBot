import { type IpcMainInvokeEvent, ipcMain } from "electron";
import { assertAuthorizedIpcSender, type IpcSenderLike } from "./path-guards.js";

export { assertAuthorizedIpcSender, type IpcSenderLike, isAuthorizedIpcSender } from "./path-guards.js";

export function createTrustedIpcRegistrar(rendererIndexPath: string) {
  return function handleTrusted<TArgs extends unknown[], TResult>(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: TArgs) => TResult | Promise<TResult>,
  ): void {
    ipcMain.handle(channel, (event, ...args) => {
      assertAuthorizedIpcSender(channel, event as unknown as IpcSenderLike, rendererIndexPath);
      return listener(event, ...(args as TArgs));
    });
  };
}
