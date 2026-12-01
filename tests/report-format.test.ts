import {expect,test} from 'vitest'
import {csvCell,toCsv} from '../src/report-format'
test('exports escape formula-like input and quoted notes',()=>{
 expect(csvCell('  =1+1')).toBe('"\'  =1+1"')
 expect(csvCell('said "yes"')).toBe('"said ""yes"""')
 expect(toCsv([{id:'1',kind:'check',created_at:'now',data:{reason:'GPS denied'}}])).toContain('GPS denied')
})