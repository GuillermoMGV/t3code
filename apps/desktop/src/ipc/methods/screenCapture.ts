// Fork-only: the composer's "Capture a screen" button; see CUSTOM_DEVELOPMENT.md.
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { captureScreenByClick, screenCaptureFileName } from "../../screenCapture/ScreenCapture.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

class ScreenCaptureError extends Schema.TaggedError<ScreenCaptureError>()("ScreenCaptureError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

export const captureScreen = makeIpcMethod({
  channel: IpcChannels.CAPTURE_SCREEN_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(Schema.Struct({ name: Schema.String, dataUrl: Schema.String })),
  handler: Effect.fn("desktop.ipc.screenCapture.capture")(function* (_input, event) {
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    const main = yield* electronWindow.main;
    if (Option.isNone(main) || event?.sender.id !== main.value.webContents.id) {
      return yield* new ScreenCaptureError({ reason: "Screen capture request was rejected." });
    }
    const window = main.value;
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const dataUrl = yield* Effect.tryPromise({
      try: () =>
        captureScreenByClick(window, () =>
          runPromise(electronWindow.reveal(window).pipe(Effect.ignore)),
        ),
      catch: (cause) =>
        new ScreenCaptureError({
          reason: cause instanceof Error ? cause.message : "The screen could not be captured.",
        }),
    });
    if (dataUrl === null) return null;
    const capturedAt = DateTime.formatIso(yield* DateTime.now);
    return { name: screenCaptureFileName(capturedAt), dataUrl };
  }),
});
