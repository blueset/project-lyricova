"use client";

import { useCallback, useEffect, useRef } from "react";
import slugify from "slugify";
import type {
  FieldPath,
  FieldValues,
  Path,
  PathValue,
  UseFormReturn,
} from "react-hook-form";
import { ListRestart } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@lyricova/components/components/ui/tooltip";
import { InputGroupButton } from "@lyricova/components/components/ui/input-group";

type Props<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
> = {
  form: UseFormReturn<TFieldValues>;
  sourceName: TName;
  destinationName: TName;
};

export function SlugifyAdornment<
  TFieldValues extends FieldValues = FieldValues,
>({ form, sourceName, destinationName }: Props<TFieldValues>) {
  const { getFieldState, getValues, setValue, resetField } = form;
  const sourceValue = form.watch(sourceName);
  const lastGenerated = useRef("");

  const generateSlug = useCallback(() => {
    lastGenerated.current = slugify(sourceValue as string, { lower: true });
    return lastGenerated.current as PathValue<TFieldValues, Path<TFieldValues>>;
  }, [sourceValue]);

  useEffect(() => {
    // A saved slug is pristine too. Only replace the value we generated.
    const { isDirty, invalid } = getFieldState(destinationName);
    if (!isDirty && getValues(destinationName) === lastGenerated.current) {
      setValue(destinationName, generateSlug(), { shouldValidate: invalid });
    }
  }, [destinationName, generateSlug, getFieldState, getValues, setValue]);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <InputGroupButton
          size="icon-xs"
          type="button"
          aria-label="Reset slug"
          onClick={() =>
            resetField(destinationName, { defaultValue: generateSlug() })
          }
        >
          <ListRestart />
        </InputGroupButton>
      </TooltipTrigger>
      <TooltipContent>Reset slug</TooltipContent>
    </Tooltip>
  );
}
