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
globalThis.verifyFormTest = state
const Form = (props) => createElement("form", props)
globalThis.verifyTestForm = Form
const mock = (source) => ({
  url: `data:text/javascript,${encodeURIComponent(source)}`,
  shortCircuit: true,
})
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (
      specifier === "react" &&
      context.parentURL?.endsWith("/auth/two-factor-verify.tsx")
    )
      return mock(
        "export const useId=()=> 'verify-form';export const useEffect=effect=>globalThis.verifyFormTest.effects.push(effect);export const useRef=initial=>{const s=globalThis.verifyFormTest;return s.refs[s.refIndex++]??={current:initial}};export const useState=initial=>{const s=globalThis.verifyFormTest;const i=s.index++;if(i===s.values.length)s.values.push(initial);return[s.values[i],value=>{s.values[i]=typeof value==='function'?value(s.values[i]):value}];};"
      )
    if (specifier === "react-router")
      return mock(
        "export const Form=globalThis.verifyTestForm;export const data=()=>{};export const redirect=()=>{};export const useNavigation=()=>globalThis.verifyFormTest.navigation;"
      )
    if (specifier === "~/lib/auth.server") return mock("export const auth={};")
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

const { default: Verify } =
  await import("../app/routes/auth/two-factor-verify.tsx")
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
  return Verify({ actionData })
}
const input = (tree) => find(tree, (e) => e.props.name === "totp")
const form = (tree) => find(tree, (e) => e.type === Form)
const button = (tree) => find(tree, (e) => e.props.type === "submit")
function fill(value = "012345", response) {
  input(page(response)).props.ref.current = {
    value,
    focus() {
      state.focused++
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
beforeEach(() => {
  Object.assign(state, {
    values: [],
    index: 0,
    refs: [],
    refIndex: 0,
    effects: [],
    focused: 0,
    navigation: { state: "idle" },
  })
  setLocale("en", { reload: false })
})
for (const locale of ["it", "en"])
  test(`accessible six-digit input, inline feedback and recovery link (${locale})`, () => {
    setLocale(locale, { reload: false })
    fill("123")
    let tree = page()
    const control = input(tree)
    assert.equal(control.props.type, "text")
    assert.equal(control.props.inputMode, "numeric")
    assert.equal(control.props.autoComplete, "one-time-code")
    assert.ok(find(tree, (e) => e.props.htmlFor === control.props.id))
    assert.ok(find(tree, (e) => e.props.href === "/2fa-reset"))
    assert.equal(submit(tree), true)
    tree = page()
    assert.equal(input(tree).props["aria-invalid"], true)
    for (const id of input(tree).props["aria-describedby"].split(" "))
      assert.ok(find(tree, (e) => e.props.id === id))
    assert.equal(state.focused, 1)
    const html = renderToStaticMarkup(tree)
    assert.ok(
      html.includes(
        locale === "it"
          ? "Inserisci un codice di sei cifre."
          : "Enter a six-digit code."
      )
    )
    input(tree).props.onChange()
    assert.equal(input(page()).props["aria-invalid"], false)
  })
test("valid code passes unchanged and immediately locks double submission", () => {
  fill()
  const tree = page()
  assert.equal(submit(tree), false)
  assert.equal(submit(tree), true)
  assert.equal(input(tree).props.ref.current.value, "012345")
})
test("invalid input does not lock a corrected retry", () => {
  fill("123")
  assert.equal(submit(page()), true)
  fill()
  assert.equal(submit(page()), false)
})
test("pending states lock inputs and show progress, then release after server error", () => {
  fill()
  assert.equal(submit(page()), false)
  for (const phase of ["submitting", "loading"]) {
    state.navigation = { state: phase, formAction: "/2fa-verify" }
    const tree = page()
    state.effects.forEach((f) => f())
    assert.equal(button(tree).props.disabled, true)
    assert.equal(input(tree).props.readOnly, true)
    assert.ok(!input(tree).props.disabled)
    assert.equal(submit(tree), true)
    assert.ok(renderToStaticMarkup(tree).includes("Verifying…"))
  }
  state.navigation = { state: "idle" }
  const response = { fieldError: "Invalid code" }
  let tree = page(response)
  state.effects.forEach((f) => f())
  tree = page(response)
  assert.equal(input(tree).props["aria-invalid"], true)
  assert.equal(button(tree).props.disabled, false)
  assert.equal(state.focused, 1)
  assert.equal(submit(tree), false)
})
test("editing hides an old server error but never hides a new response", () => {
  const response = { fieldError: "Invalid code" }
  let tree = page(response)
  input(tree).props.onChange()
  assert.equal(input(page(response)).props["aria-invalid"], false)
  assert.equal(input(page({ ...response })).props["aria-invalid"], true)
})
test("expired verification provides sign-in recovery and blocks further submits", () => {
  const response = { message: "Sign in again", restart: true }
  fill("012345", response)
  let tree = page(response)
  const alert = find(tree, (e) => e.props.tabIndex === -1)
  alert.props.ref.current = {
    focus() {
      state.focused++
    },
  }
  state.effects.forEach((f) => f())
  assert.equal(state.focused, 1)
  assert.ok(find(tree, (e) => e.props.href === "/signin"))
  assert.ok(!find(tree, (e) => e.props.href === "/2fa-reset"))
  assert.equal(button(tree).props.disabled, true)
  assert.equal(submit(tree), true)
  input(tree).props.onChange()
  assert.ok(find(page(response), (e) => e.props.tabIndex === -1))
})
