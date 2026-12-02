import { Injectable, NgZone } from '@angular/core'

interface GarbageCollectionOptions {
  type: 'major'
  execution: 'sync'
  flavor: 'last-resort'
}

type GarbageCollectableWindow = Window & { gc?: (options?: GarbageCollectionOptions) => void }

const releaseToSystem: GarbageCollectionOptions = { type: 'major', execution: 'sync', flavor: 'last-resort' }

@Injectable({
  providedIn: 'root'
})
export class MemoryReleaseService {
  private readonly collectDelayMs = 1500
  private collectTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private zone: NgZone) {}

  scheduleCollection(): void {
    const collect = (window as GarbageCollectableWindow).gc
    if (typeof collect !== 'function') return

    if (this.collectTimer !== null) clearTimeout(this.collectTimer)

    this.zone.runOutsideAngular(() => {
      this.collectTimer = setTimeout(() => {
        this.collectTimer = null
        collect(releaseToSystem)
      }, this.collectDelayMs)
    })
  }
}
