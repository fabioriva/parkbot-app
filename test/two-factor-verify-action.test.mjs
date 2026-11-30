import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { registerHooks } from "node:module"
import test, { beforeEach } from "node:test"
import { APIError } from "better-auth/api"
import { betterAuth } from "better-auth/minimal"
import { memoryAdapter } from "better-auth/adapters/memory"
import { twoFactor } from "better-auth/plugins"
import { base32 } from "@better-auth/utils/base32"
import ts from "typescript"
import { setLocale } from "../src/paraglide/runtime.js"

const root = new URL("../app/", import.meta.url)
const state = {
  calls: [],
  handler: undefined,
}
globalThis.verifyActionTest = state
const mock = (source) => ({
  url: `data:text/javascript,${encodeURIComponent(source)}`,
  shortCircuit: true,
})
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "~/lib/auth.server")
      return mock(
        "export const auth={api:{verifyTOTP:async(args)=>{const s=globalThis.verifyActionTest;s.calls.push(args);return s.handler(args);}}};"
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

const { action } = await import("../app/routes/auth/two-factor-verify.tsx")
hooks.deregister()
async function verify(
  code = "012345",
  headers = new Headers({ cookie: "parkbot.two_factor=challenge" })
) {
  const body = new FormData()
  if (code !== null) body.append("totp", code)
  return action({
    request: new Request("http://localhost:3000/2fa-verify", {
      method: "POST",
      headers,
      body,
    }),
  })
}
beforeEach(() => {
  setLocale("en", { reload: false })
  state.calls = []
  state.handler = () => Response.json({ status: true })
})
function cookies() {
  const headers = new Headers({
    "Content-Length": "123",
    "Content-Encoding": "gzip",
    "Retry-After": "30",
  })
  headers.append(
    "Set-Cookie",
    "parkbot.two_factor=; Path=/; Max-Age=0; HttpOnly"
  )
  headers.append(
    "Set-Cookie",
    "parkbot.session_token=synthetic; Path=/; HttpOnly"
  )
  return headers
}
test("invalid input is rejected locally and never reaches authentication", async () => {
  for (const code of [
    null,
    "",
    "  ",
    "12345",
    "1234567",
    "12a456",
    new Blob(["123456"]),
  ]) {
    const result = await verify(code)
    assert.equal(result.init.status, 400)
    assert.equal(typeof result.data.fieldError, "string")
    assert.ok(!JSON.stringify(result.data).includes("12345"))
  }
  assert.deepEqual(state.calls, [])
})
test("leading zeroes and challenge headers survive; success keeps all cookies without API body headers", async () => {
  const headers = cookies()
  state.handler = () => Response.json({ status: true }, { headers })
  const result = await verify(" 012345 ")
  assert.equal(state.calls[0].body.code, "012345")
  assert.equal(
    state.calls[0].headers.get("cookie"),
    "parkbot.two_factor=challenge"
  )
  assert.deepEqual(state.calls[0].body, { code: "012345" })
  assert.equal(result.headers.get("Location"), "/aps-select")
  assert.deepEqual(result.headers.getSetCookie(), headers.getSetCookie())
  assert.equal(result.headers.get("Content-Length"), null)
  assert.equal(result.headers.get("Content-Encoding"), null)
  assert.equal(result.headers.get("Cache-Control"), "no-store")
})
for (const locale of ["it", "en"])
  test(`structured errors are localized, preserve cookies and never reveal diagnostics (${locale})`, async () => {
    setLocale(locale, { reload: false })
    const invalid =
      locale === "it"
        ? "Codice non valido o scaduto. Controlla l’app e riprova."
        : "Invalid or expired code. Check your app and try again."
    const headers = cookies()
    for (const [status, code, field, restart] of [
      [401, "INVALID_CODE", true, false],
      [400, "OTP_HAS_EXPIRED", true, false],
      [401, "INVALID_TWO_FACTOR_COOKIE", false, true],
      [400, "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE", false, true],
      [429, "ACCOUNT_TEMPORARILY_LOCKED", false, false],
      [400, "TOTP_NOT_ENABLED", false, true],
      [500, "UNKNOWN", false, false],
      [400, "UNKNOWN", false, false],
    ]) {
      state.handler = () =>
        Response.json(
          { code, message: "private diagnostic" },
          { status, headers }
        )
      const result = await verify()
      assert.equal(result.init.status, status)
      assert.equal(!!result.data.restart, restart)
      assert.equal(
        typeof (field ? result.data.fieldError : result.data.message),
        "string"
      )
      if (field) assert.equal(result.data.fieldError, invalid)
      assert.ok(!JSON.stringify(result.data).includes("private diagnostic"))
      assert.deepEqual(
        result.init.headers.getSetCookie(),
        headers.getSetCookie()
      )
      assert.equal(result.init.headers.get("Retry-After"), "30")
    }
  })
test("thrown API failures and malformed responses have safe feedback", async () => {
  const headers = cookies()
  state.handler = () => {
    throw new APIError(
      "UNAUTHORIZED",
      { code: "INVALID_TWO_FACTOR_COOKIE" },
      headers
    )
  }
  let result = await verify()
  assert.equal(result.data.restart, true)
  assert.deepEqual(result.init.headers.getSetCookie(), headers.getSetCookie())
  state.handler = () =>
    new Response("private diagnostic", { status: 502, headers })
  result = await verify()
  assert.equal(result.init.status, 502)
  assert.ok(!JSON.stringify(result.data).includes("private diagnostic"))
  state.handler = () => {
    throw new Error("private diagnostic")
  }
  result = await verify()
  assert.equal(result.init.status, 503)
  assert.ok(!JSON.stringify(result.data).includes("private diagnostic"))
})

test("real Better Auth exchanges a challenge for a session and rejects replay", async () => {
  const database = {
    user: [],
    account: [],
    session: [],
    verification: [],
    twoFactor: [],
  }
  const appAuth = betterAuth({
    secret: "two-factor-verify-test-secret-with-at-least-32-characters",
    baseURL: "http://localhost:3000",
    database: memoryAdapter(database),
    emailAndPassword: { enabled: true },
    plugins: [twoFactor()],
    logger: { disabled: true },
  })
  const jar = (headers) =>
    new Headers({
      cookie: headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; "),
    })
  const email = "operator@example.test"
  const password = "Test-password-8234!"
  const registered = await appAuth.api.signUpEmail({
    body: { email, password, name: "Test" },
    returnHeaders: true,
  })
  const headers = jar(registered.headers)
  const enabled = await appAuth.api.enableTwoFactor({
    headers,
    body: { password },
  })
  const encoded = new URL(enabled.totpURI).searchParams.get("secret")
  const secret = new TextDecoder().decode(base32.decode(encoded))
  let current = await appAuth.api.generateTOTP({ body: { secret } })
  const enrolled = await appAuth.api.verifyTOTP({
    headers,
    body: { code: current.code },
    returnHeaders: true,
  })
  await appAuth.api.signOut({ headers: jar(enrolled.headers) })
  const challenge = await appAuth.api.signInEmail({
    body: { email, password },
    returnHeaders: true,
  })
  assert.equal(challenge.response.twoFactorRedirect, true)
  const challengeHeaders = jar(challenge.headers)
  assert.equal(
    await appAuth.api.getSession({ headers: challengeHeaders }),
    null
  )
  state.handler = (args) => appAuth.api.verifyTOTP(args)
  const missing = await verify("012345", new Headers())
  assert.equal(missing.data.restart, true)
  current = await appAuth.api.generateTOTP({ body: { secret } })
  const wrong = String((Number(current.code) + 1) % 1000000).padStart(6, "0")
  const rejected = await verify(wrong, challengeHeaders)
  assert.equal(typeof rejected.data.fieldError, "string")
  current = await appAuth.api.generateTOTP({ body: { secret } })
  const result = await verify(current.code, challengeHeaders)
  assert.equal(result.headers.get("Location"), "/aps-select")
  const session = await appAuth.api.getSession({ headers: jar(result.headers) })
  assert.equal(session.user.email, email)
  assert.equal(session.user.twoFactorEnabled, true)
  assert.ok(
    result.headers
      .getSetCookie()
      .some(
        (cookie) => cookie.includes("two_factor=") && /max-age=0/i.test(cookie)
      )
  )
  const replay = await verify(current.code, challengeHeaders)
  assert.equal(replay.data.restart, true)
})
