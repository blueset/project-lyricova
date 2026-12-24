"use client";

import { type ReactNode, useRef, useState } from "react";
import { useFormContext } from "react-hook-form";
import { isEqualWith } from "lodash";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@lyricova/components/components/ui/alert-dialog";
import { buttonVariants } from "@lyricova/components/components/ui/button";
import { Sheet } from "@lyricova/components/components/ui/sheet";

interface Props {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function EntityEditorSheet({ open, onClose, children }: Props) {
  const {
    getValues,
    formState: { defaultValues },
    setFocus,
  } = useFormContext();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const returnFocus = useRef<Element | null>(null);

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) return;

    // Compare on dismissal so programmatic edits (e.g. role presets) count too.
    const unchanged = isEqualWith(
      getValues(),
      defaultValues,
      (value, initial) => {
        // Related entities can be reselected with different GraphQL metadata.
        if (value?.id != null && initial?.id != null)
          return value.id === initial.id;
        // Cleared optional inputs may start out unset.
        if (initial == null)
          return value == null || value === "" || Number.isNaN(value);
      },
    );
    if (unchanged) {
      onClose();
      return;
    }
    returnFocus.current = document.activeElement;
    setConfirmDiscard(true);
  }

  return (
    <>
      <Sheet open={open} onOpenChange={handleOpenChange}>
        {children}
      </Sheet>
      <AlertDialog
        open={open && confirmDiscard}
        onOpenChange={setConfirmDiscard}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = returnFocus.current;
            if (!target) return;
            if (
              target instanceof HTMLElement &&
              target.isConnected &&
              target !== document.body
            ) {
              target.focus({ preventScroll: true });
            } else {
              setFocus("name");
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>
              Your unsaved changes will be lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continue editing</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={() => {
                returnFocus.current = null;
                onClose();
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
