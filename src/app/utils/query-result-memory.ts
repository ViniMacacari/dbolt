const MIN_ROWS_TO_DEDUPLICATE = 1000
const MAX_DEDUPLICATED_STRING_LENGTH = 64
const MIN_COLUMN_SAMPLE_SIZE = 2000
const COLUMN_SAMPLE_RATIO = 0.25
const MIN_COLUMN_REPEAT_RATIO = 0.05

interface ColumnPool {
  values: Map<string, string>
  lookups: number
  hits: number
  enabled: boolean
}

export class RepeatedStringDeduplicator {
  private readonly pools = new Map<string, ColumnPool>()
  private enabled = true
  private sampleSize = MIN_COLUMN_SAMPLE_SIZE

  setExpectedRows(rowCount: number): void {
    this.enabled = rowCount >= MIN_ROWS_TO_DEDUPLICATE
    this.sampleSize = Math.max(MIN_COLUMN_SAMPLE_SIZE, Math.floor(rowCount * COLUMN_SAMPLE_RATIO))
  }

  add<T>(row: T): T {
    if (!this.enabled || !row || typeof row !== 'object') return row

    const record = row as Record<string, unknown>

    for (const key in record) {
      const value = record[key]
      if (typeof value !== 'string' || value.length > MAX_DEDUPLICATED_STRING_LENGTH) continue

      let pool = this.pools.get(key)
      if (!pool) {
        pool = { values: new Map<string, string>(), lookups: 0, hits: 0, enabled: true }
        this.pools.set(key, pool)
      }

      if (!pool.enabled) continue

      pool.lookups++
      const existing = pool.values.get(value)

      if (existing === undefined) {
        pool.values.set(value, value)
      } else {
        pool.hits++
        record[key] = existing
      }

      if (pool.lookups === this.sampleSize && pool.hits / pool.lookups < MIN_COLUMN_REPEAT_RATIO) {
        pool.enabled = false
        pool.values.clear()
      }
    }

    return row
  }
}
