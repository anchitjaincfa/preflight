"use client";

import { GitCompare } from "lucide-react";

import { Button, Field, Input } from "@/components/ui";

/**
 * The compare form lives in a client component because `Field` uses a
 * render-prop for its control wiring, and a function cannot be passed from a
 * Server Component to a Client Component. Keeping the render-prop (rather than
 * hand-wiring ids) is what preserves the label/aria-describedby/aria-invalid
 * association that `Field` exists to guarantee.
 */
export function CompareForm({
  defaultA,
  defaultB,
  error,
}: {
  readonly defaultA: string;
  readonly defaultB: string;
  readonly error: string | null;
}) {
  return (
    <form
      method="get"
      action="/compare"
      className="flex flex-col gap-3 sm:flex-row sm:items-end"
    >
      <Field label="Before — scan id" className="flex-1" error={error}>
        {(control) => (
          <Input
            {...control}
            mono
            name="a"
            defaultValue={defaultA}
            spellCheck={false}
            autoComplete="off"
            placeholder="00000000-0000-4000-8000-000000000000"
          />
        )}
      </Field>
      <Field label="After — scan id" className="flex-1">
        {(control) => (
          <Input
            {...control}
            mono
            name="b"
            defaultValue={defaultB}
            spellCheck={false}
            autoComplete="off"
            placeholder="00000000-0000-4000-8000-000000000000"
          />
        )}
      </Field>
      <Button type="submit" icon={GitCompare}>
        Compare
      </Button>
    </form>
  );
}
