import { describe, expect, it } from 'vitest'
import { boxFrom, fitEdge, sceneTime } from './videoShot'

describe('videoShot', () => {
  it('writes the time of a scene to a tenth of a second', () => {
    expect([0, 12.44, 59.96, 125, 3723.04].map(sceneTime)).toEqual(['0:00.0', '0:12.4', '1:00.0', '2:05.0', '1:02:03.0'])
  })
  it('makes a box from a drag in any direction, clipped to the picture', () => {
    expect(boxFrom({ x: 0.5, y: 0.75 }, { x: 0.25, y: 0.5 })).toEqual({ x: 0.25, y: 0.5, w: 0.25, h: 0.25 })
    expect(boxFrom({ x: 0.5, y: 0.5 }, { x: 3, y: -1 })).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 })
    expect(boxFrom({ x: 0.5, y: 0.5 }, { x: 0.502, y: 0.9 })).toBeNull()
  })
  it('limits the long edge and never enlarges', () => {
    expect(fitEdge(3840, 2160)).toEqual({ w: 1920, h: 1080 })
    expect(fitEdge(1080, 1920)).toEqual({ w: 1080, h: 1920 })
    expect(fitEdge(640, 360)).toEqual({ w: 640, h: 360 })
  })
})
