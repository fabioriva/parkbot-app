import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { registerHooks } from "node:module"
import test, { beforeEach } from "node:test"
import { Children, createElement, isValidElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import { setLocale } from "../src/paraglide/runtime.js"

const root = new URL("../app/", import.meta.url)
const state = {
  values: [],
  index: 0,
  refs: [],
  refIndex: 0,
  effects: [],
  focused: [],
  calls: 0,
  navigation: { state: "idle" },
}
globalThis.signinFormTest = state
const Form = (props) => createElement("form", props)
globalThis.signinTestForm = Form
const mock = (source) => ({
  url: `data:text/javascript,${encodeURIComponent(source)}`,
  shortCircuit: true,
})
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (
      specifier === "react" &&
      context.parentURL?.endsWith("/auth/signin.tsx")
    )
      return mock(
        "export const useId=()=> 'signin-form';export const useEffect=effect=>globalThis.signinFormTest.effects.push(effect);export const useRef=initial=>{const s=globalThis.signinFormTest;return s.refs[s.refIndex++]??={current:initial}};export const useState=initial=>{const s=globalThis.signinFormTest;const i=s.index++;if(i===s.values.length)s.values.push(initial);return[s.values[i],value=>{s.values[i]=typeof value==='function'?value(s.values[i]):value}];};"
      )
    if (specifier === "react-router")
      return mock(
        "export const Form=globalThis.signinTestForm;export const redirect=()=>{};export const useNavigation=()=>({...globalThis.signinFormTest.navigation});"
      )
    if (specifier === "~/lib/auth.server")
      return mock(
        "export const auth={api:{signInEmail(){globalThis.signinFormTest.calls++;throw new Error('Unexpected authentication')}}};"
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
const { default: Signin } = await import("../app/routes/auth/signin.tsx")
hooks.deregister()
function findAll(element, predicate) {
  if (!isValidElement(element)) return []
  return [
    ...(predicate(element) ? [element] : []),
    ...Children.toArray(element.props.children).flatMap((child) =>
      findAll(child, predicate)
    ),
  ]
}
const find = (tree, predicate) => findAll(tree, predicate)[0]
function page(actionData) {
  state.index = 0
  state.refIndex = 0
  state.effects = []
  return Signin({ actionData })
}
const field = (tree, name) =>
  find(tree, (element) => element.props.name === name)
const form = (tree) => find(tree, (element) => element.type === Form)
function setInputs(email = "", password = "", typeMismatch = false) {
  const tree = page()
  field(tree, "email").props.ref.current = {
    value: email,
    validity: { typeMismatch },
    focus() {
      state.focused.push("email")
    },
  }
  field(tree, "password").props.ref.current = {
    value: password,
    focus() {
      state.focused.push("password")
    },
  }
}
function submit(tree) {
  let prevented = false
  form(tree).props.onSubmit({
    preventDefault() {
      prevented = true
    },
  })
  return prevented
}
function reset() {
  Object.assign(state, {
    values: [],
    index: 0,
    refs: [],
    refIndex: 0,
    effects: [],
    focused: [],
    calls: 0,
    navigation: { state: "idle" },
  })
  setLocale("en", { reload: false })
}
beforeEach(reset)

for (const locale of ["it", "en"])
  test(`form labels, autocomplete and localized inline errors are accessible (${locale})`, () => {
    setLocale(locale, { reload: false })
    let tree = page()
    assert.equal(form(tree).props.noValidate, true)
    assert.ok(
      find(
        tree,
        (element) => element.props.id === form(tree).props["aria-labelledby"]
      )
    )
    for (const name of ["email", "password"]) {
      const input = field(tree, name)
      assert.ok(
        find(tree, (element) => element.props.htmlFor === input.props.id)
      )
      assert.equal(input.props.required, true)
      assert.equal(input.props["aria-invalid"], false)
    }
    assert.equal(field(tree, "email").props.type, "email")
    assert.equal(field(tree, "email").props.autoComplete, "username")
    assert.equal(field(tree, "email").props.autoCapitalize, "none")
    assert.equal(field(tree, "email").props.spellCheck, false)
    assert.equal(field(tree, "password").props.autoComplete, "current-password")
    assert.equal(field(tree, "password").props.minLength, undefined)
    setInputs()
    assert.equal(submit(page()), true)
    tree = page()
    const html = renderToStaticMarkup(tree)
    for (const name of ["email", "password"]) {
      const input = field(tree, name)
      assert.equal(input.props["aria-invalid"], true)
      assert.ok(
        find(
          tree,
          (element) => element.props.id === input.props["aria-describedby"]
        )
      )
    }
    assert.ok(
      html.includes(
        locale === "it"
          ? "Inserisci la tua email."
          : "Enter your email address."
      )
    )
    assert.ok(
      html.includes(
        locale === "it" ? "Inserisci la tua password." : "Enter your password."
      )
    )
    assert.deepEqual(state.focused, ["email"])
  })

test("invalid email and missing password stop submission and focus the first invalid field", () => {
  for (const [email, password, mismatch, expected] of [
    ["", "", false, "email"],
    ["malformed", "secret", true, "email"],
    ["operator@example.test", "", false, "password"],
  ]) {
    reset()
    setInputs(email, password, mismatch)
    assert.equal(submit(page()), true)
    assert.deepEqual(state.focused, [expected])
    assert.equal(field(page(), expected).props["aria-invalid"], true)
  }
  assert.equal(state.calls, 0)
})

test("valid native input values and autofilled credentials pass through unchanged without creation rules", () => {
  for (const password of ["x", "  password with spaces  "]) {
    reset()
    setInputs("operator@example.test", password)
    assert.equal(submit(page()), false)
    const tree = page()
    assert.equal(field(tree, "password").props.ref.current.value, password)
    assert.equal(field(tree, "password").props.value, undefined)
    assert.equal(field(tree, "password").props.defaultValue, undefined)
    assert.deepEqual(state.focused, [])
  }
})

test("server field errors restore the email and focus the associated input", () => {
  for (const name of ["email", "password"]) {
    reset()
    setInputs()
    const feedback = {
      email: "operator+alerts@example.test",
      fieldErrors: { [name]: "Please correct this field" },
    }
    const tree = page(feedback)
    assert.equal(field(tree, "email").props.defaultValue, feedback.email)
    assert.equal(field(tree, "password").props.defaultValue, undefined)
    assert.equal(field(tree, "password").props.value, undefined)
    assert.equal(field(tree, name).props["aria-invalid"], true)
    state.effects.forEach((effect) => effect())
    assert.deepEqual(state.focused, [name])
    assert.ok(
      renderToStaticMarkup(tree).includes(
        'value="operator+alerts@example.test"'
      )
    )
  }
})

test("editing clears stale field and form errors, and general login errors have a focus target", () => {
  setInputs()
  const feedback = {
    email: "operator@example.test",
    fieldErrors: { email: "Invalid email" },
  }
  let tree = page(feedback)
  field(tree, "email").props.onChange()
  assert.equal(field(page(feedback), "email").props["aria-invalid"], false)
  const failedLogin = {
    email: "operator@example.test",
    message: "Invalid credentials",
  }
  tree = page(failedLogin)
  const error = find(tree, (element) => element.props.tabIndex === -1)
  assert.ok(error)
  error.props.ref.current = {
    focus() {
      state.focused.push("error")
    },
  }
  state.effects.forEach((effect) => effect())
  tree = page(failedLogin)
  assert.ok(renderToStaticMarkup(tree).includes("Invalid credentials"))
  assert.deepEqual(state.focused, ["error"])
  field(tree, "password").props.onChange()
  assert.ok(
    !renderToStaticMarkup(page(failedLogin)).includes("Invalid credentials")
  )
})

test("visibility toggle does not submit the form, change credentials or break field associations", () => {
  setInputs("operator@example.test", "  exact password  ")
  let tree = page()
  const id = field(tree, "password").props.id
  const toggle = find(tree, (element) => element.props["aria-controls"] === id)
  assert.equal(toggle.props.type, "button")
  toggle.props.onClick()
  tree = page()
  assert.equal(field(tree, "password").props.type, "text")
  assert.equal(
    field(tree, "password").props.ref.current.value,
    "  exact password  "
  )
  assert.ok(find(tree, (element) => element.props.htmlFor === id))
  assert.equal(state.calls, 0)
})

test("submission lock blocks duplicates before navigation renders and lasts through loading", () => {
  setInputs("operator@example.test", "  exact password  ")
  let tree = page()
  state.effects.forEach((effect) => effect())
  assert.equal(submit(tree), false)
  assert.equal(submit(tree), true)
  const toggle = find(
    tree,
    (element) =>
      element.props["aria-controls"] === field(tree, "password").props.id
  )
  toggle.props.onClick()
  assert.equal(field(page(), "password").props.type, "password")
  for (const phase of ["submitting", "loading"]) {
    state.navigation = { state: phase, formAction: "/signin" }
    tree = page()
    state.effects.forEach((effect) => effect())
    assert.equal(form(tree).props["aria-busy"], true)
    assert.equal(submit(tree), true)
    const button = find(tree, (element) => element.props.type === "submit")
    assert.equal(button.props.disabled, true)
    assert.equal(button.props["aria-busy"], true)
    const eye = find(
      tree,
      (element) =>
        element.props["aria-controls"] === field(tree, "password").props.id
    )
    assert.equal(eye.props.disabled, true)
    for (const name of ["email", "password"]) {
      assert.equal(field(tree, name).props.readOnly, true)
      assert.equal(field(tree, name).props.disabled, undefined)
      assert.equal(field(tree, name).props.name, name)
    }
    assert.ok(renderToStaticMarkup(tree).includes("Signing in…"))
    assert.equal(
      field(tree, "password").props.ref.current.value,
      "  exact password  "
    )
  }
  state.navigation = { state: "idle" }
  const feedback = {
    email: "operator@example.test",
    message: "Incorrect email or password.",
  }
  tree = page(feedback)
  const alert = find(tree, (element) => element.props.tabIndex === -1)
  alert.props.ref.current = {
    focus() {
      state.focused.push("error")
    },
  }
  state.effects.forEach((effect) => effect())
  tree = page(feedback)
  assert.equal(form(tree).props["aria-busy"], false)
  assert.equal(field(tree, "password").props.readOnly, false)
  assert.equal(submit(tree), false)
  assert.deepEqual(state.focused, ["error"])
})

test("pending state applies only to an active sign-in navigation", () => {
  for (const navigation of [
    { state: "idle", formAction: "/signin" },
    { state: "loading", formAction: "/signup" },
    { state: "loading" },
  ]) {
    state.navigation = navigation
    const tree = page()
    assert.equal(form(tree).props["aria-busy"], false)
    assert.equal(
      find(tree, (element) => element.props.type === "submit").props.disabled,
      false
    )
    assert.equal(field(tree, "email").props.readOnly, false)
  }
})

for (const locale of ["it", "en"])
  test(`pending feedback is localized and hides old errors until navigation finishes (${locale})`, () => {
    setLocale(locale, { reload: false })
    setInputs("operator@example.test", "secret")
    const feedback = {
      email: "operator@example.test",
      fieldErrors: { email: "Old field error" },
      message: "Old sign-in error",
    }
    state.navigation = { state: "submitting", formAction: "/signin" }
    const tree = page(feedback)
    const html = renderToStaticMarkup(tree)
    assert.ok(
      html.includes(locale === "it" ? "Accesso in corso…" : "Signing in…")
    )
    assert.ok(!html.includes("Old field error"))
    assert.ok(!html.includes("Old sign-in error"))
    state.effects.forEach((effect) => effect())
    assert.deepEqual(state.focused, [])
  })
