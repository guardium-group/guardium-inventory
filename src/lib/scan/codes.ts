// Cleaning for every scanned, typed and stored code (spec §4.1). No DOM or package imports: src/worker.ts uses this file.
export const RETAIL_FORMATS=['ean_13','ean_8','upc_a','upc_e'] as const
const lengths:Record<string,number>={ean_13:13,ean_8:8,upc_a:12,upc_e:8}
const digits=/^\d+$/
/** GS1 check digit for the digits before it (weights 3,1 from the right). */
function check(body:string){let s=0;for(let i=0;i<body.length;i++){const n=body.charCodeAt(body.length-1-i)-48;s+=i%2===0?n*3:n}return (10-s%10)%10}
const valid=(code:string)=>check(code.slice(0,-1))===Number(code.at(-1))
/** UPC-E (number system, six digits, check digit) to UPC-A. */
function expandUpcE(e:string){
 const [d1,d2,d3,d4,d5,d6]=e.slice(1,7)
 const body=d6<='2'?d1+d2+d6+'0000'+d3+d4+d5:d6==='3'?d1+d2+d3+'00000'+d4+d5:d6==='4'?d1+d2+d3+d4+'00000'+d5:d1+d2+d3+d4+d5+'0000'+d6
 return e[0]+body+e[7]
}
/**
 * Trims and drops control characters. Retail reads (ean_13, ean_8, upc_a, upc_e) must pass their check digit or are refused (null);
 * UPC-E expands to UPC-A, UPC-A becomes GTIN-13, EAN-8 stays 8 digits. Anything else (code_128, code_39, qr_code, typed, stored):
 * 12 or 13 digits with a valid check digit become GTIN-13; otherwise the value is uppercased and kept.
 */
export function normaliseCode(raw:string,format?:string):string|null{
 const v=raw.replace(/[\u0000-\u001f\u007f]/g,'').trim()
 if(!v)return null
 if(format&&format in lengths){
  if(!digits.test(v)||v.length!==lengths[format])return null
  if(format==='upc_e'){if(v[0]!=='0'&&v[0]!=='1')return null;const a=expandUpcE(v);return valid(a)?'0'+a:null}
  if(!valid(v))return null
  return format==='upc_a'?'0'+v:v
 }
 if(digits.test(v)&&(v.length===12||v.length===13)&&valid(v))return v.length===12?'0'+v:v
 return v.toUpperCase()
}
/** Location codes: 1–20 of A–Z, 0–9 and "-", after normaliseCode. */
export const isLocationCode=(v:string)=>/^[A-Z0-9-]{1,20}$/.test(v)
