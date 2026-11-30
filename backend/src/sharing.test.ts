import { describe, expect, it } from 'vitest'
import { activeShareWhere } from './sharing.ts'

describe('activeShareWhere', () => {
  it('matches a user in either normalized column, for every id given', () => {
    expect(activeShareWhere([1, 2])).toEqual({
      OR: [{ userLoId: 1 }, { userHiId: 1 }, { userLoId: 2 }, { userHiId: 2 }],
    })
  })

  it('produces an empty OR for no ids', () => {
    expect(activeShareWhere([])).toEqual({ OR: [] })
  })
})
