// Fork-only panel row; see CUSTOM_DEVELOPMENT.md.
import { T, useGT } from "gt-react";
import { PinIcon } from "lucide-react";
import { useId } from "react";

import { Switch } from "../ui/switch";
import { useKeepThreadOpenAfterSend } from "./keepOpenAfterSend";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_ROW_CLASS,
} from "./threadDetailsPanelStyles";

export function ThreadDetailsKeepOpenRow({
  environmentId,
  threadId,
}: {
  environmentId: string;
  threadId: string;
}) {
  const gt = useGT();
  const switchId = useId();
  const [keepOpen, setKeepOpen] = useKeepThreadOpenAfterSend({ environmentId, id: threadId });
  return (
    <ThreadDetailsSection
      headingId="thread-details-keep-open-heading"
      title={gt`Keep open after send`}
      showHeading={false}
      separated={false}
    >
      <div className="flex flex-col">
        <label
          htmlFor={switchId}
          className={`${THREAD_DETAILS_PANEL_ROW_CLASS} flex cursor-pointer items-center border`}
        >
          <PinIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
          <span className={`flex-1 ${THREAD_DETAILS_PANEL_LABEL_CLASS}`}>
            <T>Keep open after send</T>
          </span>
          <Switch
            id={switchId}
            size="sm"
            checked={keepOpen}
            onCheckedChange={(checked) => setKeepOpen(Boolean(checked))}
          />
        </label>
      </div>
    </ThreadDetailsSection>
  );
}
