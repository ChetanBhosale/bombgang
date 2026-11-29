import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { turnCredentials, TURN_TTL_SECONDS } from '../src/turn.js'

test('credential is the HMAC-SHA1 of the expiring username', () => {
  const c = turnCredentials('s3cret', 1000)
  assert.equal(c.username, `${1000 + TURN_TTL_SECONDS}:bombgang`)
  assert.equal(c.credential, crypto.createHmac('sha1', 's3cret').update(c.username).digest('base64'))
})

test('missing secret throws instead of issuing empty credentials', () => {
  assert.throws(() => turnCredentials(''))
  assert.throws(() => turnCredentials(undefined))
})
