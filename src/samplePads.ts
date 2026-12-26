// Made-up pads for seeing the Drafts menu at different sizes. Development only:
// they live in memory and are never mixed with, or saved over, the real ones.

import type { Pad } from './pads'
import { tokenize } from './tokens'

export const SAMPLE_SIZES = { Normal: 0, Some: 12, Lots: 100 }
export type SampleSize = keyof typeof SAMPLE_SIZES

const STARTS = [
  'The lake froze early that year',
  'Nobody told the baker',
  'She kept every ticket stub',
  'Rain',
  'We were halfway across the bridge when the lights along the far shore began to go out',
  'My father measured twice',
  'The last train is never empty',
  'Call me when you land',
  'It was a small town with a large clock',
  'Moths again',
  'He wrote the letter in pencil so that he could change his mind',
]
const ENDS = ['.', ', and no one said why.', '?', ', or so the story goes.', '. Then the phone rang.', ', but only on Sundays.', '']

const HOUR = 3_600_000

export function samplePads(count: number): Pad[] {
  const now = Date.now()
  return Array.from({ length: count }, (_, i) => {
    const created = now - i * i * HOUR
    // Every seventh one was picked up again recently, so the two orders differ.
    const updated = i % 7 === 3 ? now - i * 60_000 : created
    // 11 and 7 share no factor, so the pairs don't repeat until 77.
    return { id: `sample${i}`, toks: tokenize(STARTS[i % 11] + ENDS[i % 7]), created, updated }
  })
}
