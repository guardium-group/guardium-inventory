export const movementKinds = ['receive','issue','return','clear','discard','consume','increase','decrease','transfer','lost','damaged'] as const
export type MovementKind = typeof movementKinds[number]
export function stockDelta(kind: MovementKind, quantity: number): [number, number] {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new RangeError('Quantity must be a positive whole number')
  switch (kind) {
    case 'receive': case 'increase': return [quantity, 0]
    case 'issue': case 'consume': case 'decrease': case 'transfer': return [-quantity, 0]
    case 'return': return [0, quantity]
    case 'clear': return [quantity, -quantity]
    case 'discard': return [0, -quantity]
    case 'lost': case 'damaged': return [0, 0]
  }
}
export const requestSignature = 'By typing my name, I confirm that the information I provided is accurate to the best of my knowledge and that I am submitting this uniform request to Guardium Security for review.'
export const draftTerms = 'I acknowledge receiving the uniform and equipment shown in this record for my work with Guardium Security. I will use the items for authorized work, take reasonable care of them, and report loss or damage promptly. Items remain company property unless Guardium Security tells me otherwise. I will return items when requested, replaced, or when my employment ends, except for consumables or items designated as non-returnable. I will raise any difference in quantity or condition with the person recording the issue.'
export const permissionNames = ['inventory','people','approve','issue','sites','check','purchasing','import','export','gps','retention','admin'] as const
