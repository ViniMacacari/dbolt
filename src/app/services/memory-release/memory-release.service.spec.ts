import { TestBed, fakeAsync, tick } from '@angular/core/testing'

import { MemoryReleaseService } from './memory-release.service'

describe('MemoryReleaseService', () => {
  let service: MemoryReleaseService
  let originalGc: unknown

  beforeEach(() => {
    originalGc = (window as any).gc
    TestBed.configureTestingModule({})
    service = TestBed.inject(MemoryReleaseService)
  })

  afterEach(() => {
    if (originalGc === undefined) delete (window as any).gc
    else (window as any).gc = originalGc
  })

  it('collects once after a burst of releases', fakeAsync(() => {
    const gc = jasmine.createSpy('gc')
    ;(window as any).gc = gc

    service.scheduleCollection()
    tick(1000)
    service.scheduleCollection()
    tick(1000)

    expect(gc).not.toHaveBeenCalled()

    tick(500)

    expect(gc).toHaveBeenCalledTimes(1)
    expect(gc).toHaveBeenCalledWith({ type: 'major', execution: 'sync', flavor: 'last-resort' })
  }))

  it('does nothing when the renderer does not expose gc', fakeAsync(() => {
    delete (window as any).gc

    expect(() => {
      service.scheduleCollection()
      tick(2000)
    }).not.toThrow()
  }))
})
