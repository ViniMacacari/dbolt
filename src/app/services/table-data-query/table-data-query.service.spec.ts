import { TableDataQueryService } from './table-data-query.service'

describe('TableDataQueryService', () => {
  let service: TableDataQueryService

  beforeEach(() => {
    service = new TableDataQueryService()
  })

  it('builds a plain select with quoted identifiers', () => {
    expect(service.buildSelectSql('CUSTOMERS', {}, { sgbd: 'Oracle' })).toBe('select * from "CUSTOMERS"')
  })

  it('uses Oracle text conversion for text filters', () => {
    const sql = service.buildSelectSql('CUSTOMERS', {
      NAME: { filterType: 'text', type: 'contains', filter: 'Ann' }
    }, { sgbd: 'Oracle' })

    expect(sql).toBe(`select * from "CUSTOMERS" where lower(to_char("NAME")) like '%ann%' escape '!'`)
  })

  it('uses Oracle date literals and truncates the column for date filters', () => {
    const sql = service.buildSelectSql('ORDERS', {
      CREATED_AT: { filterType: 'date', type: 'equals', dateFrom: '2024-05-10 00:00:00' }
    }, { sgbd: 'Oracle' })

    expect(sql).toBe(`select * from "ORDERS" where trunc("CREATED_AT") = date '2024-05-10'`)
  })

  it('keeps plain date literals for other databases', () => {
    const sql = service.buildSelectSql('orders', {
      created_at: { filterType: 'date', type: 'equals', dateFrom: '2024-05-10 00:00:00' }
    }, { sgbd: 'MySQL' })

    expect(sql).toBe("select * from `orders` where date(`created_at`) = '2024-05-10'")
  })

  it('uses a bounded varchar cast for Firebird text filters', () => {
    const sql = service.buildSelectSql('CUSTOMERS', {
      NAME: { filterType: 'text', type: 'startsWith', filter: 'Ann' }
    }, { sgbd: 'Firebird' })

    expect(sql).toBe("select * from \"CUSTOMERS\" where lower(cast(\"NAME\" as varchar(8191))) like 'ann%' escape '!'")
  })

  it('uses MySQL quoting and text conversion for MariaDB', () => {
    const sql = service.buildSelectSql('customers', {
      name: { filterType: 'text', type: 'equals', filter: 'Ann' }
    }, { sgbd: 'MariaDB' })

    expect(sql).toBe("select * from `customers` where lower(cast(`name` as char)) = 'ann'")
  })
})
