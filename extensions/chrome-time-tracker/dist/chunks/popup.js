import{S as e,_ as t,b as n,d as r,f as i,g as a,h as o,i as s,l as c,m as l,p as u,r as d,s as f,u as p,v as m,x as h}from"./presence.js";var g=e=>e.replace(/[&<>"']/g,e=>({"&":`&amp;`,"<":`&lt;`,">":`&gt;`,'"':`&quot;`,"'":`&#39;`})[e]||e),_=e=>{let t=[],n=g(e).replace(/`([^`\n]+)`/g,(e,n)=>`\u0000CODE${t.push(`<code>${n}</code>`)-1}\u0000`);return n=n.replace(/\*\*([^*\n]+)\*\*/g,`<strong>$1</strong>`),n=n.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,`$1<em>$2</em>`),n.replace(/\u0000CODE(\d+)\u0000/g,(e,n)=>t[Number(n)]||``)};function ee(e){let t=String(e??``).replace(/\r\n?/g,`
`).trim();if(!t)return``;let n=t.split(`
`),r=[],i=null,a=[],o=()=>{a.length&&(r.push(`<p>${a.map(_).join(`<br />`)}</p>`),a=[])},s=()=>{i&&=(r.push(`</${i}>`),null)};for(let e of n){let t=e.trim();if(!t){o(),s();continue}let n=t.match(/^(#{1,3})\s+(.+)$/);if(n){o(),s();let e=n[1].length+2;r.push(`<h${e}>${_(n[2])}</h${e}>`);continue}let c=t.match(/^[-*]\s+(.+)$/);if(c){o(),i!==`ul`&&(s(),r.push(`<ul>`),i=`ul`),r.push(`<li>${_(c[1])}</li>`);continue}let l=t.match(/^\d+\.\s+(.+)$/);l?(o(),i!==`ol`&&(s(),r.push(`<ol>`),i=`ol`),r.push(`<li>${_(l[1])}</li>`)):(s(),a.push(t))}return o(),s(),r.join(``)}function te(e,t,n,r){let i=e.slice(0,t),a=e.slice(t,n),o=e.slice(n);if(r===`bullet`){let e=i.length>0&&!i.endsWith(`
`)?`
- `:`- `,t=a?a.split(`
`).join(`
- `):``,n=`${i}${e}${t}${o}`,r=i.length+e.length+t.length;return{value:n,selectionStart:r,selectionEnd:r}}let s=r===`bold`?`**`:r===`italic`?`*`:"`",c=a||(r===`bold`||r===`italic`?`text`:`code`),l=`${i}${s}${c}${s}${o}`,u=i.length+s.length;return{value:l,selectionStart:u,selectionEnd:u+c.length}}var ne=1e4;function v(e){let t=Array.isArray(e?.running)?e.running:e?.entry?.running?[e.entry]:[],n=Array.isArray(e?.paused)?e.paused:[];return JSON.stringify([t.map(e=>[e?.id??``,e?.startAt??``,e?.title??``,e?.projectName??``,e?.taskId??``]),n.map(e=>e?.id??``),e?.presence?.phase??null,e?.presence?.deadlineAt??null])}var y=document.querySelector(`#app`),b=y?.dataset?.mode===`alert`,x=e=>String(e??``).replace(/[&<>"']/g,e=>({"&":`&amp;`,"<":`&lt;`,">":`&gt;`,'"':`&quot;`,"'":`&#39;`})[e]||e),S,C,w=``,T=!1,E=!1,D=null,O=`switch`,k=`time`,A=null,re=!1,j=`mine`,M=``,N=[],P=new Set([`tomorrow`,`upcoming`]),ie=!1,ae=``,F=!1,I=!1,L=null,R=``,z=!1,oe=e=>e.split(/\s+/).filter(Boolean).slice(0,2).map(e=>e[0].toUpperCase()).join(``),B=`<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 1.5v9l7.5-4.5z" fill="currentColor"/></svg>`,se=`<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect x="2.2" y="2" width="2.6" height="8" rx="0.8" fill="currentColor"/><rect x="7.2" y="2" width="2.6" height="8" rx="0.8" fill="currentColor"/></svg>`,V=`<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="1.5" fill="currentColor"/></svg>`,ce=`<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M9.4 1.6a1.4 1.4 0 0 0-2.8 0l-.2.9a5.2 5.2 0 0 0-1.2.7l-.9-.3a1.4 1.4 0 0 0-1.4 2.4l.7.6a5.4 5.4 0 0 0 0 1.4l-.7.6a1.4 1.4 0 0 0 1.4 2.4l.9-.3c.4.3.8.5 1.2.7l.2.9a1.4 1.4 0 0 0 2.8 0l.2-.9c.4-.2.8-.4 1.2-.7l.9.3a1.4 1.4 0 0 0 1.4-2.4l-.7-.6a5.4 5.4 0 0 0 0-1.4l.7-.6a1.4 1.4 0 0 0-1.4-2.4l-.9.3a5.2 5.2 0 0 0-1.2-.7l-.2-.9zM8 10a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"/></svg>`,le=`<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M11.8 2.2a1.4 1.4 0 0 1 2 2L5.7 12.3 2.5 13l.7-3.2 8.6-7.6z"/></svg>`,H=`<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M9.8 1.8a.8.8 0 0 0-1.1 0L6.6 3.9l-2.3.7a.8.8 0 0 0-.3 1.3l2.1 2.1-3.3 4.2a.6.6 0 0 0 .8.8l4.2-3.3 2.1 2.1a.8.8 0 0 0 1.3-.3l.7-2.3 2.1-2.1a.8.8 0 0 0 0-1.1L9.8 1.8z"/></svg>`,ue=()=>({parallelAllowed:!1,maxParallel:4,sameProject:`differentTasks`,presenceMinutes:50}),de=e=>({presence:null,paused:[],offsetMs:0,ccrmUrl:e,capabilities:ue(),testAlertUntil:null});function U(e,t=!0){let n=e===null?``:`<span class="muted">${x(r(`Today`,`Dnes`,`Ma`))} ${x(h(e))}</span>`,a=oe(w)?`<span class="avatar" title="${x(w)}">${x(oe(w))}</span>`:``,o=t?`<button id="toggle-settings" class="icon-btn ${T?`active`:``}" type="button" title="${x(r(`Extension settings`,`Nastavenia rozšírenia`,`Bővítmény beállítások`))}" aria-label="${x(r(`Settings`,`Nastavenia`,`Beállítások`))}">${ce}</button>`:``;return`<div class="head"><strong class="brand">${x(i)}</strong><span class="head-end">${n}${a}${o}</span></div>`}function fe(e){try{let t=new URL(e.includes(`://`)?e:`https://${e}`);return t.protocol===`https:`||t.protocol===`http:`&&(t.hostname===`localhost`||t.hostname===`127.0.0.1`)?t.origin:null}catch{return null}}function pe(){let e=navigator.userAgent;return/Windows/.test(e)?`Windows`:/Mac/.test(e)?`macOS`:/Linux/.test(e)?`Linux`:`Unknown`}async function W(){try{await chrome.runtime.sendMessage({type:`refresh`})}catch{}}async function G(e,t){let n=await u();await l({queue:[...n.queue,{...e,id:crypto.randomUUID()}].slice(-50),optimistic:t}),await W()}function me(e,t){return`<div class="footer">${`<a href="${x(t)}/#time-tracking" target="_blank" rel="noreferrer">${x(r(`Open ${i}`,`Otvoriť ${i}`,`${i} megnyitása`))}</a>`}${e>0?`<span class="unsorted">${x(e)} ${x(r(`unsorted`,`nezaradené`,`rendezetlen`))}</span>`:`<span></span>`}</div>`}function K(e=``){window.clearInterval(S),window.clearInterval(C),y.innerHTML=`
    ${U(null,!1)}
    <div class="body stack">
      <h1>${x(r(`Connect to ${i}`,`Pripojiť k ${i}`,`Csatlakozás: ${i}`))}</h1>
      <label>${x(r(`${i} address`,`Adresa ${i}`,`${i} címe`))}
        <div class="row">
          <input id="url" placeholder="https://crm.example.com" autocomplete="url" />
          <button id="use-tab" class="tiny" type="button" title="${x(r(`Use open tab URL`,`Použiť URL otvorenej karty`,`Aktuális fül címe`))}">${x(r(`Tab`,`Karta`,`Fül`))}</button>
        </div>
      </label>
      <label>${x(r(`Pairing code`,`Párovací kód`,`Párosítási kód`))}<input id="code" class="mono" placeholder="K7Q4-9MZT" autocapitalize="characters" /></label>
      ${e?`<p class="error">${x(e)}</p>`:``}
      <button id="connect" class="primary wide" type="button">${x(r(`Connect`,`Pripojiť`,`Csatlakozás`))}</button>
      <p class="muted">${x(r(`Get a one-time pairing code in ${i} under Time tracking → Chrome extension (or Settings → Time tracking).`,`Jednorazový párovací kód získate v ${i} v Evidencia času → Rozšírenie Chrome (alebo Nastavenia → Evidencia času).`,`Az egyszer használatos kódot a ${i} Időkövetés → Chrome-bővítmény alatt (vagy a Beállításokban) találja.`))}</p>
    </div>`,u().then(e=>{let t=y.querySelector(`#url`);e.ccrmUrl&&(t.value=e.ccrmUrl)}),y.querySelector(`#use-tab`)?.addEventListener(`click`,async()=>{try{if(!await chrome.permissions.request({permissions:[`tabs`]}))return;let e=fe((await chrome.tabs.query({active:!0,currentWindow:!0}))?.[0]?.url||``);e&&(y.querySelector(`#url`).value=e)}catch{}}),y.querySelector(`#connect`)?.addEventListener(`click`,()=>void he())}async function he(){let e=fe(y.querySelector(`#url`).value.trim()),a=y.querySelector(`#code`).value.trim();if(!e){K(r(`Enter a full ${i} address.`,`Zadajte celú adresu ${i}.`,`Adja meg a ${i} teljes címét.`));return}let o=y.querySelector(`#connect`);o.disabled=!0;try{if(!await chrome.permissions.request({origins:[`${e}/*`]})){K(r(`Chrome needs permission to reach that address.`,`Chrome potrebuje povolenie na prístup k tejto adrese.`,`A Chrome-nak engedély kell a cím eléréséhez.`));return}let t=await m(e,``,`POST`,`pair`,{code:a,deviceName:`Chrome on ${pe()}`,browser:`Chrome`,os:pe(),version:n});await l({ccrmUrl:e,deviceKey:t.deviceKey,userName:t.user?.name||``,queue:[],optimistic:null}),await W(),await q()}catch(e){let n=e instanceof t?e.code:`offline`;K(p(n===`not_paired`?`code_invalid`:n))}}async function q(){let e=await u();if(w=e.userName||``,A=e.prefs.pinnedTab??null,re||=(k=A??(e.prefs.lastTab===`tasks`?`tasks`:`time`),!0),e.prefs.defaultStartMode===`parallel`&&(O=`parallel`),!e.deviceKey||!e.ccrmUrl)T=!1,K(e.lost.length?r(`This browser is not paired. The actions below were not saved.`,`Tento prehliadač nie je spárovaný. Akcie nižšie neboli uložené.`,`Ez a böngésző nincs párosítva. Az alábbi műveletek nem lettek mentve.`):``),e.lost.length&&_e(e.lost);else if(T){let t={enabled:!1};try{t=await m(e.ccrmUrl,e.deviceKey,`GET`,`rules`)}catch{}ge(e,!!t.enabled)}else try{let[t,n,r,i,a]=await Promise.all([m(e.ccrmUrl,e.deviceKey,`GET`,`running`),m(e.ccrmUrl,e.deviceKey,`GET`,`recent`),m(e.ccrmUrl,e.deviceKey,`GET`,`unsortedCount`),m(e.ccrmUrl,e.deviceKey,`GET`,`rules`),m(e.ccrmUrl,e.deviceKey,`GET`,`myTasks`,{},{}).catch(()=>({tasks:[]}))]);N=Array.isArray(a?.tasks)?a.tasks:[],ae=v(t);let o=e.optimistic?[{id:``,running:!0,title:e.optimistic.title,projectName:e.optimistic.projectName,startAt:e.optimistic.startedAt,taskId:e.optimistic.taskTitle?`local`:null,titleSource:`entry`,billable:!0}]:Array.isArray(t.running)&&t.running.length>0?t.running:t.entry?.running?[t.entry]:[],s=t.capabilities&&typeof t.capabilities==`object`?{parallelAllowed:!!t.capabilities.parallelAllowed,maxParallel:Number(t.capabilities.maxParallel)||4,sameProject:String(t.capabilities.sameProject||`differentTasks`),presenceMinutes:Number(t.capabilities.presenceMinutes)||50}:ue();s.parallelAllowed||(O=`switch`);let c={presence:t.presence&&typeof t.presence.phase==`string`?t.presence:null,paused:Array.isArray(t.paused)?t.paused:[],offsetMs:f(t.serverNow),ccrmUrl:e.ccrmUrl,capabilities:s,testAlertUntil:e.testAlertUntil};J({items:o,workedTodaySeconds:Number(t.workedTodaySeconds??n.todaySeconds??0),recent:n.entries||[],unsorted:r.count||0,rulesEnabled:!!i.enabled,ccrmUrl:e.ccrmUrl,offline:!1,extras:c})}catch(n){if(n instanceof t&&n.code===`not_paired`){let e=(await u()).lost;w=``,await l({deviceKey:``,userName:``,optimistic:null,snapshot:null}),K(r(`This browser was revoked. Pair it again.`,`Tomuto prehliadaču bol prístup odobratý. Spárujte ho znova.`,`Ennek a böngészőnek a hozzáférését visszavonták. Párosítsa újra.`)),e.length&&_e(e);return}if(n instanceof t&&n.code===`offline`){J({items:e.optimistic?[{id:``,running:!0,title:e.optimistic.title,projectName:e.optimistic.projectName,startAt:e.optimistic.startedAt,titleSource:`entry`,billable:!0}]:[],workedTodaySeconds:0,recent:[],unsorted:0,rulesEnabled:!1,ccrmUrl:e.ccrmUrl,offline:!0,extras:de(e.ccrmUrl)});return}K(n instanceof t?p(n.code):r(`Could not reach ${i}.`,`${i} nie je dostupný.`,`A ${i} nem érhető el.`))}}function ge(e,t){window.clearInterval(S),window.clearInterval(C);let{prefs:i,testAlertUntil:a,ccrmUrl:o}=e,s=!!(a&&a>Date.now());y.innerHTML=`
    ${U(null)}
    <div class="body stack">
      <div class="spread">
        <h1>${x(r(`Extension settings`,`Nastavenia rozšírenia`,`Bővítmény beállítások`))}</h1>
        <button id="back-tracker" class="tiny" type="button">${x(r(`Back`,`Späť`,`Vissza`))}</button>
      </div>
      <div class="card stack">
        <span class="section-label">${x(r(`50-minute check-in alert`,`50-minútové upozornenie`,`50 perces ellenőrzés`))}</span>
        <label class="check"><input id="pref-flash" type="checkbox" ${i.flashWindow?`checked`:``} /> ${x(r(`Pulse icon & flash Chrome taskbar/dock`,`Pulzovať ikonu a blikať okno Chrome`,`Ikon és Chrome tálca/dock villogtatása`))}</label>
        <label class="check"><input id="pref-sound" type="checkbox" ${i.soundEnabled?`checked`:``} /> ${x(r(`Play two-tone chime`,`Prehrať zvukový signál`,`Hangjelzés lejátszása`))}</label>
        <label>${x(r(`Chime volume`,`Hlasitosť signálu`,`Hangerő`))}
          <input id="pref-vol" type="range" min="10" max="100" value="${Math.round((i.soundVolume??.7)*100)}" />
        </label>
        <label class="check"><input id="pref-popout" type="checkbox" ${i.autoPopoutAlert?`checked`:``} /> ${x(r(`Auto-open mini confirmation window at 50 min`,`Automaticky otvoriť mini okno po 50 min`,`Mini megerősítő ablak automatikus megnyitása 50 perc után`))}</label>
        <div class="row">
          <button id="test-alert" class="${s?`tiny danger wide`:`tiny wide`}" type="button">
            ${x(s?r(`Stop pulse test`,`Zastaviť test pulzu`,`Teszt leállítása`):r(`Test 50-min pulse alert (10s)`,`Otestovať 50-min pulz (10s)`,`50 perces pulzus teszt (10 mp)`))}
          </button>
        </div>
      </div>

      <div class="card stack">
        <span class="section-label">${x(r(`Timers & Shortcuts`,`Časovače a skratky`,`Időzítők és billentyűparancsok`))}</span>
        <label>${x(r(`Default when another timer runs`,`Predvolené pri bežiacom časovači`,`Alapértelmezett mód futó időzítő esetén`))}
          <select id="pref-mode">
            <option value="switch" ${i.defaultStartMode===`switch`?`selected`:``}>${x(r(`Switch (stop previous)`,`Prepnúť (zastaviť predchádzajúci)`,`Váltás (előző leállítása)`))}</option>
            <option value="parallel" ${i.defaultStartMode===`parallel`?`selected`:``}>${x(r(`Run in parallel (if allowed)`,`Spustiť paralelne (ak je povolené)`,`Párhuzamos indítás (ha engedélyezett)`))}</option>
          </select>
        </label>
        <label class="check"><input id="pref-capture" type="checkbox" ${t?`checked`:``} /> ${x(r(`Remember watched sites when idle`,`Sledovať vybrané stránky bez časovača`,`Figyelt oldalak rögzítése üresjáratban`))}</label>
        <p class="muted">${x(r(`Shortcuts: Alt+Shift+T (open), Alt+Shift+S (confirm / pause). Right-click any page to start tracking it.`,`Skratky: Alt+Shift+T (otvoriť), Alt+Shift+S (potvrdiť / pozastaviť). Pravým klikom na stránke spustíte meranie.`,`Parancsok: Alt+Shift+T (megnyitás), Alt+Shift+S (megerősítés / szünet). Jobb kattintással bármely oldal mérhető.`))}</p>
      </div>

      <div class="card stack">
        <span class="section-label">${x(r(`Connection`,`Pripojenie`,`Kapcsolat`))}</span>
        <div class="muted">${x(o)} · v${x(n)}</div>
        <button id="unpair" class="tiny danger wide" type="button">${x(r(`Disconnect browser`,`Odpojiť prehliadač`,`Böngésző leválasztása`))}</button>
      </div>
    </div>`,y.querySelector(`#toggle-settings`)?.addEventListener(`click`,()=>{T=!1,q()}),y.querySelector(`#back-tracker`)?.addEventListener(`click`,()=>{T=!1,q()});let c=async t=>{await l({prefs:{...e.prefs,...t}}),await chrome.runtime.sendMessage({type:`prefs-updated`}).catch(()=>{})};y.querySelector(`#pref-flash`)?.addEventListener(`change`,e=>void c({flashWindow:e.target.checked})),y.querySelector(`#pref-sound`)?.addEventListener(`change`,e=>void c({soundEnabled:e.target.checked})),y.querySelector(`#pref-vol`)?.addEventListener(`change`,e=>void c({soundVolume:Number(e.target.value)/100})),y.querySelector(`#pref-popout`)?.addEventListener(`change`,e=>void c({autoPopoutAlert:e.target.checked})),y.querySelector(`#pref-mode`)?.addEventListener(`change`,e=>{let t=e.target.value===`parallel`?`parallel`:`switch`;O=t,c({defaultStartMode:t})}),y.querySelector(`#pref-capture`)?.addEventListener(`change`,async t=>{let n=t.target,r=n.checked;if(r&&!await chrome.permissions.request({permissions:[`tabs`]}))n.checked=!1;else try{await m(e.ccrmUrl,e.deviceKey,`POST`,`capture`,{enabled:r})}catch{n.checked=!r}}),y.querySelector(`#test-alert`)?.addEventListener(`click`,async()=>{await chrome.runtime.sendMessage({type:s?`stop-test-alert`:`test-alert`}),await q()}),y.querySelector(`#unpair`)?.addEventListener(`click`,async()=>{await l({deviceKey:``,userName:``,queue:[],optimistic:null,snapshot:null,testAlertUntil:null}),w=``,T=!1,await W(),K()})}function _e(e){let t=e.map(e=>`<li>${x(e.kind)} · ${x(new Date(e.at).toLocaleString())}</li>`).join(``);y.insertAdjacentHTML(`beforeend`,`<div class="amber" style="margin-top:8px"><strong>${x(r(`Not sent`,`Neodoslané`,`Nem elküldve`))}</strong><ul>${t}</ul><button id="clear-lost" class="tiny" type="button">${x(r(`Dismiss`,`Zavrieť`,`Elvetés`))}</button></div>`),y.querySelector(`#clear-lost`)?.addEventListener(`click`,()=>{l({lost:[]}).then(()=>q())})}function J(e){let{items:t,workedTodaySeconds:n,recent:i,unsorted:a,ccrmUrl:o,offline:s,extras:c}=e,u=Date.now();F=!1;let f=t.length,m=f===0||E,h=f===1?n+(Number.isFinite(Date.parse(t[0].startAt))?Math.max(0,Math.floor((Date.now()-Date.parse(t[0].startAt))/1e3)):0):n,g=f===1?t[0]:null,_=g?[g.projectName,g.taskId&&g.titleSource!==`entry`?g.title:``].filter(Boolean).join(` · `):``,ee=g?`
      <div class="running-band">
        <div class="grow">
          <h1>${x(g.title||r(`Running`,`Beží`,`Fut`))}</h1>
          <p class="project-line"><span class="dot"></span>${x(_||r(`Unsorted (no project yet)`,`Nezaradené (zatiaľ bez projektu)`,`Rendezetlen (még nincs projekt)`))}</p>
          <div class="row" style="margin-top:4px">
            <span class="elapsed item-elapsed" data-start="${x(g.startAt)}" style="margin:0;font-size:28px">0:00:00</span>
            <span class="pill ${g.billable?`billable-on`:`billable-off`}">${g.billable?x(r(`Billable`,`Fakturovateľné`,`Számlázható`)):x(r(`Non-billable`,`Nefakturovateľné`,`Nem számlázható`))}</span>
          </div>
          ${D===g.id?Oe(g):``}
        </div>
        <div class="stack" style="gap:6px">
          <div class="row" style="gap:6px">
            ${g.id?`<button class="round small pause pause-item" type="button" data-id="${x(g.id)}" title="${x(r(`Pause`,`Pozastaviť`,`Szünet`))}">${se}</button>`:``}
            <button class="round stop stop-item" type="button" data-id="${x(g.id||``)}" title="${x(r(`Stop`,`Zastaviť`,`Leállítás`))}">${V}</button>
          </div>
          ${g.id?`<button class="tiny edit-toggle" type="button" data-id="${x(g.id)}">${le} ${x(r(`Edit`,`Upraviť`,`Szerk.`))}</button>`:``}
        </div>
      </div>`:f>1?`
        <div class="body stack" style="padding-bottom:0">
          <div class="spread">
            <h1>${x(f)} ${x(r(`timers running`,`bežiacich časovačov`,`futó időzítő`))}</h1>
            <span><span class="muted">${x(r(`Worked today`,`Odpracované dnes`,`Ma dolgozott`))}</span> <strong id="worked">${x(d(n))}</strong></span>
          </div>
          ${t.map(e=>`
            <div class="card">
              <div class="spread">
                <span class="grow">
                  <strong>${x(e.title||r(`Untitled`,`Bez názvu`,`Névtelen`))}</strong>
                  <br /><span class="muted">${x(e.projectName||r(`Unsorted`,`Nezaradené`,`Rendezetlen`))}</span>
                </span>
                <span class="item-elapsed" data-start="${x(e.startAt)}">0:00:00</span>
                <button class="round small soft edit-toggle" type="button" data-id="${x(e.id)}" title="${x(r(`Edit`,`Upraviť`,`Szerkesztés`))}">${le}</button>
                <button class="round small pause pause-item" type="button" data-id="${x(e.id)}" title="${x(r(`Pause`,`Pozastaviť`,`Szünet`))}">${se}</button>
                <button class="round small stop stop-item" type="button" data-id="${x(e.id)}" title="${x(r(`Stop`,`Zastaviť`,`Leállítás`))}">${V}</button>
              </div>
              ${D===e.id?Oe(e):``}
            </div>`).join(``)}
        </div>`:``,te=f>0&&c.capabilities.parallelAllowed?`
      <div class="segmented" role="group" aria-label="${x(r(`Start mode`,`Režim spustenia`,`Indítási mód`))}">
        <button id="mode-switch" class="seg-btn ${O===`switch`?`active`:``}" type="button">${x(r(`Switch active`,`Prepnúť aktívny`,`Aktív cseréje`))}</button>
        <button id="mode-parallel" class="seg-btn ${O===`parallel`?`active`:``}" type="button">${x(r(`Run in parallel`,`Spustiť paralelne`,`Párhuzamosan`))}</button>
      </div>`:``,ne=m?`
      <div class="card stack" style="background:#f8fafc">
        <div class="spread">
          <span class="section-label">${x(f>0?r(`Start another timer`,`Spustiť ďalší časovač`,`Új időzítő indítása`):r(`What are you working on?`,`Na čom pracuješ?`,`Min dolgozik?`))}</span>
          ${f>0?`<button id="close-start" class="tiny" type="button">${x(r(`Hide`,`Skryť`,`Elrejtés`))}</button>`:``}
        </div>
        ${te}
        <input id="title" aria-label="${x(r(`Search my tasks or type description`,`Hľadať úlohy alebo napísať popis`,`Feladat keresése vagy leírás`))}" placeholder="${x(r(`Search open tasks or type description…`,`Hľadať úlohu alebo napísať popis…`,`Nyitott feladat keresése vagy leírás…`))}" autocomplete="off" />
        <div id="task-picked" class="muted" hidden></div>
        <div id="task-list" class="picker"></div>
        <input id="project" aria-label="${x(r(`Project (optional)`,`Projekt (voliteľné)`,`Projekt (opcionális)`))}" placeholder="${x(r(`Filter or attach project (optional)…`,`Projekt (voliteľné)…`,`Projekt hozzáadása (opcionális)…`))}" autocomplete="off" />
        <div id="project-list" class="picker"></div>
        <p id="form-error" class="error" hidden></p>
        <button id="start" class="primary wide" type="button">${B} ${x(f>0&&O===`parallel`?r(`Start in parallel`,`Spustiť paralelne`,`Indítás párhuzamosan`):r(`Start timer`,`Spustiť časovač`,`Időzítő indítása`))}</button>
      </div>`:`<button id="open-start" class="tiny wide" type="button">${B} ${x(r(`Start / add another timer`,`Spustiť / pridať ďalší časovač`,`Új / párhuzamos időzítő indítása`))}</button>`,v=b?`time`:k;y.innerHTML=`
    ${U(h)}
    ${b?``:ve(f)}
    ${ke(f,c)}
    ${s?`<p class="amber note">${x(r(`Offline. Changes queue until back online.`,`Offline. Zmeny sa odošlú po pripojení.`,`Offline. A módosítások sorba állnak.`))}</p>`:``}
    <div id="notice" class="notice note"></div>
    ${Ae(c)?`<div class="body" style="padding-bottom:0">${Ae(c)}</div>`:``}
    ${L?`<div class="body" style="padding-bottom:0">${Ce()}</div>`:``}
    ${v===`tasks`?`${Se(t,o,c)}`:`${ee}
        <div class="body stack">
          ${je(c)}
          ${ne}
          ${ze(i)}
          ${me(a,o)}
        </div>`}`;let C=()=>{let e=y.querySelector(`#worked`);e&&(e.textContent=d(n+(Date.now()-u)/1e3)),y.querySelectorAll(`.item-elapsed`).forEach(e=>{let t=Date.parse(e.dataset.start||``);Number.isFinite(t)&&(e.textContent=d((Date.now()+c.offsetMs-t)/1e3))})};C(),window.clearInterval(S),S=window.setInterval(C,1e3),y.querySelector(`#toggle-settings`)?.addEventListener(`click`,()=>{T=!0,q()}),y.querySelector(`#tab-time`)?.addEventListener(`click`,()=>{k!==`time`&&(k=`time`,l({prefs:{lastTab:`time`}}),J(e))}),y.querySelector(`#tab-tasks`)?.addEventListener(`click`,()=>{k!==`tasks`&&(k=`tasks`,l({prefs:{lastTab:`tasks`}}),J(e))}),y.querySelectorAll(`.pin-btn`).forEach(t=>{t.addEventListener(`click`,n=>{n.stopPropagation();let r=t.dataset.pinTab===`tasks`?`tasks`:`time`,i=A===r?null:r;A=i,i&&(k=i),l({prefs:{pinnedTab:i,lastTab:k}}),J(e)})}),y.querySelectorAll(`.stop-item`).forEach(n=>{n.addEventListener(`click`,()=>{let r=n.dataset.id||``,i=t.find(e=>String(e.id||``)===r)||t[0];i&&(L=i,R=String(i.note||``),z=!1,J(e),y.querySelector(`#stop-report-text`)?.focus())})}),y.querySelectorAll(`.pause-item`).forEach(e=>{e.addEventListener(`click`,()=>{let t=e.dataset.id||``;t&&Fe(t)})}),y.querySelectorAll(`.edit-toggle`).forEach(e=>{e.addEventListener(`click`,()=>{let t=e.dataset.id||``;D=D===t?null:t,q()})}),y.querySelector(`#save-edit`)?.addEventListener(`click`,()=>{if(!D)return;let e=y.querySelector(`#edit-note`)?.value??``,t=!!y.querySelector(`#edit-billable`)?.checked,n=y.querySelector(`#edit-desc`),r=y.querySelector(`#edit-start`),i;if(r&&r.value&&r.value!==r.dataset.original){let e=De(r.value,Date.now()+c.offsetMs);if(!e){X(p(`bad_time`));return}i=new Date(e.ms).toISOString()}Ie(D,{note:e,billable:t,...n?{description:n.value.trim()}:{},...i?{startAt:i}:{}})}),y.querySelector(`#edit-start`)?.addEventListener(`input`,e=>{let t=e.target,n=y.querySelector(`#edit-start-hint`);if(!n)return;let i=t.value&&t.value!==t.dataset.original?De(t.value,Date.now()+c.offsetMs):null;n.hidden=!i,i&&(n.textContent=i.yesterday?r(`Yesterday, at that time`,`Včera, v tomto čase`,`Tegnap, ekkor`):r(`Today, at that time`,`Dnes, v tomto čase`,`Ma, ekkor`))}),y.querySelector(`#open-start`)?.addEventListener(`click`,()=>{E=!0,q()}),y.querySelector(`#close-start`)?.addEventListener(`click`,()=>{E=!1,q()}),y.querySelector(`#mode-switch`)?.addEventListener(`click`,()=>{O=`switch`,q()}),y.querySelector(`#mode-parallel`)?.addEventListener(`click`,()=>{O=`parallel`,q()}),L&&we(e),v===`tasks`?Te(t,o,e):(m&&Re(),Be(i)),Me(c),Ve(o)}function ve(e){let t=N.filter(e=>e.mine).length,n=N.length,i=A===`time`,a=A===`tasks`,o=e=>e?r(`Unpin tab`,`Odopnúť kartu`,`Fül rögzítésének feloldása`):r(`Pin as default tab`,`Pripnúť ako predvolenú kartu`,`Rögzítés alapértelmezett fülként`);return`
    <div class="panel-tabs" role="tablist" aria-label="${x(r(`Panel section`,`Sekcia panela`,`Panel szakasz`))}">
      <div class="panel-tab-wrap ${k===`time`?`active`:``}">
        <button id="tab-time" class="panel-tab" type="button" role="tab" aria-selected="${k===`time`}">
          ${x(r(`Time`,`Čas`,`Idő`))}
          ${e>0?`<span class="tab-badge">${x(e)}</span>`:``}
        </button>
        <button class="pin-btn ${i?`pinned`:``}" type="button" data-pin-tab="time" aria-pressed="${i}" title="${x(o(i))}" aria-label="${x(o(i))}">${H}</button>
      </div>
      <div class="panel-tab-wrap ${k===`tasks`?`active`:``}">
        <button id="tab-tasks" class="panel-tab" type="button" role="tab" aria-selected="${k===`tasks`}">
          ${x(r(`Tasks`,`Úlohy`,`Feladatok`))}
          ${n>0?`<span class="tab-badge">${x(j===`mine`?t:n)}</span>`:``}
        </button>
        <button class="pin-btn ${a?`pinned`:``}" type="button" data-pin-tab="tasks" aria-pressed="${a}" title="${x(o(a))}" aria-label="${x(o(a))}">${H}</button>
      </div>
    </div>`}function ye(){let e=M.trim().toLowerCase();return N.filter(t=>j===`mine`&&!t.mine?!1:!e||String(t.title||``).toLowerCase().includes(e)||String(t.projectName||``).toLowerCase().includes(e)||String(t.clientName||``).toLowerCase().includes(e)||String(t.status||``).toLowerCase().includes(e))}function be(e=0){let t=new Date(Date.now()+e*864e5);return`${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,`0`)}-${String(t.getDate()).padStart(2,`0`)}`}function xe(e,t,n,i){let a=t.find(t=>String(t.taskId||``)===String(e.id||``)),o=String(e.deadline||``),s=!!(o&&o<i),c=String(e.priority||``)===`high`,l=[e.projectName||e.clientName,e.status].filter(Boolean),u=o?o.slice(5):``,d=[e.projectName,e.clientName,e.status,o].filter(Boolean).join(` · `);return`
    <div class="task-row ${a?`is-running`:``}">
      <div class="task-row-main">
        <div class="task-row-title" title="${x(e.title||``)}">
          ${c?`<span class="prio-dot" title="${x(r(`High priority`,`Vysoká priorita`,`Magas prioritás`))}"></span>`:``}
          <span class="task-row-title-text">${x(e.title||r(`Untitled task`,`Úloha bez názvu`,`Névtelen feladat`))}</span>
        </div>
        <div class="task-row-sub" title="${x(d)}">
          ${x(l.join(` · `))}${l.length&&u?` · `:``}${u?`<span class="${s?`overdue-text`:``}">${x(u)}</span>`:``}
        </div>
      </div>
      <div class="task-row-acts">
        ${a?`<span class="item-elapsed" data-start="${x(a.startAt)}">0:00:00</span>
             <button class="mini-btn stop stop-task-btn" type="button" data-id="${x(a.id)}" title="${x(r(`Stop`,`Zastaviť`,`Leállítás`))}">${V}</button>`:`<button class="mini-btn play start-task-btn" type="button" data-task-id="${x(e.id)}" data-project-id="${x(e.projectId||``)}" data-project-name="${x(e.projectName||``)}" data-title="${x(e.title||``)}" title="${x(r(`Start timer`,`Spustiť časovač`,`Időzítő indítása`))}">${B}</button>`}
        <a class="icon-link" href="${x(n)}/#tasks" target="_blank" rel="noopener" title="${x(r(`Open in CRM`,`Otvoriť v CRM`,`Megnyitás a CRM-ben`))}">↗</a>
      </div>
    </div>`}function Y(e,t){let n=ye();if(!n.length)return`<p class="muted" style="text-align:center;padding:12px 0">${x(r(`No matching open tasks.`,`Žiadne otvorené úlohy.`,`Nincs nyitott feladat.`))}</p>`;let i=be(0),a=be(1),o=[{key:`overdue`,label:r(`Overdue`,`Po termíne`,`Lejárt`),rows:[]},{key:`today`,label:r(`Today`,`Dnes`,`Ma`),rows:[]},{key:`tomorrow`,label:r(`Tomorrow`,`Zajtra`,`Holnap`),rows:[]},{key:`upcoming`,label:r(`Upcoming`,`Nadchádzajúce`,`Közelgő`),rows:[]}];for(let e of n){let t=String(e.deadline||``);t&&t<i?o[0].rows.push(e):t===i?o[1].rows.push(e):t===a?o[2].rows.push(e):o[3].rows.push(e)}let s=o.filter(e=>e.rows.length>0);!ie&&o[0].rows.length===0&&o[1].rows.length===0&&s.length>0&&P.delete(s[0].key);let c=M.trim().length>0;return s.map(n=>{let r=c||!P.has(n.key);return`
        <section class="task-bucket bucket-${n.key}">
          <button class="bucket-head" type="button" data-bucket="${n.key}" aria-expanded="${r}">
            <span class="bucket-head-left">
              <span>${r?`▾`:`▸`}</span>
              <span>${x(n.label)}</span>
            </span>
            <span class="bucket-count">${x(n.rows.length)}</span>
          </button>
          ${r?n.rows.map(n=>xe(n,e,t,i)).join(``):``}
        </section>`}).join(``)}function Se(e,t,n){let i=e.length>0&&n.capabilities.parallelAllowed?`<span class="muted">${x(O===`parallel`?r(`Starts in parallel`,`Spustí sa paralelne`,`Párhuzamos indítás`):r(`Switches active timer`,`Prepne aktívny časovač`,`Aktív időzítő cseréje`))}</span>`:``;return`
    <div class="body stack">
      <div class="row">
        <input id="panel-task-search" type="search" value="${x(M)}" placeholder="${x(r(`Search tasks or projects…`,`Hľadať úlohy alebo projekty…`,`Feladat vagy projekt keresése…`))}" autocomplete="off" />
        <button id="refresh-tasks" class="tiny" type="button" title="${x(r(`Refresh`,`Obnoviť`,`Frissítés`))}">↻</button>
      </div>
      <div class="segmented" role="group" aria-label="${x(r(`Task filter`,`Filter úloh`,`Feladatszűrő`))}">
        <button id="filter-mine" class="seg-btn ${j===`mine`?`active`:``}" type="button">${x(r(`My tasks`,`Moje úlohy`,`Feladataim`))}</button>
        <button id="filter-all" class="seg-btn ${j===`all`?`active`:``}" type="button">${x(r(`All open`,`Všetky otvorené`,`Összes nyitott`))}</button>
      </div>
      ${i}
      <div id="tasks-list-body" class="stack">${Y(e,t)}</div>
    </div>`}function Ce(){let e=L?.title||r(`Running timer`,`Bežiaci časovač`,`Futó időzítő`),t=ee(R);return`
    <div class="stop-report-card" role="region" aria-label="${x(r(`Work report`,`Report práce`,`Munkajelentés`))}">
      <div class="spread">
        <span class="section-label" style="color:#be123c">${x(r(`Type in what you did!`,`Napíšte, čo ste robili!`,`Írja le, mit csinált!`))}</span>
        <button id="cancel-stop-report" class="tiny" type="button">${x(r(`Cancel`,`Zrušiť`,`Mégse`))}</button>
      </div>
      <span class="muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${x(e)}</span>
      <div class="md-box">
        <div class="md-bar">
          <div class="md-tools">
            ${z?`<span class="muted" style="font-size:10.5px">${x(r(`Preview`,`Náhľad`,`Előnézet`))}</span>`:`
              <button class="md-btn" type="button" data-md="bold" title="${x(r(`Bold (**text**)`,`Tučné (**text**)`,`Félkövér`))}">B</button>
              <button class="md-btn" type="button" data-md="italic" title="${x(r(`Italic (*text*)`,`Kurzíva (*text*)`,`Dőlt`))}"><em>I</em></button>
              <button class="md-btn" type="button" data-md="bullet" title="${x(r(`Bullet list (- item)`,`Odrážky (- položka)`,`Felsorolás`))}">•</button>
              <button class="md-btn" type="button" data-md="code" title="${x(r("Code (`code`)","Kód (`kód`)",`Kód`))}">&lt;/&gt;</button>
            `}
          </div>
          <button id="toggle-stop-preview" class="md-btn ${z?`active`:``}" type="button">${x(z?r(`Edit`,`Upraviť`,`Szerk.`):r(`Preview`,`Náhľad`,`Előnézet`))}</button>
        </div>
        ${z?`<div class="md-preview">${t||`<span class="muted">${x(r(`Nothing to preview.`,`Zatiaľ nič na náhľad.`,`Nincs előnézet.`))}</span>`}</div>`:`<textarea id="stop-report-text" class="md-textarea" maxlength="1000" placeholder="${x(r("What was done? (**bold**, *italic*, - bullets, `code`)","Čo bolo urobené? (**tučné**, *kurzíva*, - odrážky, `kód`)","Mi készült el? (**félkövér**, *dőlt*, - lista, `kód`)"))}">${x(R)}</textarea>`}
      </div>
      <div class="row">
        <button id="confirm-stop-report" class="stop wide" type="button">${V} ${x(R.trim()?r(`Stop & save report`,`Zastaviť a uložiť`,`Leállítás és mentés`):r(`Stop timer`,`Zastaviť časovač`,`Időzítő leállítása`))}</button>
      </div>
    </div>`}function we(e){let t=y.querySelector(`#stop-report-text`);t?.addEventListener(`input`,()=>{R=t.value;let e=y.querySelector(`#confirm-stop-report`);e&&(e.innerHTML=`${V} ${x(R.trim()?r(`Stop & save report`,`Zastaviť a uložiť`,`Leállítás és mentés`):r(`Stop timer`,`Zastaviť časovač`,`Időzítő leállítása`))}`)}),t?.addEventListener(`keydown`,e=>{(e.metaKey||e.ctrlKey)&&e.key===`Enter`&&(e.preventDefault(),L&&Q(L,R))}),y.querySelectorAll(`[data-md]`).forEach(e=>{e.addEventListener(`click`,()=>{if(!t)return;let n=e.dataset.md,r=te(t.value,t.selectionStart??t.value.length,t.selectionEnd??t.value.length,n);t.value=r.value,R=r.value,t.focus(),t.setSelectionRange(r.selectionStart,r.selectionEnd)})}),y.querySelector(`#toggle-stop-preview`)?.addEventListener(`click`,()=>{z=!z,J(e)}),y.querySelector(`#cancel-stop-report`)?.addEventListener(`click`,()=>{L=null,R=``,z=!1,J(e)}),y.querySelector(`#confirm-stop-report`)?.addEventListener(`click`,()=>{L&&Q(L,R)})}function Te(e,t,n){let r=()=>{y.querySelectorAll(`.bucket-head`).forEach(n=>{n.addEventListener(`click`,()=>{let i=n.dataset.bucket||``;if(!i)return;ie=!0,P.has(i)?P.delete(i):P.add(i);let a=y.querySelector(`#tasks-list-body`);a&&(a.innerHTML=Y(e,t),r())})}),y.querySelectorAll(`.start-task-btn`).forEach(e=>{e.addEventListener(`click`,()=>{let t=e.dataset.taskId||``,n=e.dataset.projectId||``,r=e.dataset.title||``;t&&Z({taskId:t,taskTitle:r,projectId:n,projectName:e.dataset.projectName||``,description:r})})}),y.querySelectorAll(`.stop-task-btn`).forEach(t=>{t.addEventListener(`click`,()=>{let r=t.dataset.id||``,i=e.find(e=>String(e.id||``)===r)||e[0];i&&(L=i,R=String(i.note||``),z=!1,J(n),y.querySelector(`#stop-report-text`)?.focus())})})};r();let i=y.querySelector(`#panel-task-search`);i?.addEventListener(`input`,()=>{M=i.value;let n=y.querySelector(`#tasks-list-body`);n&&(n.innerHTML=Y(e,t),r())}),y.querySelector(`#filter-mine`)?.addEventListener(`click`,()=>{j=`mine`,q()}),y.querySelector(`#filter-all`)?.addEventListener(`click`,()=>{j=`all`,q()}),y.querySelector(`#refresh-tasks`)?.addEventListener(`click`,()=>{q()})}function Ee(e){let t=e?Date.parse(e):NaN;if(!Number.isFinite(t))return``;let n=new Date(t);return`${String(n.getHours()).padStart(2,`0`)}:${String(n.getMinutes()).padStart(2,`0`)}`}function De(e,t){let n=/^(\d{1,2}):(\d{2})$/.exec(e);if(!n)return null;let r=new Date(t);r.setHours(Number(n[1]),Number(n[2]),0,0);let i=r.getTime()-t>6e4,a=i?r.getTime()-864e5:r.getTime();return Number.isFinite(a)?{ms:a,yesterday:i}:null}function Oe(e){return`
    <div class="edit-drawer">
      ${!e.taskId&&!e.ticketId?`<input id="edit-desc" value="${x(e.title||``)}" placeholder="${x(r(`Description`,`Popis`,`Leírás`))}" />`:``}
      <input id="edit-note" value="${x(e.note||``)}" placeholder="${x(r(`Add note…`,`Pridať poznámku…`,`Megjegyzés…`))}" />
      ${e.startAt?`
      <div class="spread">
        <label class="muted" for="edit-start">${x(r(`Started at`,`Začiatok o`,`Kezdés ideje`))}</label>
        <input id="edit-start" type="time" value="${x(Ee(e.startAt))}" data-original="${x(Ee(e.startAt))}" style="width:auto" />
      </div>
      <p id="edit-start-hint" class="muted" hidden></p>`:``}
      <div class="spread">
        <label class="check"><input id="edit-billable" type="checkbox" ${e.billable?`checked`:``} /> ${x(r(`Billable`,`Fakturovateľné`,`Számlázható`))}</label>
        <button id="save-edit" class="tiny primary" type="button" style="color:white">${x(r(`Save`,`Uložiť`,`Mentés`))}</button>
      </div>
    </div>`}function ke(e,t){let n=t.presence;if(!e||!n||n.enabled===!1||n.phase!==`tracking`||!n.promptAt)return``;let i=(t.capabilities.presenceMinutes||50)*6e4,a=Date.parse(n.promptAt)-t.offsetMs,o=Math.max(0,a-Date.now()),s=Math.max(1,Math.ceil(o/6e4)),c=Math.max(5,Math.min(100,Math.round((i-o)/i*100)));return`
    <div class="checkin-bar">
      <div class="spread">
        <span>${x(r(`Next presence check-in`,`Ďalšia kontrola prítomnosti`,`Következő jelenléti ellenőrzés`))}</span>
        <strong>${x(r(`in ${s}m`,`o ${s} min`,`${s} perc múlva`))}</strong>
      </div>
      <div class="checkin-track"><div class="checkin-fill" style="width:${c}%"></div></div>
    </div>`}function Ae(e){let t=e.presence,n=!!(e.testAlertUntil&&e.testAlertUntil>Date.now());if(t?.phase===`question`&&t.enabled!==!1||n){let e=n?r(`Previewing 50-minute pulse & chime alert.`,`Náhľad 50-minútového pulzného upozornenia.`,`50 perces pulzus és hangjelzés előnézet.`):r(`Confirm before ${c(t?.deadlineAt)} or running timers will pause.`,`Potvrďte do ${c(t?.deadlineAt)}, inak sa časovače pozastavia.`,`Erősítse meg ${c(t?.deadlineAt)}-ig, különben az időzítők leállnak.`);return`
      <div class="question" role="alert">
        <div class="spread"><strong>${x(r(`Still working?`,`Stále pracujete?`,`Még dolgozik?`))}</strong><span class="countdown" id="countdown"></span></div>
        <p class="muted" style="margin:0;color:#92400e">${x(e)}</p>
        <button id="confirm" class="primary wide" type="button">${x(n?r(`Stop alert preview`,`Zastaviť ukážku`,`Előnézet leállítása`):r(`Yes, still working`,`Áno, pracujem — pokračovať`,`Igen, dolgozom — folytatás`))}</button>
        ${n?``:`<button id="presence-no" class="stop wide" type="button">${V} ${x(r(`No, stop timers`,`Nie, zastaviť časovače`,`Nem, időzítők leállítása`))}</button>`}
      </div>`}if(t?.phase===`paused`){let n=e.paused.length?r(`resume below or open app`,`obnovte nižšie alebo v aplikácii`,`folytassa alább vagy az alkalmazásban`):r(`open the app to resume`,`obnovte v aplikácii`,`folytassa az alkalmazásban`);return`<div class="paused-banner"><strong>${x(r(`Paused at ${c(t.autoPausedAt)}`,`Pozastavené o ${c(t.autoPausedAt)}`,`Szüneteltetve: ${c(t.autoPausedAt)}`))}</strong> · ${x(n)}</div>`}return``}function je(e){if(!e.paused.length)return``;let t=e.paused.map((e,t)=>`
    <div class="card spread">
      <span class="grow">${x(e.title||r(`Untitled`,`Bez názvu`,`Névtelen`))}<br /><span class="muted">${x(e.projectName||r(`Unsorted`,`Nezaradené`,`Rendezetlen`))} · ${x(r(`paused ${c(e.pausedAt)}`,`pozastavené ${c(e.pausedAt)}`,`szüneteltetve ${c(e.pausedAt)}`))}</span></span>
      <button class="round small soft resume-item" type="button" data-index="${t}" aria-label="${x(r(`Resume`,`Pokračovať`,`Folytatás`))}" title="${x(r(`Resume`,`Pokračovať`,`Folytatás`))}">${B}</button>
      <button class="round small stop stop-paused" type="button" data-index="${t}" aria-label="${x(r(`Stop`,`Zastaviť`,`Leállítás`))}" title="${x(r(`Stop`,`Zastaviť`,`Leállítás`))}">${V}</button>
    </div>`).join(``);return`<div class="stack"><span class="section-label">${x(r(`Paused`,`Pozastavené`,`Szüneteltetve`))}</span>${t}</div>`}function Me(e){window.clearInterval(C);let t=!!(e.testAlertUntil&&e.testAlertUntil>Date.now()),n=t?e.testAlertUntil:e.presence?.deadlineAt?Date.parse(e.presence.deadlineAt)-e.offsetMs:NaN,r=y.querySelector(`#countdown`);if(r&&Number.isFinite(n)){let e=()=>{let e=n-Date.now();r.textContent=s(e),e<=0&&(window.clearInterval(C),W().then(()=>q()))};e(),C=window.setInterval(e,1e3)}y.querySelector(`#confirm`)?.addEventListener(`click`,async()=>{t?(await chrome.runtime.sendMessage({type:`stop-test-alert`}),await q()):await Pe()}),y.querySelector(`#presence-no`)?.addEventListener(`click`,()=>void Ne()),y.querySelectorAll(`.resume-item`).forEach(t=>{t.addEventListener(`click`,()=>{let n=e.paused[Number(t.dataset.index)];n&&Le(n)})}),y.querySelectorAll(`.stop-paused`).forEach(t=>{t.addEventListener(`click`,()=>{let n=e.paused[Number(t.dataset.index)];n&&Q(n)})})}function X(e){let t=y.querySelector(`#notice`);t&&(t.innerHTML=`<p class="error">${x(e)}</p>`)}async function Ne(){let e=y.querySelectorAll(`#confirm, #presence-no`);e.forEach(e=>e.disabled=!0);let n=await u();try{if(await o(n),b){await W(),window.close();return}}catch(n){e.forEach(e=>e.disabled=!1),X(p(n instanceof t?n.code:`offline`));return}await W(),await q()}async function Pe(){let e=y.querySelector(`#confirm`);e&&(e.disabled=!0);let n=await u();try{if(await a(n),b){await W(),window.close();return}}catch(n){if(n instanceof t&&n.code===`offline`){e&&(e.disabled=!1),X(r(`Could not reach ${i}. Try again.`,`${i} nie je dostupný. Skúste znova.`,`A ${i} nem érhető el. Próbálja újra.`));return}}await W(),await q()}async function Fe(e){let n=await u();try{await m(n.ccrmUrl,n.deviceKey,`POST`,`pause`,{id:e})}catch(e){let n=e instanceof t?e.code:`offline`;X(p(n))}await W(),await q()}async function Ie(e,n){let r=await u();try{await m(r.ccrmUrl,r.deviceKey,`POST`,`update`,{id:e,...n}),D=null}catch(e){let n=e instanceof t?e.code:`offline`;X(p(n))}await W(),await q()}async function Le(e){let n=await u();try{await m(n.ccrmUrl,n.deviceKey,`POST`,`resume`,{id:e.id,mode:O})}catch(e){let n=e instanceof t?e.code:`offline`;await W(),await q(),n!==`already_running`&&n!==`not_paused`&&X(p(n));return}await W(),await q()}function Re(){let e=``,t=``,n=``,i=``,a=y.querySelector(`#title`),o=y.querySelector(`#project`),s=y.querySelector(`#task-picked`),c=y.querySelector(`#task-list`),l=y.querySelector(`#project-list`),d=()=>{e?(s.hidden=!1,s.innerHTML=`<span class="pill">${x(r(`Task:`,`Úloha:`,`Feladat:`))} ${x(t)} <button id="clear-task" type="button" style="height:auto;padding:0 4px;background:transparent;color:#4a5a20">×</button></span>`,y.querySelector(`#clear-task`)?.addEventListener(`click`,()=>{e=``,t=``,d()})):(s.hidden=!0,s.innerHTML=``)},f=0,p=async s=>{let l=await u();if(l.deviceKey)try{let u=(await m(l.ccrmUrl,l.deviceKey,`GET`,`myTasks`,{},{q:s,...n?{projectId:n}:{}})).tasks||[];if(!u.length){c.innerHTML=``;return}c.innerHTML=u.slice(0,6).map((e,t)=>{let n=[e.projectName,e.clientName].filter(Boolean).join(` · `)||r(`No project`,`Bez projektu`,`Nincs projekt`);return`
            <button class="pick task-pick" type="button" data-idx="${t}">
              <span class="pick-main">
                <span class="pick-title" title="${x(e.title)}">${x(e.title)}</span>
                <span class="pick-sub" title="${x(n)}">${x(n)}</span>
              </span>
              ${e.mine?`<span class="pill">${x(r(`Mine`,`Moja`,`Saját`))}</span>`:``}
            </button>`}).join(``),c.querySelectorAll(`.task-pick`).forEach(r=>{r.addEventListener(`click`,()=>{let s=u[Number(r.dataset.idx)];s&&(e=s.id,t=s.title,a.value=s.title,s.projectId&&(n=s.projectId,i=s.projectName||``,o.value=i),c.innerHTML=``,d())})})}catch{c.innerHTML=``}};a.addEventListener(`focus`,()=>{!c.innerHTML&&!e&&p(a.value.trim())}),a.addEventListener(`input`,()=>{e&&a.value!==t&&(e=``,t=``,d()),window.clearTimeout(f),f=window.setTimeout(()=>void p(a.value.trim()),180)});let h=0;o.addEventListener(`input`,()=>{n=``,i=``,window.clearTimeout(h),h=window.setTimeout(async()=>{let e=await u(),t=await He();try{let s=(await m(e.ccrmUrl,e.deviceKey,`GET`,`projects`,{},{q:o.value,host:t})).projects||[];l.innerHTML=s.slice(0,6).map((e,t)=>`<button class="pick proj-pick" type="button" data-idx="${t}"><span class="dot"></span><span class="pick-main"><span class="pick-title" title="${x(e.name)}">${x(e.name)}</span></span>${e.suggested?`<span class="muted">${x(r(`suggested`,`navrhnuté`,`javasolt`))}</span>`:``}</button>`).join(``),l.querySelectorAll(`.proj-pick`).forEach(e=>{e.addEventListener(`click`,()=>{let t=s[Number(e.dataset.idx)];t&&(n=t.id,i=t.name,o.value=t.name,l.innerHTML=``,p(a.value.trim()))})})}catch{l.innerHTML=``}},180)}),y.querySelector(`#start`)?.addEventListener(`click`,()=>{Z({description:e?``:a.value.trim(),projectId:n,projectName:i,taskId:e,taskTitle:t,mode:O})}),Ue((e,t)=>{!o.value&&!n&&(n=e,i=t,o.value=t)})}function ze(e){if(!e.length)return``;let t=e.slice(0,5).map((e,t)=>`
    <div class="recent-row">
      <span class="grow"><span class="recent-title">${x(e.title||r(`Untitled`,`Bez názvu`,`Névtelen`))}</span><span class="muted">${x(e.projectName||``)}</span></span>
      <button class="round small soft continue" type="button" data-index="${t}" aria-label="${x(r(`Continue`,`Pokračovať`,`Folytatás`))}" title="${x(r(`Continue`,`Pokračovať`,`Folytatás`))}">${B}</button>
    </div>`).join(``);return`<div class="stack"><span class="section-label">${x(r(`Recent`,`Nedávne`,`Legutóbbi`))}</span>${t}</div>`}function Be(e){y.querySelectorAll(`.continue`).forEach(t=>{t.addEventListener(`click`,()=>{let n=e[Number(t.dataset.index)];n&&Z({description:n.titleSource===`entry`?n.title:``,projectId:n.projectId||``,projectName:n.projectName||``,taskId:n.taskId||``,taskTitle:n.titleSource===`task`?n.title:``,ticketId:n.ticketId||``,mode:O})})})}function Ve(e){y.querySelector(`.footer a`)?.addEventListener(`click`,t=>{t.preventDefault(),chrome.tabs.create({url:`${e}/#time-tracking`})})}async function He(){try{if(!await chrome.permissions.contains({permissions:[`tabs`]}))return``;let t=await chrome.tabs.query({active:!0,currentWindow:!0});return e(t?.[0]?.url||``)||``}catch{return``}}async function Ue(e){let t=await He();if(!t)return;let n=await u();try{let r=((await m(n.ccrmUrl,n.deviceKey,`GET`,`projects`,{},{q:``,host:t})).projects||[]).find(e=>e.suggested);r&&e(r.id,r.name)}catch{}}async function Z(e){let n=await u(),i=new Date().toISOString(),a={mode:e.mode===`parallel`?`parallel`:`switch`};e.description&&(a.description=e.description),e.projectId&&(a.projectId=e.projectId),e.taskId&&(a.taskId=e.taskId),e.ticketId&&(a.ticketId=e.ticketId);let o={startedAt:i,title:e.description||e.taskTitle||r(`Running`,`Beží`,`Fut`),projectName:e.projectName,taskTitle:e.taskTitle};if(!navigator.onLine)await G({kind:`start`,at:i,body:a},o),E=!1,await q();else try{await m(n.ccrmUrl,n.deviceKey,`POST`,`start`,{...a,startedAt:i}),await l({optimistic:null}),E=!1,await W(),await q()}catch(e){if(e instanceof t&&e.code===`offline`){await G({kind:`start`,at:i,body:a},o),E=!1,await q();return}if(e instanceof t&&e.code===`not_paired`){w=``,await l({deviceKey:``,optimistic:null}),K(r(`Pair this browser again.`,`Spárujte tento prehliadač znova.`,`Párosítsa újra ezt a böngészőt.`));return}if(e instanceof t&&e.code===`already_running`){await l({optimistic:null}),E=!1,await W(),await q();return}let n=y.querySelector(`#form-error`);n&&(n.hidden=!1,n.textContent=e instanceof t?p(e.code):r(`Could not start.`,`Nepodarilo sa spustiť.`,`Az indítás nem sikerült.`))}}async function Q(e,n){let i=await u(),a=new Date().toISOString(),o={};if(e?.id&&(o.id=e.id),n!==void 0&&(o.note=n.trim()||null),!navigator.onLine)L=null,R=``,z=!1,await G({kind:`stop`,at:a,body:o},null),await q();else try{await m(i.ccrmUrl,i.deviceKey,`POST`,`stop`,{...o,stoppedAt:a}),await l({optimistic:null}),D=null,L=null,R=``,z=!1,await W(),await q()}catch(e){if(e instanceof t&&e.code===`offline`){await G({kind:`stop`,at:a,body:o},null),await q();return}if(e instanceof t&&e.code===`ambiguous`){await l({optimistic:null}),await q();return}if(e instanceof t&&e.code===`project_required`){let e=y.querySelector(`#notice`);e&&(e.innerHTML=`<p class="error">${x(p(`project_required`))}</p><label>${x(r(`Project id`,`ID projektu`,`Projekt azonosító`))}<input id="stop-project" /></label><button id="stop-retry" class="stop" type="button">${x(r(`Stop`,`Zastaviť`,`Leállítás`))}</button>`),y.querySelector(`#stop-retry`)?.addEventListener(`click`,()=>{o.projectId=y.querySelector(`#stop-project`).value.trim(),m(i.ccrmUrl,i.deviceKey,`POST`,`stop`,{...o,stoppedAt:a}).then(()=>q()).catch(()=>void 0)});return}if(e instanceof t&&e.code===`not_paired`){w=``,await l({deviceKey:``,optimistic:null,lost:[...i.lost,{id:crypto.randomUUID(),kind:`stop`,at:a,body:o}]}),K(r(`Pair this browser again. The stop was kept on this device.`,`Spárujte tento prehliadač znova. Zastavenie zostalo uložené v tomto zariadení.`,`Párosítsa újra ezt a böngészőt. A leállítás ezen az eszközön maradt.`));return}let n=e instanceof t?e.code:`offline`;(n===`not_found`||n===`not_running`)&&(await l({optimistic:null}),await W(),await q()),X(p(n))}}function We(){if(T||D||F)return!0;let e=document.activeElement;return!!e&&y.contains(e)&&/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName)}async function $(){if(document.visibilityState!==`visible`||I||We())return;let e=await u();if(!(!e.deviceKey||!e.ccrmUrl||e.queue.length>0||e.optimistic)){I=!0;try{v(await m(e.ccrmUrl,e.deviceKey,`GET`,`running`))!==ae&&!We()&&await q()}catch{}finally{I=!1}}}y?.addEventListener(`input`,()=>{F=!0}),window.setInterval(()=>void $(),ne),document.addEventListener(`visibilitychange`,()=>void $()),document.title=r(`${i} Time Tracker`,`${i} Sledovanie času`,`${i} Időkövetés`),q();