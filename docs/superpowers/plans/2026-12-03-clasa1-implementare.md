# Clasa 1 — plan de implementare

> **For agentic workers:** execuție nativă (implementare în sesiune), TDD pe `calc.js` și pe rutele critice.

**Goal:** aplicație web cu prezență zilnică, comenzi de masă și facturare lunară pentru o clasă de afterschool.

**Architecture:** Express 4 + better-sqlite3 + EJS randat pe server, fără build step, montat pe sub-calea `/clasa1`. Sesiune stateless semnată HMAC, CSRF derivat din sid, rate-limit pe login în memorie.

**Tech Stack:** Node 22, express, ejs, better-sqlite3, bcryptjs, node:test + supertest.

**Spec:** `docs/superpowers/specs/2026-12-03-clasa1-afterschool-design.md`

## Global Constraints

- Tarife fixe în `config.json` (`tarifAfterschoolZi`, `pretMasaZi`), RON, 2 zecimale.
- Implicit: copil activ = prezent, fără comandă. Se scrie doar excepția.
- Zi `scoala=0` nu se taxează deloc.
- Comanda pe zi absentă nu se taxează.
- Linkuri și asset-uri relative + `<base href="/clasa1/">`; `BASE_PATH` din env.
- Butoane ≥ 48×48 px, `touch-action: manipulation`, fără scroll orizontal.
- Fără librării frontend externe, fără build step.

## Review Focus

1. Comandă marcată pe zi absentă → nu se taxează, dar apare avertisment în UI.
2. Lună închisă + editare prezență → nu se schimbă factura; doar „redeschide luna" o regenerează.
3. Al doilea părinte al aceluiași copil (mama/tata) → maxim 2 conturi aprobate.
4. Plăți parțiale și corecții negative → restul nu devine negativ fără motiv explicit.
5. Părinte care încearcă să deschidă alt copil → 403, nu 404 cu date.

---

### Task 1: schelet proiect + DB + migrări
Files: `package.json`, `src/db.js`, `src/config.js`, `test/db.test.js`
- [ ] test: `openDb(':memory:')` creează tabelele; `PRAGMA user_version` = 1
- [ ] implementare migrare idempotentă (`CREATE TABLE IF NOT EXISTS`)
- [ ] commit

### Task 2: `calc.js` (funcție pură)
Files: `src/calc.js`, `test/calc.test.js`
- [ ] teste: zi liberă ignorată; absent cu comandă → 0 porții; rotunjire 2 zecimale; listă goală → 0; warn absenteCuComanda
- [ ] implementare `calculeazaFactura(zile, tarifZi, pretMasa)` și `rest(total, plati)`
- [ ] commit

### Task 3: auth (hash, sesiune, csrf, rate-limit)
Files: `src/auth.js`, `test/auth.test.js`
- [ ] teste: hash/verify, semnătură invalidă respinsă, expirare, limiter blochează a 11-a încercare
- [ ] implementare
- [ ] commit

### Task 4: app factory + login + înregistrare părinte
Files: `src/app.js`, `src/routes/auth.js`, `views/login.ejs`, `views/inregistrare.ejs`, `test/auth-flow.test.js`
- [ ] teste: seed învățătoare la primul start; login greșit → 401; înregistrare cu cod greșit → 400; cont `in_asteptare` nu vede date
- [ ] implementare
- [ ] commit

### Task 5: ecran „Azi" + API toggle + meniu + zi liberă
Files: `src/routes/azi.js`, `views/azi.ejs`, `public/azi.js`, `test/azi.test.js`
- [ ] teste: toggle absent persistă; bulk „toți prezenți"; zi liberă exclude din calcul; meniu salvat
- [ ] implementare
- [ ] commit

### Task 6: „Luna" + închidere lună + facturi
Files: `src/routes/facturi.js`, `views/luna.ejs`, `views/facturi.ejs`, `views/print.ejs`, `test/facturi.test.js`
- [ ] teste: închidere idempotentă; factura corectă pe scenariu complet; editarea după închidere nu schimbă totalul
- [ ] implementare
- [ ] commit

### Task 7: plăți (cash învățătoare / transfer colector)
Files: `src/routes/plati.js`, `views/plati.ejs`, `test/plati.test.js`
- [ ] teste: plată parțială → rest corect; corecție negativă; părinte nu poate marca plată (403)
- [ ] implementare
- [ ] commit

### Task 8: copii & conturi (aprobare, reset parolă, colector)
Files: `src/routes/copii.js`, `views/copii.ejs`, `test/copii.test.js`
- [ ] teste: aprobare activează contul; al 3-lea părinte refuzat; reset parolă invalidează vechea
- [ ] implementare
- [ ] commit

### Task 9: ecrane părinte + colector
Files: `src/routes/parinte.js`, `views/parinte.ejs`, `views/clasa.ejs`, `test/parinte.test.js`
- [ ] teste: părintele vede doar copilul lui (403 pe alt id); colectorul vede toată clasa; non-colector 403
- [ ] implementare
- [ ] commit

### Task 10: CSS mobil-first + offline-tolerant JS
Files: `public/app.css`, `views/partial/{head,nav,foot}.ejs`
- [ ] 48px targets, sticky bar, fără scroll orizontal, retry pe eroare
- [ ] commit

### Task 11: container + deploy
Files: `Dockerfile`, `docker-compose.yml`, `config/config.example.json`, `README.md`
- [ ] build local, `docker run` test, health `GET /clasa1/healthz`
- [ ] stack Dockhand `clasa1` pe app01 (port 8099), rută Caddy `/clasa1`
- [ ] verificare externă `curl -I https://myflix.go.ro/clasa1/`, login de pe telefon
- [ ] commit + docs homelab
