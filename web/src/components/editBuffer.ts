// Compare against the document loaded into this frame, never a highlighted snapshot.
export function createEditBuffer(normalize: (xml: string) => string, save: (xml: string) => boolean) {
  let baseline = ''
  let pending = ''
  let timer: ReturnType<typeof setTimeout> | undefined

  function flush() {
    clearTimeout(timer)
    if (!pending) return true
    if (!save(pending)) return false
    baseline = normalize(pending)
    pending = ''
    return true
  }

  return {
    flush,
    get pending() { return pending },
    load(xml: string) {
      const next = normalize(xml)
      if (pending || next === baseline) return false
      baseline = next
      return true
    },
    change(xml: string) {
      if (!baseline || !xml.trim()) return
      clearTimeout(timer)
      pending = normalize(xml) === baseline ? '' : xml
      if (pending) timer = setTimeout(flush, 1200)
    },
    reset() {
      clearTimeout(timer)
      baseline = pending = ''
    },
  }
}
