// oxlint-disable effecttsgo/global-timers -- Overlay deadlines and the compositor settle delay run outside Effect fibers.
// Fork-only: the composer's "Capture a screen" button; see CUSTOM_DEVELOPMENT.md.
import * as Electron from "electron";

const PICK_URL = "https://screen-capture.invalid/pick";
const PICK_TIMEOUT_MS = 60_000;
// Lets the compositor repaint the screen after the overlays and T3 Code are hidden.
const SETTLE_DELAY_MS = 200;

const SCREEN_PICKER_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;font-family:system-ui,sans-serif;user-select:none}
a{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;text-decoration:none;cursor:crosshair;background:rgba(0,0,0,.4)}
a:hover{background:rgba(0,0,0,.08);box-shadow:inset 0 0 0 4px #3b82f6}
span{padding:12px 20px;border-radius:10px;background:rgba(17,17,17,.88);color:#fff;font-size:16px;line-height:1.5;text-align:center}
small{display:block;opacity:.7;font-size:13px}
</style></head><body><a href="${PICK_URL}"><span>Click to capture this screen<small>Esc to cancel</small></span></a></body></html>`;

export function screenCaptureFileName(isoTimestamp: string): string {
  return `screenshot-${isoTimestamp.slice(0, 19).replaceAll(":", "-")}.png`;
}

/** Windows and macOS report `display_id`; fall back to enumeration order when it is missing. */
export function pickDisplaySource<S extends { readonly display_id: string }>(
  sources: ReadonlyArray<S>,
  displayId: number,
  displayIndex: number,
): S | undefined {
  return (
    sources.find((source) => source.display_id === String(displayId)) ??
    (sources.length === 1 ? sources[0] : sources[displayIndex])
  );
}

function pickDisplay(): Promise<Electron.Display | null> {
  const displays = Electron.screen.getAllDisplays();
  const cursorDisplay = Electron.screen.getDisplayNearestPoint(
    Electron.screen.getCursorScreenPoint(),
  );
  const { promise, resolve } = Promise.withResolvers<Electron.Display | null>();
  const overlays: Electron.BrowserWindow[] = [];
  let settled = false;
  const finish = (display: Electron.Display | null) => {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    for (const overlay of overlays) if (!overlay.isDestroyed()) overlay.destroy();
    resolve(display);
  };
  const timeout = setTimeout(() => finish(null), PICK_TIMEOUT_MS);

  for (const display of displays) {
    const overlay = new Electron.BrowserWindow({
      ...display.bounds,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        javascript: false,
      },
    });
    overlays.push(overlay);
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    overlay.webContents.on("will-navigate", (event, url) => {
      event.preventDefault();
      if (url === PICK_URL) finish(display);
    });
    overlay.webContents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "Escape") {
        event.preventDefault();
        finish(null);
      }
    });
    overlay.once("closed", () => finish(null));
    overlay.once("ready-to-show", () => {
      if (overlay.isDestroyed()) return;
      // Mixed-DPI setups can size a window from the creating display's scale; reapply.
      overlay.setBounds(display.bounds);
      overlay.show();
      if (display.id === cursorDisplay.id) overlay.focus();
    });
    void overlay.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(SCREEN_PICKER_HTML)}`);
  }
  return promise;
}

async function captureDisplay(display: Electron.Display): Promise<string> {
  const displayIndex = Electron.screen
    .getAllDisplays()
    .findIndex((candidate) => candidate.id === display.id);
  const sources = await Electron.desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
    },
  });
  const source = pickDisplaySource(sources, display.id, displayIndex);
  if (!source || source.thumbnail.isEmpty()) {
    throw new Error(
      "The screen could not be captured. On macOS, allow Screen Recording for T3 Code.",
    );
  }
  return source.thumbnail.toDataURL();
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, SETTLE_DELAY_MS));

/**
 * Hides T3 Code, lets the user click the monitor to capture, and returns that whole
 * monitor as a PNG data URL. Resolves null when cancelled (Esc, timeout or overlay closed).
 */
export async function captureScreenByClick(
  mainWindow: Electron.BrowserWindow | undefined,
  reveal: () => Promise<void>,
): Promise<string | null> {
  const hideMain = mainWindow !== undefined && mainWindow.isVisible();
  if (hideMain) {
    mainWindow.hide();
    await settle();
  }
  try {
    const display = await pickDisplay();
    if (!display) return null;
    await settle();
    return await captureDisplay(display);
  } finally {
    if (hideMain) await reveal().catch(() => undefined);
  }
}
