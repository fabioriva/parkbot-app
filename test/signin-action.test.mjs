import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { registerHooks } from "node:module"
import test, { beforeEach } from "node:test"
import { betterAuth } from "better-auth/minimal"
import { memoryAdapter } from "better-auth/adapters/memory"
import { APIError } from "better-auth/api"
import ts from "typescript"
import { setLocale } from "../src/paraglide/runtime.js"

const root = new URL("../app/", import.meta.url)
const state = { calls: [], handler: undefined }
globalThis.signinActionTest = state
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "~/lib/auth.server")
      return {
        url: `data:text/javascript,${encodeURIComponent("export const auth={api:{signInEmail:async(args)=>{const s=globalThis.signinActionTest;s.calls.push(args);return s.handler(args);}}};")}`,
        shortCircuit: true,
      }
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
const { action } = await import("../app/routes/auth/signin.tsx")
hooks.deregister()

const email = "operator@example.test"
const password = "Test-password-8234!"
function cookieHeaders() {
  const headers = new Headers({ "Cache-Control": "no-store" })
  headers.append(
    "Set-Cookie",
    "parkbot.session_token=test-session; Path=/; HttpOnly; SameSite=Lax"
  )
  headers.append(
    "Set-Cookie",
    "parkbot.dont_remember=true; Path=/; Expires=Mon, 01 Dec 2036 00:00:00 GMT; HttpOnly"
  )
  return headers
}
async function signIn(fields = { email, password }) {
  const body = new FormData()
  for (const [name, value] of Object.entries(fields)) body.append(name, value)
  return action({
    request: new Request("http://localhost:3000/signin", {
      method: "POST",
      headers: { origin: "http://localhost:3000", cookie: "existing=test" },
      body,
    }),
  })
}
beforeEach(() => {
  setLocale("en", { reload: false })
  state.calls = []
  state.handler = () => ({
    headers: cookieHeaders(),
    response: { url: "/aps-select", user: { email, emailVerified: true } },
  })
})

test("EMAIL_NOT_VERIFIED redirects to verification using an encoded submitted email", async () => {
  const submittedEmail = "operator+alerts&next=1@example.test"
  state.handler = () => {
    throw new APIError("FORBIDDEN", {
      code: "EMAIL_NOT_VERIFIED",
      message: "Email non verificata",
    })
  }
  const response = await signIn({ email: submittedEmail, password })
  assert.ok(response instanceof Response)
  assert.equal(response.status, 302)
  const location = new URL(
    response.headers.get("Location"),
    "http://localhost:3000"
  )
  assert.equal(location.pathname, "/email-verification")
  assert.deepEqual([...location.searchParams], [["email", submittedEmail]])
  assert.ok(!response.headers.get("Location").includes(password))
})

test("explicit API error headers are retained on the verification redirect", async () => {
  const headers = cookieHeaders()
  state.handler = () => {
    throw new APIError("FORBIDDEN", { code: "EMAIL_NOT_VERIFIED" }, headers)
  }
  const response = await signIn()
  assert.deepEqual(response.headers.getSetCookie(), headers.getSetCookie())
  assert.equal(response.headers.get("Cache-Control"), "no-store")
})

test("verified sign-in keeps its destination and every session cookie", async () => {
  const headers = cookieHeaders()
  state.handler = () => ({
    headers,
    response: { url: "/aps-select", user: { email, emailVerified: true } },
  })
  const response = await signIn()
  assert.equal(response.status, 302)
  assert.equal(response.headers.get("Location"), "/aps-select")
  assert.deepEqual(response.headers.getSetCookie(), headers.getSetCookie())
})

test("2FA redirects before reading user details and preserves challenge cookies", async () => {
  const headers = new Headers()
  headers.append(
    "Set-Cookie",
    "parkbot.two_factor=test-challenge; Path=/; HttpOnly"
  )
  headers.append(
    "Set-Cookie",
    "parkbot.session_token=; Path=/; Max-Age=0; HttpOnly"
  )
  state.handler = () => ({ headers, response: { twoFactorRedirect: true } })
  const response = await signIn()
  assert.equal(response.status, 302)
  assert.equal(response.headers.get("Location"), "/2fa-verify")
  assert.deepEqual(response.headers.getSetCookie(), headers.getSetCookie())
})

test("successful responses without a URL still go to system selection", async () => {
  state.handler = () => ({
    headers: new Headers(),
    response: { user: { email, emailVerified: true } },
  })
  assert.equal((await signIn()).headers.get("Location"), "/aps-select")
})

test("the existing unverified-user response fallback retains the returned email and cookies", async () => {
  const headers = cookieHeaders()
  state.handler = () => ({
    headers,
    response: {
      user: { email: "returned+address@example.test", emailVerified: false },
    },
  })
  const response = await signIn()
  const location = new URL(
    response.headers.get("Location"),
    "http://localhost:3000"
  )
  assert.equal(location.pathname, "/email-verification")
  assert.equal(
    location.searchParams.get("email"),
    "returned+address@example.test"
  )
  assert.deepEqual(response.headers.getSetCookie(), headers.getSetCookie())
})

test("only the API error code triggers verification; other failures remain sign-in errors", async () => {
  for (const failure of [
    new APIError("UNAUTHORIZED", {
      code: "INVALID_EMAIL_OR_PASSWORD",
      message: "Email not verified",
    }),
    new Error("EMAIL_NOT_VERIFIED"),
  ]) {
    state.handler = () => {
      throw failure
    }
    const response = await signIn()
    assert.ok(!(response instanceof Response))
    assert.equal(typeof response.message, "string")
  }
})

test("invalid form data never calls authentication and valid requests preserve credentials and options", async () => {
  for (const fields of [
    { password },
    { email: "   ", password },
    { email },
    { email, password: "" },
    { email: new Blob([email]), password },
  ]) {
    const response = await signIn(fields)
    assert.ok(!(response instanceof Response))
    assert.ok(response.fieldErrors?.email || response.fieldErrors?.password)
    assert.equal(typeof response.email, "string")
    assert.ok(!("password" in response))
  }
  assert.deepEqual(state.calls, [])
  const exactPassword = "  password with spaces  "
  await signIn({ email, password: exactPassword })
  assert.equal(state.calls.length, 1)
  const args = state.calls[0]
  assert.equal(args.returnHeaders, true)
  assert.deepEqual(args.body, {
    email,
    password: exactPassword,
    rememberMe: false,
    callbackURL: "/aps-select",
  })
  assert.equal(args.headers.get("cookie"), "existing=test")
})

test("email is trimmed and retained on failure while the password is passed through exactly", async () => {
  state.handler = () => {
    throw new APIError("UNAUTHORIZED", {
      code: "INVALID_EMAIL_OR_PASSWORD",
      message: "Invalid email or password",
    })
  }
  const exactPassword = "  password with spaces  "
  const response = await signIn({
    email: `  ${email}  `,
    password: exactPassword,
  })
  assert.equal(response.email, email)
  assert.equal(state.calls[0].body.email, email)
  assert.equal(state.calls[0].body.password, exactPassword)
  assert.ok(!JSON.stringify(response).includes(exactPassword))
  assert.ok(!("password" in response))
})

test("server email validation is returned as an email field error with the address retained", async () => {
  state.handler = () => {
    throw new APIError("BAD_REQUEST", {
      code: "INVALID_EMAIL",
      message: "Invalid email",
    })
  }
  const response = await signIn({ email: "invalid-address", password })
  assert.equal(response.email, "invalid-address")
  assert.equal(typeof response.fieldErrors?.email, "string")
  assert.equal(response.fieldErrors?.password, undefined)
  assert.equal(response.message, undefined)
})

test("real Better Auth rejects an unverified account into the verification route without issuing a session", async () => {
  const database = { user: [], account: [], session: [], verification: [] }
  const testAuth = betterAuth({
    secret: "signin-action-test-secret-with-at-least-32-characters",
    baseURL: "http://localhost:3000",
    database: memoryAdapter(database),
    emailAndPassword: { enabled: true, requireEmailVerification: true },
    emailVerification: { sendVerificationEmail: async () => {} },
    logger: { disabled: true },
  })
  await testAuth.api.signUpEmail({ body: { email, password, name: "Test" } })
  assert.equal(database.session.length, 0)
  state.handler = (args) => testAuth.api.signInEmail(args)
  const unverified = await signIn()
  assert.equal(unverified.status, 302)
  assert.equal(
    unverified.headers.get("Location"),
    `/email-verification?email=${encodeURIComponent(email)}`
  )
  assert.equal(database.session.length, 0)
  assert.deepEqual(unverified.headers.getSetCookie(), [])
  const wrongPassword = await signIn({
    email,
    password: "Wrong-password-8234!",
  })
  assert.ok(!(wrongPassword instanceof Response))
  assert.equal(database.session.length, 0)
  database.user[0].emailVerified = true
  const verified = await signIn()
  assert.equal(verified.status, 302)
  assert.equal(verified.headers.get("Location"), "/aps-select")
  assert.equal(database.session.length, 1)
  assert.ok(
    verified.headers
      .getSetCookie()
      .some((cookie) => cookie.startsWith("better-auth.session_token="))
  )
})

for (const locale of ["it", "en"])
  test(`credentials, rate limits and service failures have localized safe feedback (${locale})`, async () => {
    setLocale(locale, { reload: false })
    for (const [failure, expected] of [
      [
        new APIError("UNAUTHORIZED", {
          code: "INVALID_EMAIL_OR_PASSWORD",
          message: "Private credential details",
        }),
        locale === "it"
          ? "Email o password non corrette."
          : "Incorrect email or password.",
      ],
      [
        new APIError("UNAUTHORIZED", {
          code: "INVALID_PASSWORD",
          message: "Private password details",
        }),
        locale === "it"
          ? "Email o password non corrette."
          : "Incorrect email or password.",
      ],
      [
        new APIError("BAD_REQUEST", {
          code: "PASSWORD_TOO_LONG",
          message: "Private password details",
        }),
        locale === "it"
          ? "Email o password non corrette."
          : "Incorrect email or password.",
      ],
      [
        new APIError("TOO_MANY_REQUESTS", {
          message: "Private rate limit details",
        }),
        locale === "it"
          ? "Troppi tentativi di accesso."
          : "Too many sign-in attempts.",
      ],
      [
        new APIError("INTERNAL_SERVER_ERROR", {
          message: "Private database details",
        }),
        locale === "it"
          ? "Servizio temporaneamente non disponibile."
          : "The service is temporarily unavailable.",
      ],
      [
        new Error("Private network details"),
        locale === "it"
          ? "Servizio temporaneamente non disponibile."
          : "The service is temporarily unavailable.",
      ],
      [
        new APIError("BAD_REQUEST", {
          code: "UNKNOWN",
          message: "Private internal details",
        }),
        locale === "it" ? "Impossibile accedere." : "Unable to sign in.",
      ],
    ]) {
      state.handler = () => {
        throw failure
      }
      const response = await signIn()
      assert.ok(!(response instanceof Response))
      assert.ok(response.message.includes(expected), expected)
      assert.equal(response.email, email)
      assert.ok(!JSON.stringify(response).includes("Private"))
      assert.ok(!JSON.stringify(response).includes(password))
      assert.equal(response.fieldErrors, undefined)
    }
  })
