var e=`/api/dev_specs.php`;async function t(e){let t=await e.json().catch(()=>({}));if(!e.ok||t&&t.ok===!1){let n=Error(t?.error||`HTTP ${e.status}`);throw n.status=e.status,n}return t}function n(e){return e===`sk`?`## Cieľ
Stručne popíšte, aký problém alebo požiadavku táto špecifikácia rieši.

## Dotknuté časti systému
- Modul / obrazovka:
- Backend / API:
- Databáza:

## Funkčná špecifikácia
1. Popis správania pre používateľa
2. Validácie a chybové stavy
3. Oprávnenia a viditeľnosť

## Akceptačné kritériá
- [ ] Hlavný scenár funguje podľa zadania
- [ ] Ošetrené hraničné stavy a validácie
- [ ] Testované na desktope aj mobile
`:e===`hu`?`## Cél
Röviden írja le, milyen problémát vagy igényt old meg ez a specifikáció.

## Érintett rendszerelemek
- Modul / képernyő:
- Backend / API:
- Adatbázis:

## Funkcionális specifikáció
1. Felhasználói működés leírása
2. Validációk és hibaállapotok
3. Jogosultságok és láthatóság

## Elfogadási kritériumok
- [ ] A fő folyamat a leírás szerint működik
- [ ] A szélsőséges esetek és validációk kezelve vannak
- [ ] Asztali és mobil nézetben tesztelve
`:`## Goal
Briefly describe the problem or requirement this specification addresses.

## Affected System Areas
- Module / screen:
- Backend / API:
- Database:

## Functional Specification
1. Expected user behavior
2. Validations and error states
3. Permissions and visibility

## Acceptance Criteria
- [ ] Primary flow works as specified
- [ ] Edge cases and validations are handled
- [ ] Tested on desktop and mobile
`}function r(t,n,r){let i=new URLSearchParams({action:`download`,id:t,format:n});return r&&i.set(`version`,String(r)),`${e}?${i.toString()}`}function i(t){return`${e}?action=download_attachment&id=${encodeURIComponent(t)}`}async function a(n){let r=new URLSearchParams({action:`list`});return n?.status&&r.set(`status`,n.status),n?.client_id&&r.set(`client_id`,n.client_id),n?.search&&r.set(`search`,n.search),t(await fetch(`${e}?${r.toString()}`,{credentials:`same-origin`}))}async function o(n,r){let i=new URLSearchParams({action:`get`,id:n});return r&&i.set(`version`,String(r)),t(await fetch(`${e}?${i.toString()}`,{credentials:`same-origin`}))}async function s(n){let r=new URLSearchParams({action:`versions`,id:n});return t(await fetch(`${e}?${r.toString()}`,{credentials:`same-origin`}))}async function c(n,r){let i=new URLSearchParams({action:`for_entity`,entity_type:n,entity_id:r});return t(await fetch(`${e}?${i.toString()}`,{credentials:`same-origin`}))}async function l(n,r){let i=new URLSearchParams({action:`search_entities`,entity_type:n,q:r});return t(await fetch(`${e}?${i.toString()}`,{credentials:`same-origin`}))}async function u(n){return t(await fetch(e,{method:`POST`,credentials:`same-origin`,headers:{"Content-Type":`application/json`},body:JSON.stringify({action:`create`,...n})}))}async function d(n,r){return t(await fetch(e,{method:`POST`,credentials:`same-origin`,headers:{"Content-Type":`application/json`},body:JSON.stringify({action:`update`,id:n,...r})}))}async function f(n,r=!1){return t(await fetch(e,{method:`POST`,credentials:`same-origin`,headers:{"Content-Type":`application/json`},body:JSON.stringify({action:`delete`,id:n,hard_delete:r})}))}async function p(n,r){let i=new FormData;return i.append(`action`,`upload_attachment`),i.append(`spec_id`,n),i.append(`file`,r),t(await fetch(e,{method:`POST`,credentials:`same-origin`,body:i}))}async function m(n){return t(await fetch(e,{method:`POST`,credentials:`same-origin`,headers:{"Content-Type":`application/json`},body:JSON.stringify({action:`delete_attachment`,id:n})}))}async function h(n,r,i){return t(await fetch(e,{method:`POST`,credentials:`same-origin`,headers:{"Content-Type":`application/json`},body:JSON.stringify({action:`link`,spec_id:n,entity_type:r,entity_id:i})}))}async function g(n,r,i){return t(await fetch(e,{method:`POST`,credentials:`same-origin`,headers:{"Content-Type":`application/json`},body:JSON.stringify({action:`unlink`,spec_id:n,entity_type:r,entity_id:i})}))}async function _(n,r){return t(await fetch(e,{method:`POST`,credentials:`same-origin`,headers:{"Content-Type":`application/json`},body:JSON.stringify({action:`mark_read`,spec_id:n,version:r})}))}export{r as a,s as c,c as d,_ as f,p as g,d as h,i,h as l,g as m,f as n,o,l as p,m as r,n as s,u as t,a as u};