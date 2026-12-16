import { getPool } from "@/lib/db"

export interface CoffeeskladSyncLock {
  release: () => Promise<void>
}

interface LockClient {
  query: (text: string, values?: unknown[]) => Promise<{ rows: { locked?: boolean }[] }>
  release: () => void
}

type Connect = () => Promise<LockClient>

const lockKey = "coffeesklad-catalog-status-sync"

export async function acquireCoffeeskladSyncLock(
  connect: Connect = () => getPool().connect(),
): Promise<CoffeeskladSyncLock | null> {
  const client = await connect()
  let locked = false
  try {
    const result = await client.query(
      "select pg_try_advisory_lock(hashtext($1)) as locked",
      [lockKey],
    )
    locked = result.rows[0]?.locked === true
    if (!locked) return null

    let released = false
    return {
      release: async () => {
        if (released) return
        released = true
        try {
          await client.query(
            "select pg_advisory_unlock(hashtext($1))",
            [lockKey],
          ).catch(() => undefined)
        } finally {
          client.release()
        }
      },
    }
  } finally {
    if (!locked) client.release()
  }
}
