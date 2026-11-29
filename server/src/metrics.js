// Counters and gauges served in Prometheus text format at /api/metrics.
export class Metrics {
  constructor() {
    this.counters = new Map()
  }

  inc(name, labels = {}, by = 1) {
    const key = name + labelText(labels)
    this.counters.set(key, (this.counters.get(key) || 0) + by)
  }

  render(gauges = {}) {
    const lines = []
    for (const [key, value] of [...this.counters].sort()) lines.push(`${key} ${value}`)
    for (const [name, value] of Object.entries(gauges)) lines.push(`${name} ${value}`)
    return lines.join('\n') + '\n'
  }
}

function labelText(labels) {
  const parts = Object.entries(labels).map(([k, v]) => `${k}="${String(v).replace(/["\\\n]/g, '_')}"`)
  return parts.length ? `{${parts.join(',')}}` : ''
}
