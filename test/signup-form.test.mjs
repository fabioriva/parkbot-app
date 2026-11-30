import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { registerHooks } from "node:module"
import test, { beforeEach } from "node:test"
import { Children, createElement, isValidElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import { setLocale } from "../src/paraglide/runtime.js"

const root = new URL("../app/", import.meta.url)
const state = {}
globalThis.signupFormTest = state
const Form = (props) => createElement("form", props)
globalThis.signupTestForm = Form
const mock = (source) => ({
  url: `data:text/javascript,${encodeURIComponent(source)}`,
  shortCircuit: true,
})
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (
      specifier === "react" &&
      context.parentURL?.endsWith("/auth/signup.tsx")
    )
      return mock(
        "export const useId=()=> 'signup-form';export const useEffect=effect=>globalThis.signupFormTest.effects.push(effect);export const useRef=initial=>{const s=globalThis.signupFormTest;return s.refs[s.refIndex++]??={current:initial}};export const useState=initial=>{const s=globalThis.signupFormTest;const i=s.index++;if(i===s.values.length)s.values.push(initial);return[s.values[i],value=>{s.values[i]=typeof value==='function'?value(s.values[i]):value}];};"
      )
    if (specifier === "react-router")
      return mock(
        "export const Form=globalThis.signupTestForm;export const redirect=()=>{};export const useNavigation=()=>globalThis.signupFormTest.navigation;"
      )
    if (specifier === "~/lib/auth.server") return mock("export const auth={};")
    if (specifier === "~/lib/subscription.server")
      return mock(
        "export const findSubscriptionByEmail=()=>{};export const markSubscriptionRegistered=()=>{};"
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
const { default: Signup } = await import("../app/routes/auth/signup.tsx")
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
const field = (tree, name) =>
  find(tree, (element) => element.props.name === name)
const form = (tree) => find(tree, (element) => element.type === Form)
function page(actionData) {
  state.index = 0
  state.refIndex = 0
  state.effects = []
  return Signup({ actionData })
}
const names = ["first-name", "last-name", "email", "password", "confirm"]
const valid = {
  "first-name": "Test",
  "last-name": "Operator",
  email: "operator@example.test",
  password: "Test-password-8234!",
  confirm: "Test-password-8234!",
}
function fill(values = valid, actionData) {
  const tree = page(actionData)
  for (const name of names)
    field(tree, name).props.ref({
      value: values[name] ?? "",
      validity: { typeMismatch: false },
      focus() {
        state.focused.push(name)
      },
    })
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
    navigation: { state: "idle" },
  })
  setLocale("en", { reload: false })
}
beforeEach(reset)

for (const locale of ["it", "en"])
  test(`labels, hints and validation errors are connected to their inputs (${locale})`, () => {
    setLocale(locale, { reload: false })
    let tree = page()
    assert.ok(
      find(
        tree,
        (element) => element.props.id === form(tree).props["aria-labelledby"]
      )
    )
    for (const name of names) {
      const input = field(tree, name)
      assert.ok(
        find(tree, (element) => element.props.htmlFor === input.props.id)
      )
      assert.equal(input.props["aria-invalid"], false)
    }
    assert.equal(field(tree, "first-name").props.autoComplete, "given-name")
    assert.equal(field(tree, "last-name").props.autoComplete, "family-name")
    assert.equal(field(tree, "password").props.autoComplete, "new-password")
    assert.equal(field(tree, "confirm").props.autoComplete, "new-password")
    fill({})
    assert.equal(submit(page()), true)
    tree = page()
    for (const name of names) {
      const input = field(tree, name)
      assert.equal(input.props["aria-invalid"], true)
      for (const id of input.props["aria-describedby"].split(" "))
        assert.ok(find(tree, (element) => element.props.id === id))
    }
    const html = renderToStaticMarkup(tree)
    assert.ok(
      html.includes(
        locale === "it" ? "Inserisci il tuo nome." : "Enter your first name."
      )
    )
    assert.deepEqual(state.focused, ["first-name"])
  })

test("client validation focuses the first invalid field and checks password limits and confirmation", () => {
  for (const [overrides, expected] of [
    [{ "first-name": "  " }, "first-name"],
    [{ "last-name": "" }, "last-name"],
    [{ email: "invalid" }, "email"],
    [{ password: "1234567", confirm: "1234567" }, "password"],
    [{ password: "x".repeat(129), confirm: "x".repeat(129) }, "password"],
    [{ confirm: "" }, "confirm"],
    [{ confirm: "Different-password-9345!" }, "confirm"],
  ]) {
    reset()
    fill({ ...valid, ...overrides })
    assert.equal(submit(page()), true)
    assert.deepEqual(state.focused, [expected])
    assert.equal(field(page(), expected).props["aria-invalid"], true)
  }
  reset()
  fill()
  field(page(), "email").props.ref({
    value: valid.email,
    validity: { typeMismatch: true },
    focus() {
      state.focused.push("email")
    },
  })
  assert.equal(submit(page()), true)
  assert.deepEqual(state.focused, ["email"])
})

test("valid password boundaries and spaces pass validation without altering input values", () => {
  for (const password of [
    "12345678",
    "x".repeat(128),
    "  Password with spaces  ",
  ]) {
    reset()
    fill({ ...valid, password, confirm: password })
    assert.equal(submit(page()), false)
    assert.deepEqual(state.focused, [])
  }
})

test("failed submissions retain public values and focus the first server error", () => {
  const actionData = {
    values: { firstName: "Test", lastName: "Operator", email: valid.email },
    fieldErrors: { email: "Already registered", confirm: "Passwords differ" },
  }
  fill(valid, actionData)
  const tree = page(actionData)
  state.effects.forEach((effect) => effect())
  assert.deepEqual(state.focused, ["email"])
  assert.equal(field(tree, "first-name").props.defaultValue, "Test")
  assert.equal(field(tree, "last-name").props.defaultValue, "Operator")
  assert.equal(field(tree, "email").props.defaultValue, valid.email)
  for (const name of ["password", "confirm"]) {
    assert.equal(field(tree, name).props.value, undefined)
    assert.equal(field(tree, name).props.defaultValue, undefined)
  }
})

test("editing clears relevant errors while a new failed request displays them again", () => {
  const actionData = {
    values: { firstName: "Test", lastName: "Operator", email: valid.email },
    fieldErrors: { email: "Already registered", confirm: "Passwords differ" },
  }
  let tree = page(actionData)
  field(tree, "email").props.onChange()
  tree = page(actionData)
  assert.equal(field(tree, "email").props["aria-invalid"], false)
  assert.equal(field(tree, "confirm").props["aria-invalid"], true)
  field(tree, "password").props.onChange()
  assert.equal(field(page(actionData), "confirm").props["aria-invalid"], false)
  const nextResponse = structuredClone(actionData)
  assert.equal(field(page(nextResponse), "email").props["aria-invalid"], true)
})

test("visibility controls remain independent and never submit the form", () => {
  let tree = page()
  const toggle = (name) =>
    find(
      tree,
      (element) => element.props["aria-controls"] === field(tree, name).props.id
    )
  assert.equal(toggle("password").props.type, "button")
  toggle("password").props.onClick()
  tree = page()
  assert.equal(field(tree, "password").props.type, "text")
  assert.equal(field(tree, "confirm").props.type, "password")
  toggle("confirm").props.onClick()
  tree = page()
  assert.equal(field(tree, "confirm").props.type, "text")
})

test("generic server errors receive focus without being attached to an arbitrary field", () => {
  const actionData = {
    values: { firstName: "Test", lastName: "Operator", email: valid.email },
    error: "Service unavailable",
  }
  const tree = page(actionData)
  const error = find(
    tree,
    (element) => element.props.children === actionData.error
  )
  error.props.ref.current = {
    focus() {
      state.focused.push("message")
    },
  }
  assert.equal(error.props.tabIndex, -1)
  state.effects.forEach((effect) => effect())
  assert.deepEqual(state.focused, ["message"])
  assert.ok(names.every((name) => !field(tree, name).props["aria-invalid"]))
})

test("a second valid submit is blocked immediately before navigation updates", () => {
  fill()
  const tree = page()
  assert.equal(submit(tree), false)
  assert.equal(submit(tree), true)
  const toggle = find(
    tree,
    (element) =>
      element.props["aria-controls"] === field(tree, "password").props.id
  )
  toggle.props.onClick()
  assert.equal(field(page(), "password").props.type, "password")
})

test("invalid input does not lock a corrected submission", () => {
  fill({ ...valid, confirm: "" })
  assert.equal(submit(page()), true)
  fill()
  assert.equal(submit(page()), false)
  assert.equal(submit(page()), true)
})

for (const locale of ["it", "en"])
  test(`pending submission shows localized status and keeps inputs in the form (${locale})`, () => {
    for (const phase of ["submitting", "loading"]) {
      reset()
      setLocale(locale, { reload: false })
      state.navigation = { state: phase, formAction: "/signup" }
      let tree = page()
      const button = find(tree, (element) => element.props.type === "submit")
      assert.equal(button.props.disabled, true)
      assert.equal(button.props["aria-busy"], true)
      assert.equal(form(tree).props["aria-busy"], true)
      for (const name of names) {
        const input = field(tree, name)
        assert.equal(input.props.readOnly, true)
        assert.ok(!input.props.disabled)
        assert.equal(input.props["aria-invalid"], false)
      }
      for (const name of ["password", "confirm"]) {
        const toggle = find(
          tree,
          (element) =>
            element.props["aria-controls"] === field(tree, name).props.id
        )
        assert.equal(toggle.props.disabled, true)
        toggle.props.onClick()
      }
      tree = page()
      assert.equal(field(tree, "password").props.type, "password")
      assert.equal(field(tree, "confirm").props.type, "password")
      assert.equal(submit(tree), true)
      const html = renderToStaticMarkup(tree)
      assert.ok(
        html.includes(locale === "it" ? "Registrazione…" : "Signing up…")
      )
    }
  })

test("the submission lock lasts through loading and is released after an error", () => {
  fill()
  assert.equal(submit(page()), false)
  for (const phase of ["submitting", "loading"]) {
    state.navigation = { state: phase, formAction: "/signup" }
    const tree = page()
    state.effects.forEach((effect) => effect())
    assert.equal(submit(tree), true)
  }
  const response = {
    values: { firstName: "Test", lastName: "Operator", email: valid.email },
    fieldErrors: { email: "Already registered" },
  }
  state.navigation = { state: "idle" }
  let tree = page(response)
  state.effects.forEach((effect) => effect())
  tree = page(response)
  assert.ok(names.every((name) => !field(tree, name).props.readOnly))
  assert.equal(
    find(tree, (element) => element.props.type === "submit").props.disabled,
    false
  )
  assert.deepEqual(state.focused, ["email"])
  assert.equal(submit(tree), false)
  assert.equal(submit(tree), true)
})

test("unrelated navigations do not show signup progress", () => {
  state.navigation = { state: "loading", formAction: "/signin" }
  fill()
  const tree = page()
  assert.equal(
    find(tree, (element) => element.props.type === "submit").props.disabled,
    false
  )
  assert.equal(form(tree).props["aria-busy"], false)
  assert.equal(submit(tree), false)
})
