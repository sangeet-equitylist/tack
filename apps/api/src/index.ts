import { migrate } from './db.ts'
import { startServer } from './server.ts'

await migrate()
const server = await startServer()
console.log(`visual-review on ${server.url}`)
