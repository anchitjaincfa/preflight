"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LogIn } from "lucide-react";

import { Alert, Button, Field, Input } from "@/components/ui";
import { callApi } from "@/components/console/client";

/**
 * Sign-in for the operator console. Passwords, sessions and cookies are agent
 * A6's job — this form does nothing but post credentials to `/api/auth/login`.
 *
 * The failure message is deliberately identical for "no such operator" and
 * "wrong password": nothing here reveals whether an address exists.
 */
const GENERIC_FAILURE = "That email and password combination was not accepted.";

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const submit = React.useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setBusy(true);
      setError(null);

      const result = await callApi<unknown>("/api/auth/login", {
        method: "POST",
        body: { email, password },
      });
      setBusy(false);

      if (!result.ok) {
        // Rate limiting is the one server message worth passing through, because
        // it tells the operator to wait rather than to retype.
        setError(result.status === 429 ? (result.error ?? GENERIC_FAILURE) : GENERIC_FAILURE);
        return;
      }
      router.replace(next);
      router.refresh();
    },
    [email, next, password, router],
  );

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {error !== null ? (
        <Alert tone="critical" live>
          {error}
        </Alert>
      ) : null}

      <Field label="Email" required>
        {(control) => (
          <Input
            {...control}
            type="email"
            name="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        )}
      </Field>

      <Field label="Password" required>
        {(control) => (
          <Input
            {...control}
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        )}
      </Field>

      <Button
        type="submit"
        icon={LogIn}
        fullWidth
        loading={busy}
        loadingLabel="Signing in"
        disabled={email.trim() === "" || password === ""}
      >
        Sign in
      </Button>
    </form>
  );
}
