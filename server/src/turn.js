// Short-lived TURN credentials for coturn's use-auth-secret mode.
import crypto from 'node:crypto'

export const TURN_TTL_SECONDS = 6 * 3600

export function turnCredentials(secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!secret) throw new Error('TURN secret is not set')
  const username = `${nowSeconds + TURN_TTL_SECONDS}:bombgang`
  const credential = crypto.createHmac('sha1', secret).update(username).digest('base64')
  return { username, credential, ttl: TURN_TTL_SECONDS }
}
