// Local rehearsal. .env.local always wins over the computer's own
// variables, so a real key in the shell can never reach this copy.
//   node scripts/local/run.mjs seed   loads the sample data
//   node scripts/local/run.mjs secuencias   loads and plays the sequences (CRM running)
//   node scripts/local/run.mjs        starts the CRM on port 3005
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'

const root = fileURLToPath(new URL('../..', import.meta.url))
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) => !/^(NEXT_PUBLIC_|SUPABASE|ELEVENLABS|ANTHROPIC|TWILIO|SPEND_|META_|ENCRYPTION)/.test(k),
  ),
)
Object.assign(env, parseEnv(fs.readFileSync(path.join(root, '.env.local'), 'utf8')))

const run = (...args) => {
  const child = spawn(process.execPath, args, { cwd: root, env, stdio: 'inherit' })
  child.on('exit', (code) => process.exit(code ?? 1))
  return child
}

if (process.argv[2] === 'seed') {
  run('scripts/local/seed.mjs')
} else if (process.argv[2] === 'secuencias') {
  run('scripts/local/sequences.mjs')
} else if (process.argv[2] === 'say') {
  run('scripts/local/say.mjs', ...process.argv.slice(3))
} else {
  const children = [
    run('scripts/local/providers.mjs'),
    run('node_modules/next/dist/bin/next', 'dev', '-p', '3005'),
  ]
  process.on('exit', () => children.forEach((c) => c.kill()))
}
