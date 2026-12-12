// Fork-only: the composer's "Capture a screen" button; see CUSTOM_DEVELOPMENT.md.

export function canCaptureScreen(): boolean {
  if (typeof window === "undefined") return false;
  if (window.desktopBridge?.captureScreen) return true;
  return typeof navigator.mediaDevices?.getDisplayMedia === "function";
}

function screenCaptureFileName(date: Date): string {
  return `screenshot-${date.toISOString().slice(0, 19).replaceAll(":", "-")}.png`;
}

async function dataUrlToFile(dataUrl: string, name: string): Promise<File> {
  const blob = await (await fetch(dataUrl)).blob();
  return new File([blob], name, { type: blob.type || "image/png" });
}

/** Desktop shows its own monitor picker; browsers use the system screen-share picker. */
export async function captureScreenFile(): Promise<File | null> {
  const desktopCapture = window.desktopBridge?.captureScreen;
  if (desktopCapture) {
    const result = await desktopCapture();
    return result ? dataUrlToFile(result.dataUrl, result.name) : null;
  }
  return captureWithDisplayMedia();
}

async function captureWithDisplayMedia(): Promise<File | null> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: "monitor" },
      audio: false,
    });
  } catch (error) {
    // The user closed the browser's picker.
    if (error instanceof DOMException && error.name === "NotAllowedError") return null;
    throw error;
  }
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("The screen could not be captured.");
    return new File([blob], screenCaptureFileName(new Date()), { type: "image/png" });
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}
