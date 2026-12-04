/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English UI; see CUSTOM_DEVELOPMENT.md. */
import { CheckIcon, CopyIcon, MinimizeIcon, SendIcon } from "lucide-react";
import { createContext, use, useState, type ComponentProps } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { QUOTE_PUBLISH_MESSAGE, QUOTE_SHORTER_MESSAGE } from "./chatQuote.logic";
import { reportMarkdownActionFailure } from "./markdownActionFailure";
import { TimelineRowActivityCtx, TimelineRowCtx } from "./timelineRowContext";

/** The assistant message around a quote; only the newest one's quotes offer Publish and Shorter. */
export const ChatQuoteMessageContext = createContext<string | null>(null);

const NestedQuoteContext = createContext(false);

export function ChatQuoteBlock({
  copyText,
  children,
  ...props
}: ComponentProps<"blockquote"> & { readonly copyText: string }) {
  const nested = use(NestedQuoteContext);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    timeout: 1200,
    onError: (cause) => reportMarkdownActionFailure({ operation: "copy-quote" }, cause),
  });
  if (nested || copyText.length === 0) return <blockquote {...props}>{children}</blockquote>;

  const copyLabel = isCopied ? "Copied" : "Copy quote";
  return (
    <>
      <blockquote {...props} className={cn(props.className, "relative pe-8")}>
        <NestedQuoteContext value>{children}</NestedQuoteContext>
        <span className="absolute end-0 top-0 select-none" data-thread-find-ignore="true">
          <SharedTooltipTrigger
            label={copyLabel}
            render={
              <Button
                type="button"
                variant="ghost-muted"
                size="icon-xs"
                aria-label={copyLabel}
                onClick={() => copyToClipboard(copyText)}
              />
            }
          >
            {isCopied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
          </SharedTooltipTrigger>
        </span>
      </blockquote>
      <QuoteActions />
    </>
  );
}

function QuoteActions() {
  const messageId = use(ChatQuoteMessageContext);
  // Both are null outside the thread timeline, as in previews and the guest view.
  const sendMessage = use(TimelineRowCtx)?.onSendAppMessage;
  const activity = use(TimelineRowActivityCtx);
  const [sending, setSending] = useState(false);
  if (
    !messageId ||
    !sendMessage ||
    !activity ||
    activity.isWorking ||
    activity.latestAssistantMessageId !== messageId
  ) {
    return null;
  }

  const send = async (text: string) => {
    setSending(true);
    try {
      await sendMessage(text);
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: "Could not send the message",
        description: cause instanceof Error ? cause.message : String(cause),
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="-mt-1 mb-3 flex gap-1.5 select-none" data-thread-find-ignore="true">
      <Button
        type="button"
        variant="outline"
        size="xs"
        disabled={sending}
        onClick={() => void send(QUOTE_PUBLISH_MESSAGE)}
      >
        <SendIcon />
        Publish
      </Button>
      <Button
        type="button"
        variant="outline"
        size="xs"
        disabled={sending}
        onClick={() => void send(QUOTE_SHORTER_MESSAGE)}
      >
        <MinimizeIcon />
        Shorter
      </Button>
    </div>
  );
}
