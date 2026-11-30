import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import test, { beforeEach } from "node:test"
import { ObjectId } from "mongodb"

const state = {}
globalThis.registrationTestDb = {
  collection(name) {
    assert.equal(name, "subscription")
    return {
      find() {
        return {
          limit() {
            return this
          },
          async toArray() {
            if (state.lookupError) throw state.lookupError
            return state.subscription ? [state.subscription] : []
          },
        }
      },
      async updateOne(filter, update, options) {
        state.updates.push({ filter, update, options })
        if (state.updateError) throw state.updateError
        if (state.result) return state.result
        const matched = state.subscription?._id.equals(filter._id) ?? false
        const modified =
          matched && state.subscription.subscribed !== update.$set.subscribed
        if (matched) state.subscription.subscribed = update.$set.subscribed
        return {
          acknowledged: true,
          matchedCount: matched ? 1 : 0,
          modifiedCount: modified ? 1 : 0,
        }
      },
    }
  },
}
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/app/lib/subscription.server.ts")) {
      if (specifier === "./db.server")
        return {
          url: "data:text/javascript,export const db=globalThis.registrationTestDb",
          shortCircuit: true,
        }
      if (specifier === "./permissions")
        return next("./permissions.ts", context)
    }
    return next(specifier, context)
  },
})
const { markSubscriptionRegistered } =
  await import("../app/lib/subscription.server.ts")
hooks.deregister()

beforeEach(() => {
  Object.assign(state, {
    subscription: {
      _id: new ObjectId(),
      email: "operator@example.test",
      role: "service",
      aps: ["avigail"],
      company: "Synthetic",
      subscribed: false,
    },
    updates: [],
    result: undefined,
    lookupError: undefined,
    updateError: undefined,
    logs: [],
  })
})
function capture(t) {
  t.mock.method(console, "error", (...args) => state.logs.push(args))
}

test("registration status update is idempotent and leaves permissions untouched", async () => {
  const original = structuredClone(state.subscription)
  assert.equal(await markSubscriptionRegistered(state.subscription.email), true)
  assert.equal(state.subscription.subscribed, true)
  assert.equal(await markSubscriptionRegistered(state.subscription.email), true)
  assert.equal(state.subscription.role, original.role)
  assert.deepEqual(state.subscription.aps, original.aps)
  assert.equal(state.subscription.company, original.company)
  for (const { filter, update, options } of state.updates) {
    assert.ok(state.subscription._id.equals(filter._id))
    assert.deepEqual(update, { $set: { subscribed: true } })
    assert.equal(
      options,
      undefined,
      "registration must never upsert a subscription"
    )
  }
})

test("unacknowledged and unmatched writes are reported as failures", async (t) => {
  capture(t)
  for (const result of [
    { acknowledged: false, matchedCount: 1 },
    { acknowledged: true, matchedCount: 0 },
  ]) {
    state.result = result
    assert.equal(
      await markSubscriptionRegistered(state.subscription.email),
      false
    )
    assert.equal(state.subscription.subscribed, false)
  }
  assert.equal(state.logs.length, 2)
})

test("a deleted subscription is not recreated", async (t) => {
  capture(t)
  state.subscription = null
  assert.equal(await markSubscriptionRegistered("operator@example.test"), false)
  assert.equal(state.subscription, null)
  assert.equal(state.updates[0].options, undefined)
})

test("storage failures do not invalidate account creation and a later retry repairs the flag", async (t) => {
  capture(t)
  const diagnostic = "Private storage diagnostic"
  state.updateError = new Error(diagnostic)
  assert.equal(
    await markSubscriptionRegistered(state.subscription.email),
    false
  )
  assert.equal(state.subscription.subscribed, false)
  state.updateError = undefined
  assert.equal(await markSubscriptionRegistered(state.subscription.email), true)
  assert.equal(state.subscription.subscribed, true)
  state.lookupError = new Error(diagnostic)
  assert.equal(
    await markSubscriptionRegistered(state.subscription.email),
    false
  )
  assert.equal(state.logs.length, 2)
  assert.ok(!JSON.stringify(state.logs).includes(diagnostic))
  assert.ok(!JSON.stringify(state.logs).includes(state.subscription.email))
})
