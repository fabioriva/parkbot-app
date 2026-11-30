import { isAPIError } from "better-auth/api"
import { AlertCircle, Eye, EyeOff } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { Form, redirect, useNavigation } from "react-router"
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
  FieldError,
  FieldGroup,
  FieldLabel,
} from "~/components/ui/field"
import { Input } from "~/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "~/components/ui/input-group"
import { Spinner } from "~/components/ui/spinner"
import { auth } from "~/lib/auth.server"
import { m } from "@paraglide/messages.js"

import type { Route } from "./+types/signin"

type SigninFieldErrors = { email?: string; password?: string }
interface SigninFeedback {
  email: string
  fieldErrors?: SigninFieldErrors
  message?: string
}

export async function action({
  request,
}: Route.ActionArgs): Promise<SigninFeedback | Response> {
  let submittedEmail = ""
  try {
    const formData = await request.formData()
    const email = formData.get("email")
    const password = formData.get("password")
    submittedEmail = typeof email === "string" ? email.trim() : ""
    const fieldErrors: SigninFieldErrors = {}
    if (!submittedEmail) fieldErrors.email = m.signin_email_required()
    if (typeof password !== "string" || !password.length) {
      fieldErrors.password = m.signin_password_required()
    }
    if (
      fieldErrors.email ||
      fieldErrors.password ||
      typeof password !== "string"
    ) {
      return { email: submittedEmail, fieldErrors }
    }
    const { headers, response } = await auth.api.signInEmail({
      returnHeaders: true,
      body: {
        email: submittedEmail,
        password,
        rememberMe: false,
        callbackURL: "/aps-select",
      },
      headers: request.headers,
    })
    if ("twoFactorRedirect" in response) {
      return redirect("/2fa-verify", { headers })
    }
    if (!response.user.emailVerified) {
      return redirect(
        `/email-verification?email=${encodeURIComponent(response.user.email)}`,
        { headers }
      )
    }
    return redirect(response.url ?? "/aps-select", { headers })
  } catch (error) {
    if (
      submittedEmail &&
      isAPIError(error) &&
      error.body?.code === "EMAIL_NOT_VERIFIED"
    ) {
      return redirect(
        `/email-verification?email=${encodeURIComponent(submittedEmail)}`,
        { headers: error.headers }
      )
    }
    if (isAPIError(error) && error.body?.code === "INVALID_EMAIL") {
      return {
        email: submittedEmail,
        fieldErrors: { email: m.signin_email_invalid() },
      }
    }
    if (isAPIError(error)) {
      if (
        error.statusCode === 429 ||
        error.body?.code === "TOO_MANY_REQUESTS" ||
        error.body?.code === "ACCOUNT_TEMPORARILY_LOCKED"
      ) {
        return { email: submittedEmail, message: m.signin_error_rate_limit() }
      }
      if (
        error.body?.code === "INVALID_EMAIL_OR_PASSWORD" ||
        error.body?.code === "INVALID_PASSWORD" ||
        error.body?.code === "PASSWORD_TOO_LONG"
      ) {
        return { email: submittedEmail, message: m.signin_error_credentials() }
      }
      if (error.statusCode >= 500)
        return { email: submittedEmail, message: m.signin_error_unavailable() }
      return { email: submittedEmail, message: m.signin_error_generic() }
    }
    return { email: submittedEmail, message: m.signin_error_unavailable() }
  }
}

export default function Signin({ actionData }: Route.ComponentProps) {
  const navigation = useNavigation()
  const isPending =
    navigation.state !== "idle" && navigation.formAction === "/signin"
  const id = useId()
  const emailId = `${id}-email`
  const passwordId = `${id}-password`
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const submitted = useRef(false)
  const [showPassword, setShowPassword] = useState(false)
  const [clientErrors, setClientErrors] = useState<SigninFieldErrors>({})
  const [edited, setEdited] = useState<{
    response?: SigninFeedback
    email?: boolean
    password?: boolean
  }>({ response: actionData })
  const emailEdited = edited.response === actionData && edited.email
  const passwordEdited = edited.response === actionData && edited.password
  const emailError = !isPending
    ? (clientErrors.email ??
      (!emailEdited ? actionData?.fieldErrors?.email : undefined))
    : undefined
  const passwordError = !isPending
    ? (clientErrors.password ??
      (!passwordEdited ? actionData?.fieldErrors?.password : undefined))
    : undefined
  const message =
    !isPending && !emailEdited && !passwordEdited
      ? actionData?.message
      : undefined

  useEffect(() => {
    if (navigation.state !== "idle") return
    submitted.current = false
    if (!actionData) return
    setClientErrors({})
    if (actionData.fieldErrors?.email) emailRef.current?.focus()
    else if (actionData.fieldErrors?.password) passwordRef.current?.focus()
    else if (actionData.message) errorRef.current?.focus()
  }, [actionData, navigation.state])

  const clearFieldError = (field: "email" | "password") => {
    if (submitted.current || isPending) return
    setClientErrors((current) => ({ ...current, [field]: undefined }))
    setEdited((current) => ({
      ...(current.response === actionData ? current : {}),
      response: actionData,
      [field]: true,
    }))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle id={`${id}-title`}>{m.signin_card_title()}</CardTitle>
        <CardDescription className="text-balance">
          {m.signin_card_description()}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form
          method="post"
          noValidate
          aria-labelledby={`${id}-title`}
          aria-busy={isPending}
          onSubmit={(event) => {
            if (submitted.current || isPending) {
              event.preventDefault()
              return
            }
            const errors: SigninFieldErrors = {}
            if (!emailRef.current?.value.trim())
              errors.email = m.signin_email_required()
            else if (emailRef.current.validity.typeMismatch)
              errors.email = m.signin_email_invalid()
            if (!passwordRef.current?.value)
              errors.password = m.signin_password_required()
            setClientErrors(errors)
            setEdited({ response: actionData, email: true, password: true })
            if (errors.email || errors.password) {
              event.preventDefault()
              const firstInvalid = errors.email ? emailRef : passwordRef
              firstInvalid.current?.focus()
              return
            }
            submitted.current = true
          }}
        >
          <FieldGroup>
            <Field data-invalid={!!emailError}>
              <FieldLabel htmlFor={emailId}>Email</FieldLabel>
              <Input
                id={emailId}
                ref={emailRef}
                type="email"
                name="email"
                autoComplete="username"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                defaultValue={actionData?.email ?? ""}
                readOnly={isPending}
                onChange={() => clearFieldError("email")}
                aria-invalid={!!emailError}
                aria-describedby={emailError ? `${emailId}-error` : undefined}
                placeholder="mail@example.com"
                required
              />
              {emailError && (
                <FieldError id={`${emailId}-error`}>{emailError}</FieldError>
              )}
            </Field>
            <Field data-invalid={!!passwordError}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <FieldLabel htmlFor={passwordId}>Password</FieldLabel>
                <a
                  href="/password-forgot"
                  className="ml-auto max-w-full text-right text-sm text-muted-foreground underline-offset-4 hover:underline"
                >
                  {m.signin_forgot()}
                </a>
              </div>
              <InputGroup aria-label="Password">
                <InputGroupInput
                  id={passwordId}
                  ref={passwordRef}
                  type={showPassword ? "text" : "password"}
                  name="password"
                  autoComplete="current-password"
                  readOnly={isPending}
                  onChange={() => clearFieldError("password")}
                  aria-invalid={!!passwordError}
                  aria-describedby={
                    passwordError ? `${passwordId}-error` : undefined
                  }
                  required
                />
                <InputGroupAddon
                  align="inline-end"
                  className="h-full w-11 shrink-0 p-0 has-[>button]:mr-0"
                >
                  <InputGroupButton
                    type="button"
                    size="icon-sm"
                    className="grid place-items-center gap-0 p-0"
                    aria-label={
                      showPassword
                        ? m.signin_hide_password()
                        : m.signin_show_password()
                    }
                    aria-controls={passwordId}
                    aria-pressed={showPassword}
                    disabled={isPending}
                    onClick={() => {
                      if (!submitted.current && !isPending)
                        setShowPassword((current) => !current)
                    }}
                  >
                    {showPassword ? (
                      <EyeOff className="size-4" aria-hidden="true" />
                    ) : (
                      <Eye className="size-4" aria-hidden="true" />
                    )}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
              {passwordError && (
                <FieldError id={`${passwordId}-error`}>
                  {passwordError}
                </FieldError>
              )}
            </Field>
            <Field>
              <Button type="submit" disabled={isPending} aria-busy={isPending}>
                {isPending && (
                  <Spinner
                    aria-hidden="true"
                    className="motion-reduce:animate-none"
                  />
                )}
                {isPending ? m.signin_pending() : m.signin()}
              </Button>
              {message && (
                <Alert variant="destructive" ref={errorRef} tabIndex={-1}>
                  <AlertCircle aria-hidden="true" />
                  <AlertTitle>{m.signin_error_title()}</AlertTitle>
                  <AlertDescription>{message}</AlertDescription>
                </Alert>
              )}
            </Field>
          </FieldGroup>
        </Form>
        <div className="mt-5 flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-sm text-muted-foreground">
          <span>{m.signin_signup()}</span>
          <a
            href="/signup"
            className="font-medium text-foreground underline underline-offset-4"
          >
            {m.signin_signup_link()}
          </a>
        </div>
      </CardContent>
    </Card>
  )
}
