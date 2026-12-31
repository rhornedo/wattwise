import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
test('the published results and all 1,710 scenario rows agree with the model', () => {
  execFileSync(process.execPath, [
    fileURLToPath(new URL('../scripts/study.mjs', import.meta.url)),
    '--check',
  ])
})
