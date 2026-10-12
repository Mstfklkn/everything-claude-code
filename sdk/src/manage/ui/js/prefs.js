'use strict'

// Personal look-and-feel choices of this browser: accent colour, density and text size.
// Stored in one JSON value; every change makes a new object. The theme keeps its own key (panel-theme).
;(() => {
  const P = globalThis.Panel
  const KEY = 'panel-prefs'
  const prefs = (P.prefs = {})

  prefs.OPTIONS = {
    accent: [['blue', 'Mavi'], ['green', 'Yeşil'], ['purple', 'Mor'], ['orange', 'Turuncu']],
    density: [['comfortable', 'Rahat'], ['compact', 'Sıkı']],
    font: [['normal', 'Normal'], ['large', 'Büyük']],
  }
  prefs.DEFAULTS = Object.freeze({ accent: 'blue', density: 'comfortable', font: 'normal' })

  /** Keeps only known values; anything missing, wrong or unknown falls back to the default. */
  prefs.sanitize = (value) => {
    const source = value && typeof value === 'object' ? value : {}
    const pick = (name) => (prefs.OPTIONS[name].some(([id]) => id === source[name]) ? source[name] : prefs.DEFAULTS[name])
    return { accent: pick('accent'), density: pick('density'), font: pick('font') }
  }

  prefs.load = () => {
    try {
      return prefs.sanitize(JSON.parse(P.storage.get(KEY) || '{}'))
    } catch {
      return { ...prefs.DEFAULTS }
    }
  }

  prefs.apply = (value) => {
    const root = document.documentElement
    root.dataset.accent = value.accent
    root.dataset.density = value.density
    root.dataset.font = value.font
  }

  /** Returns the new preferences; the old object is untouched. */
  prefs.update = (current, change) => {
    const next = prefs.sanitize({ ...current, ...change })
    P.storage.set(KEY, JSON.stringify(next))
    prefs.apply(next)
    return next
  }

  prefs.reset = () => prefs.update({}, {})
})()
