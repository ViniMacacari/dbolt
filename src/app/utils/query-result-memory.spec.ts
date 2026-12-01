import { RepeatedStringDeduplicator } from './query-result-memory'

describe('RepeatedStringDeduplicator', () => {
  const buildRows = (count: number) => Array.from({ length: count }, (_, index) => ({
    id: index,
    code: `CODE-${index % 10}`,
    unique: `unique-value-${index}`,
    longText: 'x'.repeat(80) + (index % 2)
  }))

  it('keeps row values equal while sharing repeated strings', () => {
    const rows = buildRows(1500)
    const original = JSON.parse(JSON.stringify(rows))
    const deduplicator = new RepeatedStringDeduplicator()
    deduplicator.setExpectedRows(rows.length)

    rows.forEach((row) => deduplicator.add(row))

    expect(rows).toEqual(original)
  })

  it('leaves small results untouched', () => {
    const deduplicator = new RepeatedStringDeduplicator()
    deduplicator.setExpectedRows(10)
    const row = { code: 'A' }

    expect(deduplicator.add(row)).toBe(row)
    expect(row).toEqual({ code: 'A' })
  })

  it('ignores non object rows and non string values', () => {
    const deduplicator = new RepeatedStringDeduplicator()
    deduplicator.setExpectedRows(5000)

    expect(deduplicator.add(null)).toBeNull()
    expect(deduplicator.add(42 as unknown)).toBe(42)
    expect(deduplicator.add({ amount: 10, flag: true, empty: null })).toEqual({ amount: 10, flag: true, empty: null })
  })
})
