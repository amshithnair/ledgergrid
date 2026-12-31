import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const spec=JSON.parse(readFileSync(new URL('../api/openapi.yaml',import.meta.url),'utf8'))
assert.equal(spec.openapi,'3.1.0')

function resolve(ref){
 assert(ref.startsWith('#/'),'external OpenAPI references are not allowed')
 return ref.slice(2).split('/').map(x=>x.replaceAll('~1','/').replaceAll('~0','~')).reduce((value,key)=>value?.[key],spec)
}
function visit(value){
 if(!value||typeof value!=='object')return
 if(typeof value.$ref==='string')assert.notEqual(resolve(value.$ref),undefined,`unresolved reference: ${value.$ref}`)
 for(const child of Object.values(value))visit(child)
}
visit(spec)

let count=0
for(const [path,item] of Object.entries(spec.paths)){
 for(const method of ['get','post']){
  const operation=item[method]
  if(!operation)continue
  count++
  const success=operation.responses[method==='get'?'200':'202']
  assert(success,`${method.toUpperCase()} ${path} has no success response`)
  if(path.startsWith('/api/')){
   assert(operation.security?.some(x=>x.token),`${method.toUpperCase()} ${path} is missing bearer auth`)
   assert(operation.responses['401'],`${method.toUpperCase()} ${path} is missing 401`)
   assert(operation.description?.includes('X-Request-ID'),`${method.toUpperCase()} ${path} omits request-ID behavior`)
   assert(resolve(operation.responses['401'].$ref)?.headers?.['X-Request-ID'],`${method.toUpperCase()} ${path} omits request-ID on errors`)
   const successResponse=resolve(success.$ref)
   assert(successResponse?.headers?.['X-Request-ID'],`${method.toUpperCase()} ${path} omits the request-ID response header`)
   assert.equal(successResponse?.content?.['application/json']?.schema!==undefined,true,`${method.toUpperCase()} ${path} has no typed JSON response`)
  }
  if(method==='post')assert(operation.requestBody?.content?.['application/json']?.schema,`${method.toUpperCase()} ${path} has no request schema`)
 }
}
assert(count>=14,`unexpectedly few API operations: ${count}`)
console.log(`OpenAPI checks passed: ${count} operations, local references resolved, bearer auth and typed API responses present`)
