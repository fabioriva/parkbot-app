import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { registerHooks } from "node:module"
import test, { beforeEach } from "node:test"
import { APIError } from "better-auth/api"
import ts from "typescript"
import { setLocale } from "../src/paraglide/runtime.js"

const root = new URL("../app/", import.meta.url)
const state = {
  calls: [],
  subscribed: [],
  subscription: {},
  registrationResult: true,
  handler: undefined,
}
globalThis.signupActionTest = state
const mock = (source) => ({
  url: `data:text/javascript,${encodeURIComponent(source)}`,
  shortCircuit: true,
})
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "~/lib/auth.server")
      return mock(
        "export const auth={api:{signUpEmail:async(args)=>{const s=globalThis.signupActionTest;s.calls.push(args);return s.handler(args);}}};"
      )
    if (specifier === "~/lib/subscription.server")
      return mock(
        "export const findSubscriptionByEmail=async()=>globalThis.signupActionTest.subscription;export const markSubscriptionRegistered=async(email)=>{const s=globalThis.signupActionTest;s.subscribed.push(email);return s.registrationResult;};"
      )
    if (specifier.startsWith("~/")) {
      const path = specifier.slice(2)
      return next(
        new URL(
          path + (existsSync(new URL(path + ".tsx", root)) ? ".tsx" : ".ts"),
          root
        ).href,
        context
      )
    }
    if (specifier.startsWith("@paraglide/"))
      return next(
        new URL("../src/paraglide/" + specifier.slice(11), import.meta.url)
          .href,
        context
      )
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.startsWith(root.href) && /\.tsx?$/.test(url))
      return {
        format: "module",
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
          },
        }).outputText,
        shortCircuit: true,
      }
    return next(url, context)
  },
})
const { action } = await import("../app/routes/auth/signup.tsx")
hooks.deregister()

const email = "operator@example.test"
const fields = {
  "first-name": "Test",
  "last-name": "Operator",
  email,
  password: "Test-password-8234!",
  confirm: "Test-password-8234!",
}
async function signUp(overrides = {}) {
  const body = new FormData()
  for (const [name, value] of Object.entries({ ...fields, ...overrides }))
    body.append(name, value)
  return action({
    request: new Request("http://localhost:3000/signup", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        cookie: "parkbot.test=existing",
      },
      body,
    }),
  })
}
beforeEach(() => {
  setLocale("en", { reload: false })
  state.calls = []
  state.subscribed = []
  state.subscription = { email }
  state.registrationResult = true
  state.handler = () => ({ headers: new Headers() })
})

for (const [locale, expected] of [
  ["it", "Utente già registrato. Accedi al tuo account."],
  ["en", "User already registered. Sign in to your account."],
])
  test(`duplicate signup stays on the form with a localized error (${locale})`, async () => {
    setLocale(locale, { reload: false })
    state.handler = () => {
      throw new APIError("UNPROCESSABLE_ENTITY", {
        code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
        message: "Untranslated backend message",
      })
    }
    const result = await signUp()
    assert.ok(!(result instanceof Response))
    assert.deepEqual(result, {
      values: { firstName: "Test", lastName: "Operator", email },
      fieldErrors: { email: expected },
    })
    assert.deepEqual(state.subscribed, [])
    assert.equal(state.calls.length, 1)
  })

test("new account still redirects to verification and preserves response cookies", async () => {
  const headers = new Headers()
  headers.append("Set-Cookie", "parkbot.test=first; Path=/; HttpOnly")
  headers.append("Set-Cookie", "parkbot.other=second; Path=/; HttpOnly")
  state.handler = () => ({ headers })
  const result = await signUp()
  assert.equal(result.status, 302)
  assert.equal(
    result.headers.get("Location"),
    `/email-verification?email=${encodeURIComponent(email)}`
  )
  assert.deepEqual(result.headers.getSetCookie(), headers.getSetCookie())
  assert.deepEqual(state.subscribed, [email])
  assert.equal(state.calls[0].body.callbackURL, "/aps-select")
  assert.equal(state.calls[0].headers.get("origin"), "http://localhost:3000")
  assert.equal(state.calls[0].headers.get("cookie"), "parkbot.test=existing")
})

test("a failed registration flag update keeps the verification redirect and every cookie", async () => {
  state.registrationResult = false
  const headers = new Headers()
  headers.append("Set-Cookie", "parkbot.test=first; Path=/; HttpOnly")
  headers.append("Set-Cookie", "parkbot.other=second; Path=/; HttpOnly")
  state.handler = () => ({ headers })
  const result = await signUp()
  assert.equal(result.status, 302)
  assert.equal(
    result.headers.get("Location"),
    `/email-verification?email=${encodeURIComponent(email)}`
  )
  assert.deepEqual(result.headers.getSetCookie(), headers.getSetCookie())
  assert.equal(state.calls.length, 1)
  assert.deepEqual(state.subscribed, [email])
})

test("missing subscription still prevents authentication", async () => {
  state.subscription = null
  const result = await signUp()
  assert.ok(!(result instanceof Response))
  assert.equal(typeof result.fieldErrors.email, "string")
  assert.deepEqual(state.calls, [])
  assert.deepEqual(state.subscribed, [])
})

test("invalid fields are rejected before authentication and retain only nonsecret values", async () => {
  for (const [overrides, expected] of [
    [{ "first-name": "  " }, "firstName"],
    [{ "last-name": new Blob(["invalid"]) }, "lastName"],
    [{ email: "" }, "email"],
    [{ email: "invalid-address" }, "email"],
    [{ password: "" }, "password"],
    [{ password: "1234567", confirm: "1234567" }, "password"],
    [{ password: "x".repeat(129), confirm: "x".repeat(129) }, "password"],
    [{ confirm: "" }, "confirm"],
    [{ confirm: "Different-password-9345!" }, "confirm"],
  ]) {
    const result = await signUp(overrides)
    assert.ok(!(result instanceof Response))
    assert.equal(typeof result.fieldErrors[expected], "string")
    assert.deepEqual(Object.keys(result.values).sort(), [
      "email",
      "firstName",
      "lastName",
    ])
    assert.ok(!JSON.stringify(result).includes(fields.password))
    assert.ok(!JSON.stringify(result).includes("Different-password-9345!"))
  }
  assert.deepEqual(state.calls, [])
  assert.deepEqual(state.subscribed, [])
})

test("normalization trims names and email while leaving passwords intact", async () => {
  const password = "  Password with spaces  "
  await signUp({
    "first-name": "  Test & Co  ",
    "last-name": "  Operator  ",
    email: `  ${email.toUpperCase()}  `,
    password,
    confirm: password,
  })
  const { body } = state.calls[0]
  assert.equal(body.name, "Test & Co Operator")
  assert.equal(body.email, email)
  assert.equal(body.password, password)
  assert.equal(new URL(body.image).searchParams.get("seed"), body.name)
  assert.deepEqual(state.subscribed, [email])
})

test("minimum and maximum password lengths are accepted", async () => {
  for (const length of [8, 128]) {
    const password = "x".repeat(length)
    const result = await signUp({ password, confirm: password })
    assert.equal(result.status, 302)
    assert.equal(state.calls.at(-1).body.password, password)
  }
  assert.equal(state.calls.length, 2)
})

test("all failure responses preserve names and email without returning credentials", async () => {
  for (const failure of [
    new APIError("BAD_REQUEST", { code: "INVALID_EMAIL" }),
    new APIError("BAD_REQUEST", { code: "PASSWORD_TOO_SHORT" }),
    new APIError("BAD_REQUEST", { code: "PASSWORD_TOO_LONG" }),
    new Error("Simulated service failure"),
  ]) {
    state.handler = () => {
      throw failure
    }
    const result = await signUp()
    assert.deepEqual(result.values, {
      firstName: "Test",
      lastName: "Operator",
      email,
    })
    assert.ok(!("password" in result))
    assert.ok(!("confirm" in result))
    assert.ok(!JSON.stringify(result).includes(fields.password))
    if (failure.body?.code === "INVALID_EMAIL")
      assert.equal(typeof result.fieldErrors.email, "string")
    if (failure.body?.code?.startsWith("PASSWORD_TOO_"))
      assert.equal(typeof result.fieldErrors.password, "string")
  }
  assert.deepEqual(state.subscribed, [])
})

for (const locale of ["it", "en"])
  test(`service failures have localized feedback without backend details (${locale})`, async () => {
    setLocale(locale, { reload: false })
    const expected =
      locale === "it"
        ? {
            rate: "Troppi tentativi di registrazione. Attendi qualche istante e riprova.",
            unavailable:
              "Servizio temporaneamente non disponibile. Riprova tra poco.",
            generic: "Impossibile completare la registrazione. Riprova.",
            authorization: "Non sei autorizzato a registrarti",
            compromised:
              "Questa password è stata rilevata in una violazione di dati. Scegline un'altra.",
            password: "Inserisci una password valida.",
          }
        : {
            rate: "Too many sign-up attempts. Please wait a moment and try again.",
            unavailable:
              "The service is temporarily unavailable. Please try again shortly.",
            generic: "Unable to complete registration. Please try again.",
            authorization: "You are not subscribed",
            compromised:
              "This password has appeared in a data breach. Choose a different password.",
            password: "Enter a valid password.",
          }
    const message = "Internal diagnostic: private database details"
    for (const [failure, category, field] of [
      [new APIError("TOO_MANY_REQUESTS", { message }), "rate"],
      [
        new APIError("BAD_REQUEST", { code: "TOO_MANY_REQUESTS", message }),
        "rate",
      ],
      [new APIError("INTERNAL_SERVER_ERROR", { message }), "unavailable"],
      [new Error(message), "unavailable"],
      [message, "unavailable"],
      [
        new APIError("BAD_REQUEST", { code: "UNEXPECTED_ERROR", message }),
        "generic",
      ],
      [new APIError("FORBIDDEN", { message }), "generic"],
      [
        new APIError("FORBIDDEN", { code: "SIGNUP_NOT_AUTHORIZED", message }),
        "authorization",
        "email",
      ],
      [
        new APIError("BAD_REQUEST", { code: "PASSWORD_COMPROMISED", message }),
        "compromised",
        "password",
      ],
      [
        new APIError("BAD_REQUEST", { code: "INVALID_PASSWORD", message }),
        "password",
        "password",
      ],
    ]) {
      state.handler = () => {
        throw failure
      }
      const result = await signUp()
      assert.ok(!(result instanceof Response))
      assert.equal(
        field ? result.fieldErrors[field] : result.error,
        expected[category]
      )
      assert.deepEqual(result.values, {
        firstName: "Test",
        lastName: "Operator",
        email,
      })
      assert.ok(!JSON.stringify(result).includes(message))
      assert.ok(!JSON.stringify(result).includes(fields.password))
    }
    assert.deepEqual(state.subscribed, [])
  })
