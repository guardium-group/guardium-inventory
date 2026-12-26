import {describe,expect,test} from 'vitest'
import {openTarget} from '../src/app/nav'
import type {Staff} from '../src/api'

const staff=(permissions:string[],superadmin=false):Staff=>({id:'s1',superadmin,permissions,sites:[]})
describe('openTarget',()=>{
 const root=staff([],true)
 test('every record kind for a superadmin',()=>{
  expect(openTarget('item','i1',root)).toEqual({section:'catalogue',params:{id:'i1'}})
  expect(openTarget('location','l1',root)).toEqual({section:'scan',params:{code:'l1'}})
  expect(openTarget('asset','a1',root)).toEqual({section:'scan',params:{code:'a1'}})
  expect(openTarget('request','r1',root)).toEqual({section:'requests',params:{id:'r1'}})
  expect(openTarget('order','o1',root)).toEqual({section:'purchasing',params:{}})
  expect(openTarget('employee','e1',root)).toEqual({section:'people',params:{id:'e1'}})
 })
 test('anything else is null',()=>{
  expect(openTarget('site','x',root)).toBeNull()
  expect(openTarget(null,'x',root)).toBeNull()
 })
 test('an asset needs inventory access',()=>{
  expect(openTarget('asset','a1',staff(['inventory']))).not.toBeNull()
  expect(openTarget('asset','a1',staff(['issue']))).toBeNull()
  expect(openTarget('asset','a1',staff(['purchasing']))).toBeNull()
 })
 test('null when the section is not visible',()=>{
  expect(openTarget('request','r1',staff(['admin']))).toBeNull()
  expect(openTarget('location','l1',staff(['admin']))).toBeNull()
  expect(openTarget('location','l1',staff(['inventory']))).not.toBeNull()
 })
})
