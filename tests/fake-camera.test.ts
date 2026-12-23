import {describe,expect,it} from 'vitest'
// @ts-expect-error plain .mjs helper shared with the browser journeys
import {y4mBuffer,y4mHeader,frameBytes} from './fake-camera.mjs'
describe('fake camera y4m',()=>{
 it('is a 640x480 I420 stream of 10 whole frames',()=>{
  const b:Buffer=y4mBuffer([{type:'qr',value:'B-02'}])
  expect(y4mHeader).toBe('YUV4MPEG2 W640 H480 F10:1 Ip A1:1\n')
  expect(b.subarray(0,y4mHeader.length).toString()).toBe(y4mHeader)
  expect((b.length-y4mHeader.length)/frameBytes).toBe(10)
  expect(frameBytes).toBe(6+640*480*3/2)
  expect(b.subarray(y4mHeader.length,y4mHeader.length+6).toString()).toBe('FRAME\n')
 })
 it('draws dark modules on a white page, and 128 in the chroma planes',()=>{
  const b:Buffer=y4mBuffer([{type:'bars',value:'SH-B'}]),f=b.subarray(y4mHeader.length+6,y4mHeader.length+frameBytes)
  expect(f[0]).toBe(255);expect(f.subarray(0,640*480).includes(0)).toBe(true)
  expect(new Set(f.subarray(640*480))).toEqual(new Set([128]))
 })
})
