import baseMaps from 'speech-rule-engine/lib/mathmaps/base.json'
import englishMaps from 'speech-rule-engine/lib/mathmaps/en.json'

const maps = { base: baseMaps, en: englishMaps }
const loadLocale = (locale) => Promise.resolve(maps[locale] || englishMaps)
let enginePromise
let activeDomain = ''
let operation = Promise.resolve()

async function getEngine() {
  if (!enginePromise) {
    // SRE reads this during module initialisation. Supplying the packaged maps
    // prevents its browser build from fetching rule files from a public CDN.
    globalThis.SREfeature = { custom: loadLocale }
    enginePromise = import('speech-rule-engine/mjs/index.js').then(async (engine) => {
      await engine.engineReady()
      await engine.setupEngine({
        locale: 'en',
        defaultLocale: 'en',
        domain: 'clearspeak',
        style: 'default',
        custom: loadLocale,
      })
      activeDomain = 'clearspeak'
      return engine
    })
  }
  return enginePromise
}

export async function warmSpeechEngine() {
  await getEngine()
}

export function speakMathML(mathml, domain = 'clearspeak') {
  const task = operation.then(async () => {
    const engine = await getEngine()
    const safeDomain = domain === 'mathspeak' ? 'mathspeak' : 'clearspeak'
    if (activeDomain !== safeDomain) {
      await engine.setupEngine({ domain: safeDomain, style: 'default', custom: loadLocale })
      activeDomain = safeDomain
    }
    const speech = engine.toSpeech(mathml).trim()
    if (!speech) throw new Error('The maths speech engine returned no description.')
    return speech
  })
  operation = task.catch(() => {})
  return task
}
