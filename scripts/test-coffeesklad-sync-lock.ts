import test from "node:test"
import assert from "node:assert/strict"
import { acquireCoffeeskladSyncLock } from "../lib/coffeesklad/sync-lock"

function fakeClient(locked: boolean) {
  const queries: string[] = []
  let releases = 0
  return {
    queries,
    releases: () => releases,
    client: {
      query: async (text: string) => {
        queries.push(text)
        return { rows: text.includes("pg_try_advisory_lock") ? [{ locked }] : [] }
      },
      release: () => { releases++ },
    },
  }
}

test("catalog lock unlocks and releases its client exactly once", async () => {
  const fixture = fakeClient(true)
  const lock = await acquireCoffeeskladSyncLock(async () => fixture.client)
  assert.ok(lock)
  await lock.release()
  await lock.release()
  assert.equal(fixture.queries.length, 2)
  assert.match(fixture.queries[0], /pg_try_advisory_lock/)
  assert.match(fixture.queries[1], /pg_advisory_unlock/)
  assert.equal(fixture.releases(), 1)
})

test("catalog lock returns null and releases its client when already busy", async () => {
  const fixture = fakeClient(false)
  const lock = await acquireCoffeeskladSyncLock(async () => fixture.client)
  assert.equal(lock, null)
  assert.equal(fixture.queries.length, 1)
  assert.equal(fixture.releases(), 1)
})

test("catalog lock releases its client when acquisition fails", async () => {
  let releases = 0
  await assert.rejects(acquireCoffeeskladSyncLock(async () => ({
    query: async () => { throw new Error("database unavailable") },
    release: () => { releases++ },
  })), /database unavailable/)
  assert.equal(releases, 1)
})
