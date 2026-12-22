"use client";

import * as React from "react";
import { cn } from "@lyricova/components/utils";
import { useMergeRefs } from "react-merge-refs";

const supportsFieldSizing = globalThis.CSS?.supports?.(
  "field-sizing",
  "content",
);

const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
    autoResize?: boolean;
  }
>(({ className, autoResize, ...props }, ref) => {
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const mergedRef = useMergeRefs([ref, textareaRef]);

  React.useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!autoResize || supportsFieldSizing || !textarea) return;

    const originalHeight = textarea.style.height;
    const adjustHeight = () => {
      textarea.style.height = "auto";
      const border = textarea.offsetHeight - textarea.clientHeight;
      textarea.style.height = `${textarea.scrollHeight + border}px`;
    };

    adjustHeight();
    // Controlled replacements run this effect; uncontrolled edits need input.
    if (props.value == null) textarea.addEventListener("input", adjustHeight);
    return () => {
      textarea.removeEventListener("input", adjustHeight);
      textarea.style.height = originalHeight;
    };
  }, [autoResize, props.value]);

  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 flex field-sizing-content min-h-16 w-full rounded-md border bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className,
      )}
      ref={mergedRef}
      {...props}
    />
  );
});

Textarea.displayName = "Textarea";

export { Textarea };
