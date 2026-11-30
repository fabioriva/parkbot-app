import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { registerHooks } from "node:module"
import test, { beforeEach } from "node:test"
import { Children, cloneElement, isValidElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import { setLocale } from "../src/paraglide/runtime.js"

const root = new URL("../app/", import.meta.url)
const state = {}
globalThis.mapEditTest = state
const mock = (source) => ({
  url: `data:text/javascript,${encodeURIComponent(source)}`,
  shortCircuit: true,
})
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (
      specifier === "react" &&
      context.parentURL?.endsWith("/components/map-edit.tsx")
    )
      return mock(
        "export const createContext=()=>({Provider:'provider'});export const useContext=()=>null;export const useId=()=> 'map-edit';export const useEffect=effect=>globalThis.mapEditTest.effects.push(effect);export const useRef=initial=>{const s=globalThis.mapEditTest.frame;return s.refs[s.refIndex++]??={current:initial}};export const useState=initial=>{const s=globalThis.mapEditTest.frame;const i=s.index++;if(i===s.values.length)s.values.push(typeof initial==='function'?initial():initial);return[s.values[i],value=>{s.values[i]=typeof value==='function'?value(s.values[i]):value}];};export const useMemo=(factory,deps)=>{const s=globalThis.mapEditTest.frame;const i=s.memoIndex++;const old=s.memos[i];if(!old||deps.some((dep,j)=>!Object.is(dep,old.deps[j])))s.memos[i]={deps,value:factory()};return s.memos[i].value};export const useCallback=(callback,deps)=>useMemo(()=>callback,deps);"
      )
    if (specifier === "~/components/ui/dialog")
      return mock(
        "export const Dialog='dialog',DialogClose='close',DialogContent='content',DialogHeader='header',DialogTitle='title',DialogDescription='description',DialogFooter='footer';"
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

const { EditStallDialogProvider } =
  await import("../app/components/map-edit.tsx")
const { isValidCard, checkMapEditResponse, MapEditError } =
  await import("../app/lib/map-edit.ts")
hooks.deregister()
function all(element, predicate) {
  if (!isValidElement(element)) return []
  return [
    ...(predicate(element) ? [element] : []),
    ...Children.toArray(element.props.children).flatMap((child) =>
      all(child, predicate)
    ),
  ]
}
const find = (tree, predicate) => all(tree, predicate)[0]
function frame() {
  return {
    values: [],
    refs: [],
    memos: [],
    index: 0,
    refIndex: 0,
    memoIndex: 0,
  }
}
function activate(frame) {
  frame.index = 0
  frame.refIndex = 0
  frame.memoIndex = 0
  state.frame = frame
}
function page(disabled = false) {
  state.effects = []
  activate(state.providerFrame)
  const tree = EditStallDialogProvider({ children: null, disabled })
  const children = Children.toArray(tree.props.children)
  const child = children.find(
    (element) => element.type.name === "EditStallDialog"
  )
  if (!child) return tree
  if (state.dialogKey !== child.key) {
    state.dialogKey = child.key
    state.dialogFrame = frame()
  }
  activate(state.dialogFrame)
  const rendered = child.type(child.props)
  return cloneElement(
    tree,
    {},
    ...children.map((element) => (element === child ? rendered : element))
  )
}
const dialog = (tree) => find(tree, (e) => e.type === "dialog")
const input = (tree) => find(tree, (e) => e.props.name === "value")
const form = (tree) => find(tree, (e) => e.type === "form")
const button = (tree, text) =>
  find(tree, (e) => Children.toArray(e.props.children).includes(text))
const definitions = {
  cards: 999,
  stallStatus: { FREE: 0, LOCK: 1000, PAPA: 1001, RSVD: 1002 },
}
function open(status = 12, extra = {}) {
  page().props.value.showEditDialog({
    definitions,
    stall: { nr: 1, status },
    onConfirm: (value) => state.calls.push(value),
    ...extra,
  })
  return page()
}
function change(value) {
  input(page()).props.onChange({ target: { value } })
}
function submit(tree = page()) {
  form(tree).props.onSubmit({ preventDefault() {} })
}
const tick = () => new Promise((resolve) => setImmediate(resolve))
beforeEach(() => {
  Object.assign(state, {
    providerFrame: frame(),
    dialogFrame: null,
    dialogKey: null,
    effects: [],
    calls: [],
    focused: 0,
  })
  setLocale("en", { reload: false })
})

test("only integer card IDs in the configured range are accepted", () => {
  for (const v of [
    "",
    " ",
    "1.5",
    "1e2",
    "-1",
    "1000",
    "1001",
    "Infinity",
    "NaN",
    "9007199254740992",
  ])
    assert.equal(isValidCard(v, 1, 999, [0, 1000, 1001, 1002]), false, v)
  for (const v of ["1", "001", "999"])
    assert.equal(isValidCard(v, 1, 999, [0, 1000]), true, v)
  assert.equal(isValidCard("9", 10, 20, []), false)
  assert.equal(isValidCard("10", 10, 20, []), true)
  assert.equal(isValidCard("20", 10, 20, [20]), false)
})
for (const locale of ["it", "en"])
  test(`opening resets validation and keeps special states separate (${locale})`, () => {
    setLocale(locale, { reload: false })
    let tree = open(12)
    assert.equal(input(tree).props.value, "12")
    assert.ok(find(tree, (e) => e.props.htmlFor === input(tree).props.id))
    change("1.5")
    assert.equal(input(page()).props["aria-invalid"], true)
    tree = open(1000)
    assert.equal(input(tree).props.value, "")
    assert.equal(input(tree).props["aria-invalid"], false)
    assert.equal(
      find(tree, (e) => e.props.type === "submit").props.disabled,
      true
    )
    for (const status of [0, 1001, 1002])
      assert.equal(input(open(status)).props.value, "")
    change("")
    tree = page()
    for (const id of input(tree).props["aria-describedby"].split(" "))
      assert.ok(find(tree, (e) => e.props.id === id))
    assert.ok(
      renderToStaticMarkup(find(tree, (e) => e.type === "form")).includes(
        locale === "it" ? "numero intero" : "whole number"
      )
    )
  })
test("submission revalidates without relying on the disabled button", async () => {
  let tree = open(0)
  input(tree).props.ref.current = {
    focus() {
      state.focused++
    },
  }
  submit(tree)
  await tick()
  assert.deepEqual(state.calls, [])
  assert.equal(state.focused, 1)
  change("13")
  submit()
  await tick()
  assert.deepEqual(state.calls, [13])
  assert.equal(dialog(page()).props.open, false)
})
test("free and lock commands remain independent of the card input", async () => {
  open(0)
  button(page(), "Lock").props.onClick()
  await tick()
  assert.deepEqual(state.calls, [1000])
  open(1000)
  button(page(), "Clear").props.onClick()
  await tick()
  assert.deepEqual(state.calls, [1000, 0])
})
test("pending command blocks double submit, close and switching to another stall", async () => {
  let resolve
  const promise = new Promise((r) => (resolve = r))
  open(12, {
    onConfirm: (value) => {
      state.calls.push(value)
      return promise
    },
  })
  const before = page()
  submit(before)
  submit(before)
  assert.deepEqual(state.calls, [12])
  let tree = page()
  assert.equal(dialog(tree).props.open, true)
  assert.equal(input(tree).props.readOnly, true)
  assert.ok(
    all(
      tree,
      (e) => e.props.type === "button" || e.props.type === "submit"
    ).every((e) => e.props.disabled)
  )
  dialog(tree).props.onOpenChange(false)
  page().props.value.showEditDialog({
    definitions,
    stall: { nr: 99, status: 33 },
  })
  assert.equal(input(page()).props.value, "12")
  assert.equal(dialog(page()).props.open, true)
  change("99")
  assert.equal(input(page()).props.value, "12")
  resolve()
  await tick()
  assert.equal(dialog(page()).props.open, false)
})
test("failed request keeps the dialog and draft open, focuses feedback and allows retry", async () => {
  let attempts = 0
  open(12, {
    onConfirm: () => {
      attempts++
      if (attempts === 1) throw new MapEditError("Card already assigned")
    },
  })
  submit()
  await tick()
  let tree = page()
  assert.equal(dialog(tree).props.open, true)
  assert.equal(input(tree).props.value, "12")
  const error = find(tree, (e) => e.props.tabIndex === -1)
  error.props.ref.current = {
    focus() {
      state.focused++
    },
  }
  state.effects.forEach((f) => f())
  assert.equal(state.focused, 1)
  change("13")
  assert.ok(!find(page(), (e) => e.props.tabIndex === -1))
  submit()
  await tick()
  assert.equal(dialog(page()).props.open, false)
  assert.equal(attempts, 2)
})
test("network errors are safe, reopening clears feedback and disconnection blocks even stale handlers", async () => {
  open(12, {
    onConfirm: () => {
      throw new TypeError("private network diagnostic")
    },
  })
  submit()
  await tick()
  assert.ok(
    !renderToStaticMarkup(form(page())).includes("private network diagnostic")
  )
  let tree = open(14)
  assert.ok(!find(tree, (e) => e.props.tabIndex === -1))
  page(true)
  submit(tree)
  await tick()
  assert.deepEqual(state.calls, [])
})
for (const locale of ["it", "en"])
  test(`HTTP and domain failures never count as saved (${locale})`, async () => {
    setLocale(locale, { reload: false })
    for (const response of [
      new Response(null, { status: 403 }),
      new Response(null, { status: 503 }),
      new Response("invalid json"),
      ...["error", "warning", "info"].map((severity) =>
        Response.json({ severity, message: "private diagnostic" })
      ),
      Response.json({}),
      Response.json({ severity: "warning", message: "Card in use" }),
    ]) {
      await assert.rejects(checkMapEditResponse(response), (error) => {
        assert.ok(error instanceof MapEditError)
        assert.ok(!error.message.includes("private diagnostic"))
        return true
      })
    }
    const response = Response.json({
      severity: "success",
      message: "Updated stall 1",
    })
    await checkMapEditResponse(response)
    assert.equal((await response.json()).severity, "success")
  })

for (const locale of ["it", "en"])
  test(`current status stays separate from the draft card and actions have explicit labels (${locale})`, () => {
    setLocale(locale, { reload: false })
    const expected =
      locale === "it"
        ? [
            [0, "Libero"],
            [1000, "Bloccato"],
            [12, "Tessera 12"],
            [1001, "Stato 1001"],
            [1002, "Stato 1002"],
          ]
        : [
            [0, "Vacant"],
            [1000, "Locked"],
            [12, "Card 12"],
            [1001, "Status 1001"],
            [1002, "Status 1002"],
          ]
    for (const [status, label] of expected) {
      let tree = open(status)
      assert.ok(
        find(tree, (e) => e.type.name === "Badge" && e.props.children === label)
      )
      change("42")
      tree = page()
      assert.equal(input(tree).props.value, "42")
      assert.ok(
        find(tree, (e) => e.type.name === "Badge" && e.props.children === label)
      )
      const quick = find(
        tree,
        (e) => e.props.role === "group" && e.props["aria-label"]
      )
      assert.ok(button(quick, locale === "it" ? "Libera" : "Clear"))
      assert.ok(button(quick, locale === "it" ? "Blocca" : "Lock"))
      assert.equal(
        find(tree, (e) => e.props.type === "submit").props.children[1],
        locale === "it" ? "Assegna tessera" : "Assign card"
      )
      assert.equal(
        find(tree, (e) => e.props.htmlFor === input(tree).props.id).props
          .children,
        locale === "it" ? "Numero tessera" : "Card number"
      )
    }
  })

test("draft and feedback changes preserve the map context and provider state", async () => {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  const initial = page().props.value
  open(12, { onConfirm: () => promise })
  const session = state.providerFrame.values[0]
  assert.equal(page().props.value, initial)
  for (const value of ["1", "13", "1.5", "42"]) {
    change(value)
    assert.equal(page().props.value, initial)
    assert.equal(state.providerFrame.values[0], session)
  }
  submit()
  assert.equal(page().props.value, initial)
  assert.equal(state.providerFrame.values[0], session)
  resolve()
  await tick()
  assert.equal(page().props.value, initial)
  assert.equal(dialog(page()).props.open, false)
  open(12, {
    onConfirm: () => {
      throw new MapEditError("Card already assigned")
    },
  })
  const failedSession = state.providerFrame.values[0]
  submit()
  await tick()
  assert.ok(find(page(), (element) => element.props.tabIndex === -1))
  assert.equal(page().props.value, initial)
  assert.equal(state.providerFrame.values[0], failedSession)
})

test("availability changes notify map consumers without replacing the open handler", () => {
  const initial = page().props.value
  const unavailable = page(true).props.value
  assert.notEqual(unavailable, initial)
  assert.equal(unavailable.disabled, true)
  assert.equal(unavailable.showEditDialog, initial.showEditDialog)
  initial.showEditDialog({ definitions, stall: { nr: 99, status: 12 } })
  assert.equal(state.providerFrame.values[0], null)
  const available = page(false).props.value
  assert.equal(available.disabled, false)
  assert.equal(available.showEditDialog, initial.showEditDialog)
  available.showEditDialog({ definitions, stall: { nr: 99, status: 12 } })
  assert.equal(input(page()).props.value, "12")
})
