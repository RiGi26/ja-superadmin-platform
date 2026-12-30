// Exact payment-gateway successor over main 7874513 (clean switch Midtrans -> Duitku POP).
// Original first-purchase and H1 isolation security guards remain intact; adjacent
// mutations are never normalized.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const baseline = '78745132fa7fed4902b33b44d5ddd5ca18777657'
const pins = Object.freeze({
  'lib/billing.ts': '3f1ee2feebdadff2afe237ec0e069930faa4bf612ede3a7c4de674e5bfc8a963',
  'proxy.ts': '280ee1061260addad8329a7af5ebbd9e2df07feac37f7cf32ae37c6c31f1e2db',
})
const lf = (text) => text.replaceAll('\r\n', '\n')
export const billingDuitkuSourcePaths = Object.freeze(Object.keys(pins))

function delta(file) {
  if (!Object.hasOwn(pins, file)) return null
  const before = lf(execFileSync('git', ['-C', root, 'show', `${baseline}:${file}`], { encoding: 'utf8' }))
  const after = lf(readFileSync(join(root, file), 'utf8'))
  assert.equal(
    createHash('sha256').update(after).digest('hex'),
    pins[file],
    'Exact approved Duitku billing source: ' + file,
  )
  return { before, after }
}

function replaceOnce(text, before, after, file) {
  assert.equal(text.split(before).length, 2, 'Exact Duitku billing anchor: ' + file)
  return text.replace(before, after)
}

export function billingDuitkuCandidateSource(file, source) {
  const change = delta(file)
  return change ? replaceOnce(lf(source), change.before, change.after, file) : source
}

export function historicalBillingDuitkuSource(file, source) {
  const change = delta(file)
  return change ? replaceOnce(lf(source), change.after, change.before, file) : source
}
