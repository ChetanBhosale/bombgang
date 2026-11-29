// One JSON object per line on stdout; journald keeps it, `journalctl -u bombgang-server -o cat | jq` reads it.
export function makeLogger(write = (line) => process.stdout.write(line + '\n'), now = () => new Date()) {
  const emit = (level) => (event, fields = {}) => write(JSON.stringify({ t: now().toISOString(), level, event, ...fields }))
  return { info: emit('info'), warn: emit('warn'), error: emit('error') }
}

export const log = makeLogger()
