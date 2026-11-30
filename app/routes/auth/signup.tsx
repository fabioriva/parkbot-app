import { isAPIError } from "better-auth/api"
import { Eye, EyeOff } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { Form, redirect, useNavigation } from "react-router"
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "~/components/ui/input-group"
import { Spinner } from "~/components/ui/spinner"
import { auth } from "~/lib/auth.server"
import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
} from "~/lib/password-validation"
import {
  findSubscriptionByEmail,
  markSubscriptionRegistered,
} from "~/lib/subscription.server"
import { m } from "@paraglide/messages.js"

import type { Route } from "./+types/signup"

interface SignupValues {
  firstName: string
  lastName: string
  email: string
  password: string
  confirm: string
}
type SignupField = keyof SignupValues
type SignupFieldErrors = Partial<Record<SignupField, string>>
interface SignupFeedback {
  values: Omit<SignupValues, "password" | "confirm">
  fieldErrors?: SignupFieldErrors
  error?: string
}
const signupFields: SignupField[] = [
  "firstName",
  "lastName",
  "email",
  "password",
  "confirm",
]

function passwordRequirements() {
  return m.signup_password_field_description({
    min: PASSWORD_MIN_LENGTH,
    max: PASSWORD_MAX_LENGTH,
  })
}

function validateSignup(values: SignupValues): SignupFieldErrors {
  const errors: SignupFieldErrors = {}
  if (!values.firstName.trim())
    errors.firstName = m.signup_first_name_required()
  if (!values.lastName.trim()) errors.lastName = m.signup_last_name_required()
  if (!values.email.trim()) errors.email = m.signup_email_required()
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim()))
    errors.email = m.signup_email_invalid()
  if (!values.password) errors.password = m.signup_password_required()
  else if (
    values.password.length < PASSWORD_MIN_LENGTH ||
    values.password.length > PASSWORD_MAX_LENGTH
  )
    errors.password = passwordRequirements()
  if (!values.confirm) errors.confirm = m.signup_confirm_required()
  else if (values.password !== values.confirm)
    errors.confirm = m.signup_password_match()
  return errors
}

export async function action({
  request,
}: Route.ActionArgs): Promise<SignupFeedback | Response> {
  let values: SignupFeedback["values"] = {
    firstName: "",
    lastName: "",
    email: "",
  }
  try {
    const formData = await request.formData()
    const text = (field: string) => {
      const value = formData.get(field)
      return typeof value === "string" ? value : ""
    }
    values = {
      firstName: text("first-name").trim(),
      lastName: text("last-name").trim(),
      email: text("email").trim().toLowerCase(),
    }
    const password = text("password")
    const fieldErrors = validateSignup({
      ...values,
      password,
      confirm: text("confirm"),
    })
    if (Object.keys(fieldErrors).length) return { values, fieldErrors }
    const { firstName, lastName, email } = values
    const subscription = await findSubscriptionByEmail(email)
    if (subscription === null) {
      return { values, fieldErrors: { email: m.signup_not_subscribed() } }
    }
    const name = `${firstName} ${lastName}`
    const { headers } = await auth.api.signUpEmail({
      returnHeaders: true,
      body: {
        name,
        email,
        password,
        callbackURL: "/aps-select",
        image: `https://api.dicebear.com/10.x/bottts/svg?seed=${encodeURIComponent(name)}`, // optional
      },
      headers: request.headers,
    })
    // The account already exists: a status update must not turn success into failure.
    await markSubscriptionRegistered(email)
    return redirect(`/email-verification?email=${encodeURIComponent(email)}`, {
      headers,
    })
  } catch (error) {
    if (!isAPIError(error)) {
      return { values, error: m.signup_error_unavailable() }
    }
    if (error.statusCode === 429 || error.body?.code === "TOO_MANY_REQUESTS") {
      return { values, error: m.signup_error_rate_limit() }
    }
    if (error.statusCode >= 500) {
      return { values, error: m.signup_error_unavailable() }
    }
    if (error.body?.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") {
      return { values, fieldErrors: { email: m.signup_already_registered() } }
    }
    if (error.body?.code === "SIGNUP_NOT_AUTHORIZED") {
      return { values, fieldErrors: { email: m.signup_not_subscribed() } }
    }
    if (error.body?.code === "INVALID_EMAIL") {
      return { values, fieldErrors: { email: m.signup_email_invalid() } }
    }
    if (
      error.body?.code === "PASSWORD_TOO_SHORT" ||
      error.body?.code === "PASSWORD_TOO_LONG"
    ) {
      return { values, fieldErrors: { password: passwordRequirements() } }
    }
    if (error.body?.code === "PASSWORD_COMPROMISED") {
      return {
        values,
        fieldErrors: { password: m.signup_password_compromised() },
      }
    }
    if (error.body?.code === "INVALID_PASSWORD") {
      return { values, fieldErrors: { password: m.signup_password_invalid() } }
    }
    return { values, error: m.signup_error_generic() }
  }
}

export default function Signup({ actionData }: Route.ComponentProps) {
  const navigation = useNavigation()
  const isPending =
    navigation.state !== "idle" && navigation.formAction === "/signup"
  const id = useId()
  const firstNameId = `${id}-first-name`
  const lastNameId = `${id}-last-name`
  const emailId = `${id}-email`
  const passwordId = `${id}-password`
  const confirmId = `${id}-confirm`
  const inputs = useRef<Record<SignupField, HTMLInputElement | null>>({
    firstName: null,
    lastName: null,
    email: null,
    password: null,
    confirm: null,
  })
  const errorRef = useRef<HTMLDivElement>(null)
  const submitted = useRef(false)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [clientErrors, setClientErrors] = useState<SignupFieldErrors>({})
  const [edited, setEdited] = useState<{
    response?: SignupFeedback
    fields?: Partial<Record<SignupField, boolean>>
  }>({ response: actionData })

  const fieldError = (field: SignupField) =>
    !isPending
      ? (clientErrors[field] ??
        (!(edited.response === actionData && edited.fields?.[field])
          ? actionData?.fieldErrors?.[field]
          : undefined))
      : undefined
  const firstNameError = fieldError("firstName")
  const lastNameError = fieldError("lastName")
  const emailError = fieldError("email")
  const passwordError = fieldError("password")
  const confirmError = fieldError("confirm")
  const error =
    !isPending &&
    !(
      edited.response === actionData &&
      Object.values(edited.fields ?? {}).some(Boolean)
    )
      ? actionData?.error
      : undefined

  const focusFirstError = (errors: SignupFieldErrors) => {
    const field = signupFields.find((field) => errors[field])
    if (field) inputs.current[field]?.focus()
    return !!field
  }

  useEffect(() => {
    if (navigation.state !== "idle") return
    submitted.current = false
    if (!actionData) return
    setClientErrors({})
    if (!focusFirstError(actionData.fieldErrors ?? {}) && actionData.error)
      errorRef.current?.focus()
  }, [actionData, navigation.state])

  const clearFieldError = (field: SignupField) => {
    if (submitted.current || isPending) return
    const changed: Partial<Record<SignupField, boolean>> = { [field]: true }
    if (field === "password") changed.confirm = true
    setClientErrors((current) => ({
      ...current,
      [field]: undefined,
      ...(field === "password" ? { confirm: undefined } : {}),
    }))
    setEdited((current) => ({
      response: actionData,
      fields: {
        ...(current.response === actionData ? current.fields : {}),
        ...changed,
      },
    }))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle id={`${id}-title`}>{m.signup_card_title()}</CardTitle>
        <CardDescription>{m.signup_card_description()}</CardDescription>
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
            const value = (field: SignupField) =>
              inputs.current[field]?.value ?? ""
            const values: SignupValues = {
              firstName: value("firstName"),
              lastName: value("lastName"),
              email: value("email"),
              password: value("password"),
              confirm: value("confirm"),
            }
            const errors = validateSignup(values)
            if (
              values.email.trim() &&
              inputs.current.email?.validity.typeMismatch
            )
              errors.email = m.signup_email_invalid()
            setClientErrors(errors)
            setEdited({
              response: actionData,
              fields: Object.fromEntries(
                signupFields.map((field) => [field, true])
              ),
            })
            if (Object.keys(errors).length) {
              event.preventDefault()
              focusFirstError(errors)
              return
            }
            submitted.current = true
          }}
        >
          <FieldGroup>
            <FieldGroup className="grid grid-cols-1 sm:grid-cols-2">
              <Field data-invalid={!!firstNameError}>
                <FieldLabel htmlFor={firstNameId}>
                  {m.signup_first_name()}
                </FieldLabel>
                <Input
                  id={firstNameId}
                  ref={(node) => {
                    inputs.current.firstName = node
                  }}
                  name="first-name"
                  autoComplete="given-name"
                  defaultValue={actionData?.values.firstName ?? ""}
                  readOnly={isPending}
                  onChange={() => clearFieldError("firstName")}
                  aria-invalid={!!firstNameError}
                  aria-describedby={
                    firstNameError ? `${firstNameId}-error` : undefined
                  }
                  placeholder="John"
                  required
                />
                {firstNameError && (
                  <FieldError id={`${firstNameId}-error`}>
                    {firstNameError}
                  </FieldError>
                )}
              </Field>
              <Field data-invalid={!!lastNameError}>
                <FieldLabel htmlFor={lastNameId}>
                  {m.signup_last_name()}
                </FieldLabel>
                <Input
                  id={lastNameId}
                  ref={(node) => {
                    inputs.current.lastName = node
                  }}
                  name="last-name"
                  autoComplete="family-name"
                  defaultValue={actionData?.values.lastName ?? ""}
                  readOnly={isPending}
                  onChange={() => clearFieldError("lastName")}
                  aria-invalid={!!lastNameError}
                  aria-describedby={
                    lastNameError ? `${lastNameId}-error` : undefined
                  }
                  placeholder="Doe"
                  required
                />
                {lastNameError && (
                  <FieldError id={`${lastNameId}-error`}>
                    {lastNameError}
                  </FieldError>
                )}
              </Field>
            </FieldGroup>
            <Field data-invalid={!!emailError}>
              <FieldLabel htmlFor={emailId}>Email</FieldLabel>
              <Input
                id={emailId}
                ref={(node) => {
                  inputs.current.email = node
                }}
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                defaultValue={actionData?.values.email ?? ""}
                readOnly={isPending}
                onChange={() => clearFieldError("email")}
                aria-invalid={!!emailError}
                aria-describedby={`${emailId}-description${emailError ? ` ${emailId}-error` : ""}`}
                placeholder="john.doe@example.com"
                required
              />
              <FieldDescription id={`${emailId}-description`}>
                {m.signup_email_field_description()}
              </FieldDescription>
              {emailError && (
                <FieldError id={`${emailId}-error`}>{emailError}</FieldError>
              )}
            </Field>
            <Field data-invalid={!!passwordError}>
              <FieldLabel htmlFor={passwordId}>Password</FieldLabel>
              <InputGroup aria-label="Password">
                <InputGroupInput
                  id={passwordId}
                  ref={(node) => {
                    inputs.current.password = node
                  }}
                  type={showPassword ? "text" : "password"}
                  name="password"
                  autoComplete="new-password"
                  readOnly={isPending}
                  minLength={PASSWORD_MIN_LENGTH}
                  maxLength={PASSWORD_MAX_LENGTH}
                  onChange={() => clearFieldError("password")}
                  aria-invalid={!!passwordError}
                  aria-describedby={`${passwordId}-description${passwordError ? ` ${passwordId}-error` : ""}`}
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
                        ? m.signup_hide_password()
                        : m.signup_show_password()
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
              <FieldDescription id={`${passwordId}-description`}>
                {passwordRequirements()}
              </FieldDescription>
              {passwordError && (
                <FieldError id={`${passwordId}-error`}>
                  {passwordError}
                </FieldError>
              )}
            </Field>
            <Field data-invalid={!!confirmError}>
              <FieldLabel htmlFor={confirmId}>{m.signup_confirm()}</FieldLabel>
              <InputGroup aria-label={m.signup_confirm()}>
                <InputGroupInput
                  id={confirmId}
                  ref={(node) => {
                    inputs.current.confirm = node
                  }}
                  type={showConfirm ? "text" : "password"}
                  name="confirm"
                  autoComplete="new-password"
                  readOnly={isPending}
                  minLength={PASSWORD_MIN_LENGTH}
                  maxLength={PASSWORD_MAX_LENGTH}
                  onChange={() => clearFieldError("confirm")}
                  aria-invalid={!!confirmError}
                  aria-describedby={
                    confirmError ? `${confirmId}-error` : undefined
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
                      showConfirm
                        ? m.signup_hide_confirm()
                        : m.signup_show_confirm()
                    }
                    aria-controls={confirmId}
                    aria-pressed={showConfirm}
                    disabled={isPending}
                    onClick={() => {
                      if (!submitted.current && !isPending)
                        setShowConfirm((current) => !current)
                    }}
                  >
                    {showConfirm ? (
                      <EyeOff className="size-4" aria-hidden="true" />
                    ) : (
                      <Eye className="size-4" aria-hidden="true" />
                    )}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
              {confirmError && (
                <FieldError id={`${confirmId}-error`}>
                  {confirmError}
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
                {isPending ? m.signup_pending() : m.signup()}
              </Button>
              {error && (
                <FieldError ref={errorRef} tabIndex={-1}>
                  {error}
                </FieldError>
              )}
            </Field>
          </FieldGroup>
        </Form>
        <div className="mt-6 text-sm">
          {m.signup_registered()}{" "}
          <a href="/signin" className="underline underline-offset-4">
            {m.signup_signin_link()}
          </a>
        </div>
      </CardContent>
    </Card>
  )
}
