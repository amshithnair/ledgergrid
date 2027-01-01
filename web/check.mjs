import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const key=readFileSync('../.env','utf8').match(/^VIEWER_TOKEN=(.+)$/m)[1].trim()
const server=await createServer({server:{host:'127.0.0.1',port:15173,strictPort:true}})
await server.listen()
let browser
try{
 browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge'})
 const page=await browser.newPage()
 page.setDefaultTimeout(12000)
 await page.goto('http://127.0.0.1:15173/login')
 await page.getByLabel('Local token').fill(key)
 const click=name=>page.getByRole('button',{name,exact:true}).first().click()
 await click('Unlock')
 await page.locator('article').first().waitFor()
 assert.equal(await page.locator('article').count(),9)
 for(const name of ['Events','Loans','Reconciliation','Audit']){
 await click(name)
 await page.locator('tbody tr').first().waitFor()
 console.log(name,await page.locator('tbody tr').count())
 if(name==='Events'){await click('Inspect');await page.locator('dialog pre').getByText(/journal/).first().waitFor();await click('Close')}
 }
 await click('Verify chain')
 await page.locator('dialog pre').getByText(/"valid": true/).waitFor()
 await click('Close')
 await page.setViewportSize({width:390,height:844})
 await click('Theme')
 await click('Overview')
 await page.locator('article').first().waitFor()
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
 console.log('Viewer flows and mobile overview passed')
}finally{await browser?.close();await server.close()}
