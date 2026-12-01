import {
  animate,
  query,
  stagger,
  style,
  transition,
  trigger
} from '@angular/animations'

export const DBOLT_EASE_OUT = 'cubic-bezier(.2, .8, .2, 1)'
export const DBOLT_EASE_IN = 'cubic-bezier(.4, 0, 1, 1)'

const LIST_ANIMATION_LIMIT = 40

export const fadeInOut = trigger('fadeInOut', [
  transition(':enter', [
    style({ opacity: 0 }),
    animate(`160ms ${DBOLT_EASE_OUT}`, style({ opacity: 1 }))
  ]),
  transition(':leave', [
    animate(`120ms ${DBOLT_EASE_IN}`, style({ opacity: 0 }))
  ])
])

export const fadeIn = trigger('fadeIn', [
  transition(':enter', [
    style({ opacity: 0 }),
    animate(`180ms ${DBOLT_EASE_OUT}`, style({ opacity: 1 }))
  ])
])

export const fadeInWhen = trigger('fadeInWhen', [
  transition('void => animate', [
    style({ opacity: 0, transform: 'translateY(4px)' }),
    animate(`180ms ${DBOLT_EASE_OUT}`, style({ opacity: 1, transform: 'none' }))
  ])
])

export const popInOut = trigger('popInOut', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translateY(-4px) scale(.98)' }),
    animate(`160ms ${DBOLT_EASE_OUT}`, style({ opacity: 1, transform: 'none' }))
  ]),
  transition(':leave', [
    animate(`110ms ${DBOLT_EASE_IN}`, style({ opacity: 0, transform: 'translateY(-4px) scale(.98)' }))
  ])
])

export const slideInOut = trigger('slideInOut', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translateY(6px)' }),
    animate(`180ms ${DBOLT_EASE_OUT}`, style({ opacity: 1, transform: 'none' }))
  ]),
  transition(':leave', [
    animate(`120ms ${DBOLT_EASE_IN}`, style({ opacity: 0, transform: 'translateY(6px)' }))
  ])
])

const COLLAPSED_BOX = {
  height: 0,
  opacity: 0,
  paddingTop: 0,
  paddingBottom: 0,
  marginTop: 0,
  marginBottom: 0
}

const EXPANDED_BOX = {
  height: '*',
  opacity: 1,
  paddingTop: '*',
  paddingBottom: '*',
  marginTop: '*',
  marginBottom: '*'
}

export const expandCollapse = trigger('expandCollapse', [
  transition(':enter', [
    style({ ...COLLAPSED_BOX, overflow: 'hidden' }),
    animate(`200ms ${DBOLT_EASE_OUT}`, style(EXPANDED_BOX))
  ]),
  transition(':leave', [
    style({ ...EXPANDED_BOX, overflow: 'hidden' }),
    animate(`160ms ${DBOLT_EASE_IN}`, style(COLLAPSED_BOX))
  ])
])

export const listItemInOut = trigger('listItemInOut', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translateY(4px)' }),
    animate(`160ms ${DBOLT_EASE_OUT}`, style({ opacity: 1, transform: 'none' }))
  ]),
  transition(':leave', [
    style({ height: '*', opacity: 1, overflow: 'hidden' }),
    animate(`140ms ${DBOLT_EASE_IN}`, style({ height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, marginTop: 0, marginBottom: 0 }))
  ])
])

export const listStagger = trigger('listStagger', [
  transition('* => *', [
    query(':enter', [
      style({ opacity: 0, transform: 'translateY(4px)' }),
      stagger(18, [
        animate(`170ms ${DBOLT_EASE_OUT}`, style({ opacity: 1, transform: 'none' }))
      ])
    ], { optional: true, limit: LIST_ANIMATION_LIMIT })
  ])
])

export const DBOLT_ANIMATIONS = [
  fadeInOut,
  fadeIn,
  fadeInWhen,
  popInOut,
  slideInOut,
  expandCollapse,
  listItemInOut,
  listStagger
]
