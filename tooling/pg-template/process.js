const stops = new WeakMap()

/** Keep the same nonroot identity and original argv; CI IPC cannot contaminate the runner. */
export function postgresCommand(executable, args, env = process.env) {
  if (typeof executable !== 'string' || !executable.length || executable.includes('\0') || !Array.isArray(args)
    || Array.from(args).some(value => typeof value !== 'string' || value.includes('\0'))) throw new Error('PG_TEST_COMMAND_INVALID')
  const copied = [...args]
  return process.platform === 'linux' && (env.CI === 'true' || env.CI === '1')
    ? { file: 'unshare', args: ['--map-current-user', '--ipc', '--', executable, ...copied] }
    : { file: executable, args: copied }
}

/** Await the owned child's shutdown; a forced kill is a teardown failure, never silent success. */
export function stopPostgres(child) {
  if (!child) return Promise.resolve()
  const existing = stops.get(child)
  if (existing) return existing
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return Promise.resolve()
  const pending = new Promise((resolve, reject) => {
    let timer, forced = false, settled = false
    function cleanup() { clearTimeout(timer); child.removeListener('close', closed); child.removeListener('error', errored) }
    function finish(error) {
      if (settled) return
      settled = true; cleanup()
      if (error) reject(error); else resolve()
    }
    function closed() { finish(forced ? new Error('PG_TEST_FORCED_SHUTDOWN') : undefined) }
    function errored() { finish(new Error('PG_TEST_SHUTDOWN_FAILED')) }
    function signal(name) {
      if (settled || child.exitCode !== null || child.signalCode !== null) return
      try { if (!child.kill(name)) finish(new Error('PG_TEST_SHUTDOWN_FAILED')) }
      catch { finish(new Error('PG_TEST_SHUTDOWN_FAILED')) }
    }
    child.once('close', closed); child.once('error', errored)
    timer = setTimeout(() => {
      signal('SIGQUIT')
      if (settled) return
      timer = setTimeout(() => {
        forced = true; signal('SIGKILL')
        if (!settled) timer = setTimeout(() => finish(new Error('PG_TEST_PROCESS_DID_NOT_EXIT')), 5000)
      }, 5000)
    }, 5000)
    signal('SIGINT')
  })
  stops.set(child, pending)
  return pending
}

const poolClosers = new WeakMap()

/** Observe public pool lifecycle from construction, so end() cannot outrun socket closure. */
export function trackPostgresPool(pool) {
  const previous = pool && poolClosers.get(pool)
  if (previous) return previous
  if (!pool || pool.totalCount !== 0 || typeof pool.on !== 'function' || typeof pool.removeListener !== 'function'
    || typeof pool.end !== 'function') throw new Error('PG_TEST_POOL_TRACKING_REQUIRED_BEFORE_USE')
  const clients = new Set()
  let closed, drained
  const connect = client => clients.add(client)
  const remove = client => { clients.delete(client); if (clients.size === 0) drained?.() }
  pool.on('connect', connect); pool.on('remove', remove)
  const stop = () => {
    if (closed) return closed
    closed = new Promise((resolve, reject) => {
      let settled = false, endResolved = false
      function count(name) {
        try { const value = pool[name]; return Number.isSafeInteger(value) && value >= 0 ? value : null }
        catch { return null }
      }
      const timeout = setTimeout(() => {
        const error = new Error('PG_TEST_POOL_DID_NOT_CLOSE')
        Object.defineProperty(error, 'lifecycle', { enumerable: true, value: Object.freeze({
          trackedConnections: clients.size, poolTotal: count('totalCount'), poolIdle: count('idleCount'),
          poolWaiting: count('waitingCount'), endResolved,
        }) })
        finish(error)
      }, 5000)
      function finish(error) {
        if (settled) return
        settled = true; clearTimeout(timeout)
        pool.removeListener('connect', connect); pool.removeListener('remove', remove)
        drained = undefined
        if (error) reject(error); else resolve()
      }
      Promise.resolve().then(() => pool.end()).then(() => {
        endResolved = true
        if (settled) return
        if (clients.size === 0) finish()
        else drained = () => finish()
      }, () => finish(new Error('PG_TEST_POOL_SHUTDOWN_FAILED')))
    })
    return closed
  }
  poolClosers.set(pool, stop)
  return stop
}
