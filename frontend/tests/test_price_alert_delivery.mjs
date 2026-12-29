import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import React from 'react'
import { createServer } from 'vite'
import { Window } from 'happy-dom'

const dom=new Window({url:'http://localhost:5173'}), timers=new Map()
let nextTimer=0, now=1794877200000, blocked=true, failSchedule=false, starts=0, api, resumeGate=null
const originalNow=Date.now; Date.now=()=>now
const globals={window:dom,document:dom.document,HTMLElement:dom.HTMLElement,Node:dom.Node,navigator:dom.navigator,IS_REACT_ACT_ENVIRONMENT:true}
const previous=new Map([...Object.keys(globals),'AudioContext'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]))
for(const [key,value] of Object.entries(globals)) Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
dom.setTimeout=(fn,ms)=>{timers.set(++nextTimer,{fn,ms});return nextTimer};dom.clearTimeout=id=>timers.delete(id)
globalThis.AudioContext=class {
  state='suspended';currentTime=0;destination={}
  async resume(){if(blocked)throw Error('Gesture required');if(resumeGate)await resumeGate();this.state='running'}
  async close(){this.state='closed'}
  createGain(){return {gain:{setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){}}}
  createOscillator(){return {frequency:{setValueAtTime(){}},connect(){},disconnect(){},start(){if(failSchedule)throw Error('Device temporarily unavailable');starts++},stop(){}}}
}
const server=await createServer({root:path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),server:{middlewareMode:true,hmr:false},appType:'custom'})
const {createRoot}=await import('react-dom/client'),host=document.createElement('div');document.body.append(host)
const root=createRoot(host)
const command=fn=>React.act(async()=>{await fn()})
async function tick(ms){await command(()=>{for(const [id,timer] of [...timers])if(timer.ms===ms){timers.delete(id);timer.fn()}})}
try{
  const {usePriceAlerts}=await server.ssrLoadModule('./tests/fixtures/use-price-alerts.mjs')
  const {PriceAlertDeliveryNotice}=await server.ssrLoadModule('./src/price-alerts/PriceAlertDeliveryNotice.tsx')
  const {PriceAlertsDock}=await server.ssrLoadModule('./src/price-alerts/PriceAlertsDock.tsx')
  const {priceAlertStorageKey}=await server.ssrLoadModule('./src/price-alerts/price-alert-store.ts')
  let bid = 1.3, gbpBid, live = true, tickAt = now, showDock = false, dockActive = true, broker = 'Broker'
  function Harness() {
    const quotes = [{ symbol: 'EURUSD', bid, precision: 5, tickAt, tickChartTime: tickAt / 1000 }]
    if (gbpBid !== undefined) quotes.push({ ...quotes[0], symbol: 'GBPUSD', bid: gbpBid })
    const controller = usePriceAlerts(broker, quotes, live)
    React.useEffect(() => { api = controller })
    return React.createElement(React.Fragment, null, React.createElement(PriceAlertDeliveryNotice, { controller }), showDock &&
      React.createElement(PriceAlertsDock, { controller, active: dockActive, symbols: quotes, brokerId: broker, selectedSymbol: 'EURUSD',
        timeframe: 'H1', drawingTool: null, drawingEnabled: true, onCreate() {}, onSelectSymbol() {} }))
  }
  const seed=(change={})=>dom.localStorage.setItem(priceAlertStorageKey,JSON.stringify({playSound:true,duration:1,volume:30,soundId:'thin',alerts:[{
    id:'one',brokerId:'Broker',symbol:'EURUSD',price:1.2,precision:5,direction:'above',status:'armed',createdAt:now-1000,triggeredAt:null,triggeredBid:null,...change}]}))
  const mount=()=>command(()=>root.render(React.createElement(Harness)))
  const unmount=()=>command(()=>root.render(null))
  const saved=()=>JSON.parse(dom.localStorage.getItem(priceAlertStorageKey))
  seed();await mount()
  assert.equal(saved().alerts[0].status,'triggered');assert.equal(saved().alerts[0].soundStatus,'pending')
  assert.equal(starts,0);assert.match(host.textContent,/waiting for playback/)
  const triggeredAt=saved().alerts[0].triggeredAt
  await tick(1000);assert.equal(saved().alerts[0].triggeredAt,triggeredAt,'Retries never create another crossing')
  await unmount();assert.equal(timers.size,0)
  await mount();assert.equal(saved().alerts[0].soundStatus,'pending','Blocked sound survives reload')
  blocked=false
  await command(()=>dom.dispatchEvent(new dom.Event('pointerdown')))
  assert.ok(starts>0);assert.equal(saved().alerts[0].soundStatus,'played');assert.equal(saved().alerts[0].triggeredAt,triggeredAt)
  const played=starts;await tick(1000);await command(()=>dom.dispatchEvent(new dom.Event('keydown')))
  assert.equal(starts,played,'Delivered sound is not replayed by gestures or retry ticks')
  await unmount();await mount();assert.equal(starts,played,'Delivered one-shot persists through reload')
  await unmount()
  seed({status:'triggered',triggeredAt:now-300001,triggeredBid:1.3,soundStatus:'pending'});await mount()
  assert.equal(saved().alerts[0].soundStatus,'missed');assert.equal(starts,played)
  assert.match(host.textContent,/could not play/)
  await command(()=>api.dismissSoundWarnings());assert.equal(saved().alerts[0].status,'triggered');assert.equal(saved().alerts[0].soundStatus,'muted')
  await unmount()
  blocked=true;seed();await mount();await command(()=>api.stopSound());blocked=false
  await command(()=>dom.dispatchEvent(new dom.Event('pointerdown')))
  assert.equal(saved().alerts[0].soundStatus,'muted');assert.equal(starts,played,'Explicit silence cancels recovery')
  await unmount()
  failSchedule=true;seed();await mount();assert.equal(saved().alerts[0].soundStatus,'pending')
  failSchedule=false;await tick(1000);assert.equal(saved().alerts[0].soundStatus,'played','Transient audio scheduling failure retries safely')
  await unmount()
  seed();const custom=saved();custom.soundId='custom';dom.localStorage.setItem(priceAlertStorageKey,JSON.stringify(custom))
  const beforeFallback=starts;await mount()
  assert.equal(saved().alerts[0].soundStatus,'played');assert.ok(starts>beforeFallback,'Missing custom file falls back to an audible built-in tone for a real crossing')
  assert.match(api.customSoundError,/using Thin/);assert.equal(saved().soundId,'custom','Fallback does not replace the user selection')
  await unmount()
  seed();let release
  resumeGate=()=>new Promise(resolve=>{release=resolve})
  await mount();assert.equal(saved().alerts[0].soundStatus,'pending')
  const beforeDelete=starts;await command(()=>api.deleteAlert('one'))
  resumeGate=null;await command(()=>release())
  assert.equal(starts,beforeDelete,'Late audio preparation cannot play a deleted alert')
  await unmount()
  seed({status:'triggered',triggeredAt:now-1000,triggeredBid:1.3})
  const beforeLegacy=starts;await mount();assert.equal(starts,beforeLegacy,'Legacy triggered records are not replayed without pending delivery metadata')
  await unmount();assert.equal(timers.size,0)

  const bounds = (low, high) => [{ time: 1794000000, price: low }, { time: 1794003600, price: high }]
  const moveBid = async next => { now += 2500; tickAt = now; bid = next; await mount() }
  const zone = () => saved().alerts[0]
  const beforeZone = starts
  const countPerSound = played
  blocked = true
  const settings = saved()
  dom.localStorage.setItem(priceAlertStorageKey, JSON.stringify({ ...settings, alerts: [] }))
  await moveBid(1)
  let zoneId
  await command(() => { zoneId = api.addZoneAlert('EURUSD', bounds(1.2, 1.4), 'H1') })
  assert.equal(api.zonePositions.get(zoneId), 'Outside')
  assert.equal(zone().triggeredAt, null)
  await moveBid(1.2)
  assert.equal(api.zonePositions.get(zoneId), 'Inside')
  const entry = zone().soundDeliveryId
  await moveBid(1.5)
  assert.equal(api.zonePositions.get(zoneId), 'Outside')
  assert.equal(zone().status, 'armed')
  assert.equal(zone().queuedSounds[0].id, entry, 'The exit does not replace an undelivered entry sound')
  assert.equal(api.pendingSounds, 2, 'Both pending crossings are counted in the delivery notice')
  const exit = zone().soundDeliveryId
  await unmount();await mount()
  assert.equal(zone().soundDeliveryId, exit, 'Reload does not trigger a crossing from a previous baseline')
  assert.equal(zone().queuedSounds[0].id, entry, 'Both crossings survive reload')
  blocked = false
  await command(() => dom.dispatchEvent(new dom.Event('pointerdown')))
  assert.equal(starts - beforeZone, countPerSound, 'The first sound starts on unlock')
  assert.equal(zone().soundStatus, 'pending')
  now += 1000; await tick(1000)
  assert.equal(starts - beforeZone, countPerSound * 2, 'The exit sound is delivered separately')
  assert.equal(zone().soundStatus, 'played')
  assert.equal(zone().queuedSounds, undefined)
  await moveBid(1.3)
  assert.equal(starts - beforeZone, countPerSound * 3, 'The next entry remains audible after recovery')
  const lastCrossing = zone().soundDeliveryId
  await command(() => api.updateAlert(zoneId, 'pause'))
  await moveBid(1.6)
  await command(() => api.updateAlert(zoneId, 'arm'))
  assert.equal(api.zonePositions.get(zoneId), 'Outside')
  assert.equal(zone().soundDeliveryId, lastCrossing, 'Resume baselines the current location silently')
  await command(() => { api.setDraggingAlertId(zoneId); api.moveZoneAlert(zoneId, bounds(1.5, 1.7)); api.setDraggingAlertId(null) })
  assert.equal(api.zonePositions.get(zoneId), 'Inside')
  live = false; await mount()
  assert.equal(api.zonePositions.has(zoneId), false)
  live = true; await moveBid(1.8)
  assert.equal(api.zonePositions.get(zoneId), 'Outside')
  assert.equal(zone().soundDeliveryId, lastCrossing, 'Resize and reconnect establish a new baseline without sound')
  now += 15_001; await tick(15_001)
  assert.equal(api.zonePositions.has(zoneId), false, 'The live position expires when quotes stop')
  await unmount();assert.equal(timers.size,0)

  showDock = true
  now = zone().triggeredAt + 30_000
  await mount(); await tick(0)
  const event = () => host.querySelector('.price-alert-event')
  const age = () => event().querySelector('.price-alert-age').textContent
  const playedLabel = event().querySelector('.price-alert-sound-state.played')
  assert.equal(playedLabel.textContent, 'Sound played')
  assert.equal(event().querySelector('time').dateTime, new Date(zone().triggeredAt).toISOString())
  assert.equal(age(), 'Just now')
  const dockStyle = document.createElement('style')
  dockStyle.textContent = await readFile(new URL('../src/price-alerts/price-alerts.css', import.meta.url), 'utf8')
  document.head.append(dockStyle)
  assert.ok(['#a94d00', 'rgb(169, 77, 0)'].includes(dom.getComputedStyle(playedLabel).color), 'Sound played uses the triggered status color')
  await unmount()
  document.documentElement.dataset.theme = 'dark'
  await mount(); await tick(0)
  assert.ok(['#ffad42', 'rgb(255, 173, 66)'].includes(dom.getComputedStyle(event().querySelector('.played')).color), 'The played label follows the dark theme trigger color')
  now += 30_000; await tick(30_000)
  assert.equal(age(), '1 minute ago', 'The age advances without a new quote')
  now += 60_000; await tick(60_000)
  assert.equal(age(), '2 minutes ago')
  dockActive = false; await mount()
  assert.equal(timers.size, 0, 'The age timer stops when the dock tab is inactive')
  dockActive = true; now += 60_000; await mount(); await tick(0)
  assert.equal(age(), '3 minutes ago', 'An opened dock refreshes the age immediately')

  gbpBid = 1.3
  await moveBid(1.8)
  let gbpZone
  await command(() => { gbpZone = api.addZoneAlert('GBPUSD', bounds(1.4, 1.7), 'H1') })
  const dock = host.querySelector('.price-alerts-dock')
  const firstAlert = () => dock.querySelector('.price-alert-title').textContent
  assert.match(firstAlert(), /^EURUSD Zone/, 'A zone with a crossing stays above zones that have never fired')
  dock.scrollTop = 200
  gbpBid = 1.5
  await moveBid(1.8)
  assert.match(firstAlert(), /^GBPUSD Zone/, 'A fresh crossing moves its zone and symbol group to the top')
  assert.equal(dock.scrollTop, 0, 'A fresh crossing reveals the top of the visible panel')
  assert.equal(api.alerts.find(alert => alert.id === gbpZone).status, 'armed')
  dock.scrollTop = 200
  await command(() => api.renameAlert(gbpZone, 'GBP retest'))
  assert.equal(dock.scrollTop, 200, 'An edit to a triggered zone preserves the scroll position')

  dockActive = false; await mount()
  await moveBid(1.6)
  assert.match(firstAlert(), /^EURUSD Zone/, 'A later crossing promotes the earlier zone again')
  assert.equal(dock.scrollTop, 200, 'A hidden panel waits until it can reveal the crossing')
  dockActive = true; await mount()
  assert.equal(dock.scrollTop, 0)
  gbpBid = 1.8
  await moveBid(1.6)
  assert.equal(firstAlert(), 'GBP retest', 'Leaving a zone promotes it again')
  assert.equal(dock.querySelectorAll('.price-alert-row').length, 2, 'Promoted rows appear once')

  const paused = () => host.querySelector('.price-alert-paused')
  const alertList = () => host.querySelector('.price-alert-list')
  const rowAction = (scope, label) => scope.querySelector(`button[aria-label^="${label}"]`)
  assert.equal(paused(), null, 'The section is absent until a zone is paused')
  await command(() => rowAction(alertList(), 'Pause GBP retest').click())
  assert.equal(alertList().firstElementChild, paused(), 'Paused appears above all other alert rows')
  assert.equal(paused().open, false)
  assert.equal(paused().querySelector('summary > span').textContent, 'Paused')
  assert.equal(paused().querySelector('.price-alert-title').textContent, 'GBP retest')
  assert.equal(alertList().querySelectorAll('.price-alert-row').length, 2, 'Pausing moves the existing row without duplicating it')
  let horizontal
  await command(() => {
    horizontal = api.addAlert('EURUSD', 3, 5)
    api.updateAlert(horizontal, 'pause')
  })
  assert.equal(paused().querySelectorAll('.price-alert-row').length, 1, 'Paused horizontal alerts remain in their usual group')
  await command(() => rowAction(alertList(), 'Pause EURUSD Zone').click())
  assert.equal(paused().querySelector('.price-alert-paused-count').textContent, '2')
  await unmount(); await mount()
  assert.equal(alertList().firstElementChild, paused(), 'Saved manual pauses return to the top section after reload')
  await command(() => paused().querySelector('summary').click())
  assert.equal(paused().open, true)
  await command(() => rowAction(paused(), 'Resume GBP retest').click())
  assert.equal(paused().querySelectorAll('.price-alert-row').length, 1)
  assert.equal(api.alerts.find(alert => alert.id === gbpZone).status, 'armed')
  assert.ok(rowAction(alertList(), 'Pause GBP retest'), 'The resumed zone returns to the main group with its Pause action')
  await command(() => rowAction(paused(), 'Delete EURUSD Zone').click())
  assert.equal(paused(), null, 'Removing the last paused zone hides the section')
  await unmount(); assert.equal(timers.size, 0)

  const preset = saved()
  const zoneTemplate = { ...preset.alerts.find(alert => alert.id === gbpZone), triggeredAt: null, triggeredBid: null,
    soundStatus: undefined, soundDeliveryId: undefined, queuedSounds: undefined }
  const brokerAlerts = [
    { ...zoneTemplate, brokerId: 'Pepperstone-Demo', id: 'pepperstone-zone', name: 'Pepperstone zone' },
    ...Array.from({ length: 100 }, (_, index) => ({ ...zoneTemplate, brokerId: 'EGlobalTrade-Classic', id: `eglobal-${index}`,
      name: `Archived zone ${index}`, status: index === 0 ? 'paused' : 'armed' })),
  ]
  broker = 'Pepperstone-Demo'
  live = false
  const beforeCollapse = JSON.stringify({ ...preset, alerts: brokerAlerts })
  dom.localStorage.setItem(priceAlertStorageKey, beforeCollapse)
  await mount()
  const brokerButton = label => alertList().querySelector(`button[aria-label="${label}"]`)
  const visibleRows = () => alertList().querySelectorAll('.price-alert-row').length
  assert.equal(alertList().firstElementChild.getAttribute('aria-label'), 'Pepperstone-Demo alerts')
  assert.equal(visibleRows(), 1, 'One hundred inactive-broker zones stay out of the connected broker list')
  assert.equal(paused(), null, 'The collapsed broker is also hidden from Paused')
  const archived = brokerButton('Expand EGlobalTrade-Classic alerts')
  assert.equal(archived.querySelector('.price-alert-broker-count').textContent, '100')
  await command(() => archived.click())
  assert.equal(visibleRows(), 101)
  assert.equal(paused().querySelector('.price-alert-title').textContent, 'Archived zone 0')
  await unmount(); await mount()
  assert.equal(visibleRows(), 101, 'Explicitly expanded brokers stay expanded after reload')
  await command(() => brokerButton('Collapse EGlobalTrade-Classic alerts').click())
  assert.equal(visibleRows(), 1)
  await unmount(); await mount()
  assert.equal(visibleRows(), 1, 'Explicitly collapsed brokers stay collapsed after reload')
  assert.equal(paused(), null)
  assert.equal(dom.localStorage.getItem(priceAlertStorageKey), beforeCollapse, 'Broker visibility does not rewrite or pause alerts')
  await unmount(); assert.equal(timers.size, 0)
  console.log('✓ Price delivery: persistent blocked queue, gesture/reload recovery, expiry warning, no duplicate crossing/sound, silence, scheduling retries and custom fallback')
}finally{
  await command(()=>root.unmount());await server.close();Date.now=originalNow
  for(const [key,descriptor]of previous){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key]}
  await dom.happyDOM.abort()
}
