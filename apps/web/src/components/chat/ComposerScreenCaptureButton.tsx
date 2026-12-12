/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
// Fork-only: the composer's "Capture a screen" button; see CUSTOM_DEVELOPMENT.md.
import { ScanIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { captureScreenFile, canCaptureScreen } from "./composerScreenCapture";

export function ComposerScreenCaptureButton({
  onCapture,
}: {
  readonly onCapture: (files: File[]) => void;
}) {
  const [capturing, setCapturing] = useState(false);
  if (!canCaptureScreen()) return null;
  const capture = async () => {
    setCapturing(true);
    try {
      const file = await captureScreenFile();
      if (file) onCapture([file]);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Couldn't capture the screen",
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setCapturing(false);
    }
  };
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={capturing}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => void capture()}
          aria-label="Capture a screen"
        />
      }
      label="Capture a screen"
    >
      <ScanIcon />
    </SharedTooltipTrigger>
  );
}
