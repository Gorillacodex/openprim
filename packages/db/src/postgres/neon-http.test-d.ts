import { createNeonHttpClient } from './neon-http.js'

const db = createNeonHttpClient({ connectionString: 'postgresql://u:p@h/db' })

// @ts-expect-error neon-http return type omits transaction
db.transaction(async () => {})
