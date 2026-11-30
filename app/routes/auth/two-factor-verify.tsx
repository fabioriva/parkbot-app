import { isAPIError } from "better-auth/api"
import { AlertCircle } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { data, Form, redirect, useNavigation } from "react-router"
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert"
import { Button } from "~/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "~/components/ui/field"
import { Input } from "~/components/ui/input"
import { Spinner } from "~/components/ui/spinner"
import { auth } from "~/lib/auth.server"
import { m } from "@paraglide/messages.js"
import type { Route } from "./+types/two-factor-verify"

interface VerificationFeedback {
  fieldError?: string
  message?: string
  restart?: boolean
}

// Preserve every cookie, including challenge expiry, without API body headers.
function feedbackHeaders(source?: HeadersInit) {
  const headers = new Headers({ "Cache-Control": "no-store" })
  const original = new Headers(source)
  for (const cookie of original.getSetCookie())
    headers.append("Set-Cookie", cookie)
  const retryAfter = original.get("Retry-After")
  if (retryAfter) headers.set("Retry-After", retryAfter)
  return headers
}

function verificationFailure(
  status: number,
  code?: unknown,
  headers?: HeadersInit
) {
  let feedback: VerificationFeedback
  if (status >= 500) feedback = { message: m.two_factor_error_unavailable() }
  else if (code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE")
    feedback = { message: m.two_factor_verify_error_attempts(), restart: true }
  else if (status === 429 || code === "ACCOUNT_TEMPORARILY_LOCKED")
    feedback = { message: m.two_factor_error_rate_limit() }
  else if (code === "INVALID_TWO_FACTOR_COOKIE")
    feedback = { message: m.two_factor_verify_error_restart(), restart: true }
  else if (code === "INVALID_CODE" || code === "OTP_HAS_EXPIRED")
    feedback = { fieldError: m.two_factor_error_code() }
  else if (code === "TOTP_NOT_ENABLED" || code === "TWO_FACTOR_NOT_ENABLED")
    feedback = { message: m.two_factor_error_state(), restart: true }
  else feedback = { message: m.two_factor_verify_error() }
  return data(feedback, { status, headers: feedbackHeaders(headers) })
}

export async function action({ request }: Route.ActionArgs) {
  try {
    const formData = await request.formData()
    const submitted = formData.get("totp")
    const code = typeof submitted === "string" ? submitted.trim() : ""
    if (!/^[0-9]{6}$/.test(code)) {
      return data<VerificationFeedback>(
        { fieldError: m.two_factor_code_invalid() },
        { status: 400, headers: feedbackHeaders() }
      )
    }
    const response = await auth.api.verifyTOTP({
      asResponse: true,
      body: { code },
      headers: request.headers,
    })
    if (response.ok)
      return redirect("/aps-select", {
        headers: feedbackHeaders(response.headers),
      })
    const body: unknown = await response.json().catch(() => null)
    const errorCode =
      body && typeof body === "object" && "code" in body ? body.code : undefined
    return verificationFailure(response.status, errorCode, response.headers)
  } catch (error) {
    return isAPIError(error)
      ? verificationFailure(error.statusCode, error.body?.code, error.headers)
      : verificationFailure(503)
  }
}

export default function TwoFactorVerify({ actionData }: Route.ComponentProps) {
  const navigation = useNavigation()
  const isPending =
    navigation.state !== "idle" && navigation.formAction === "/2fa-verify"
  const id = useId()
  const codeId = `${id}-code`
  const codeRef = useRef<HTMLInputElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const submitted = useRef(false)
  const [clientError, setClientError] = useState<string>()
  const [editedResponse, setEditedResponse] = useState<VerificationFeedback>()
  const restart = !!actionData?.restart
  const fieldError = !isPending
    ? (clientError ??
      (editedResponse !== actionData ? actionData?.fieldError : undefined))
    : undefined
  const message =
    !isPending && (restart || editedResponse !== actionData)
      ? actionData?.message
      : undefined

  useEffect(() => {
    if (navigation.state !== "idle") return
    submitted.current = false
    if (!actionData) return
    setClientError(undefined)
    if (actionData.fieldError) codeRef.current?.focus()
    else if (actionData.message) errorRef.current?.focus()
  }, [actionData, navigation.state])

  return (
    <Card>
      <CardHeader>
        <CardTitle id={`${id}-title`}>
          {m.two_factor_verify_card_title()}
        </CardTitle>
        <CardDescription>
          {m.two_factor_verify_card_description()}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form
          method="post"
          noValidate
          aria-labelledby={`${id}-title`}
          aria-busy={isPending}
          onSubmit={(event) => {
            if (submitted.current || isPending || restart) {
              event.preventDefault()
              return
            }
            setEditedResponse(actionData)
            if (!/^[0-9]{6}$/.test(codeRef.current?.value.trim() ?? "")) {
              event.preventDefault()
              setClientError(m.two_factor_code_invalid())
              codeRef.current?.focus()
              return
            }
            setClientError(undefined)
            submitted.current = true
          }}
        >
          <FieldGroup>
            <Field data-invalid={!!fieldError}>
              <FieldLabel htmlFor={codeId}>
                {m.two_factor_verify_totp()}
              </FieldLabel>
              <Input
                id={codeId}
                ref={codeRef}
                type="text"
                name="totp"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                minLength={6}
                maxLength={6}
                autoCapitalize="none"
                spellCheck={false}
                className="text-center font-mono tracking-[0.25em] tabular-nums"
                readOnly={isPending || restart}
                onChange={() => {
                  if (submitted.current || isPending || restart) return
                  setClientError(undefined)
                  setEditedResponse(actionData)
                }}
                aria-invalid={!!fieldError}
                aria-describedby={`${codeId}-description${fieldError ? ` ${codeId}-error` : ""}`}
                required
                autoFocus
              />
              <FieldDescription id={`${codeId}-description`}>
                {m.two_factor_setup_code_description()}
              </FieldDescription>
              {fieldError && (
                <FieldError id={`${codeId}-error`}>{fieldError}</FieldError>
              )}
            </Field>
            <Field>
              <Button
                type="submit"
                disabled={isPending || restart}
                aria-busy={isPending}
              >
                {isPending && (
                  <Spinner
                    aria-hidden="true"
                    className="motion-reduce:animate-none"
                  />
                )}
                {isPending
                  ? m.two_factor_verifying()
                  : m.two_factor_verify_submit()}
              </Button>
              {message && (
                <Alert variant="destructive" ref={errorRef} tabIndex={-1}>
                  <AlertCircle aria-hidden="true" />
                  <AlertTitle>{m.two_factor_error_title()}</AlertTitle>
                  <AlertDescription>{message}</AlertDescription>
                </Alert>
              )}
            </Field>
          </FieldGroup>
        </Form>
        <div className="mt-5 text-sm text-muted-foreground">
          <a
            className="font-medium text-foreground underline underline-offset-4"
            href={restart ? "/signin" : "/2fa-reset"}
          >
            {restart
              ? m.two_factor_verify_signin()
              : m.two_factor_verify_link()}
          </a>
        </div>
      </CardContent>
    </Card>
  )
}
