import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('runtime lock selects patched Next.js 16.4.5, matching eslint config, Zod 4.6.6, and patched sharp', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))
  assert.equal(pkg.dependencies.next, '16.4.5')
  assert.equal(pkg.dependencies.zod, '4.6.6')
  assert.equal(pkg.devDependencies['eslint-config-next'], '16.4.5')
  assert.equal(pkg.devDependencies.shadcn, '^4.8.0')
  assert.equal(pkg.dependencies.shadcn, undefined)
  assert.equal(lock.packages['node_modules/next'].version, '16.4.5')
  assert.equal(lock.packages['node_modules/zod'].version, '4.6.6')
  for (const [path, value] of Object.entries(lock.packages)) {
    if (path.endsWith('/sharp')) {
      const [major, minor, patch] = value.version.split('.').map(Number)
      assert.ok(major > 0 || minor > 35 || (minor === 35 && patch >= 5), path)
    }
  }
})
