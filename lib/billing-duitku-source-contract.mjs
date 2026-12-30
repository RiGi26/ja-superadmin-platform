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
  'lib/stock-sync.ts': 'ae2ad384b42bde4580e7e360e4054fb15f5b031974f0f51a53276ace4da5a399',
  'lib/lms-sync.ts': 'b80a9b2a475b11b66bd272a9b379629860bc069363a87fbf1464df7a7788b722',
})
const securityPackagePins = Object.freeze({
  'package.json': '259cd0212cf894c03b241334eb9b7165aae5206c82d9d6f0c99f1fd8554689f5',
  'package-lock.json': '8554663cc65166590b180ef2305ccc36b9b1c81618be5753426d2832704202d6',
  'lib/security-dependency-successor.mjs': '496e904ca7864bc48838570d0dbb9fb163150898125c0cf4401f62900ef97e17',
  'lib/security-runtime-dependencies.test.mjs': 'e84944481b5a7156c5741fb7be13276f4b51aa6a50e728e29dc7129279dcf535',
})
const lf = (text) => text.replaceAll('\r\n', '\n')
export const billingDuitkuSourcePaths = Object.freeze([
  ...Object.keys(pins),
  ...Object.keys(securityPackagePins),
])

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
  if (Object.hasOwn(securityPackagePins, file)) {
    const normalized = lf(source)
    if (createHash('sha256').update(normalized).digest('hex') === securityPackagePins[file]) {
      return lf(execFileSync('git', ['-C', root, 'show', `${baseline}:${file}`], { encoding: 'utf8' }))
    }
    return source
  }
  const change = delta(file)
  return change ? replaceOnce(lf(source), change.after, change.before, file) : source
}
