/** Deterministic UUID-shaped id for legacy string ids during backup import. */
export function importStableUuid(
  kind: 'task' | 'notification' | 'session',
  legacyId: string,
): string {
  const s = `focusflow-import:${kind}:${legacyId}`
  let h1 = 5381
  let h2 = 52711
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(33, h1) ^ c
    h2 = Math.imul(33, h2) ^ (c << (i & 7))
  }
  const pad8 = (n: number) => (n >>> 0).toString(16).padStart(8, '0')
  const a = pad8(h1)
  const b = pad8(h2)
  const c = pad8(h1 ^ h2)
  const d = pad8((h1 >>> 16) ^ (h2 >>> 16))
  return `${a.slice(0, 8)}-${b.slice(0, 4)}-4${b.slice(5, 8)}-a${c.slice(1, 4)}-${c.slice(4, 8)}${d.slice(0, 8)}`
}
