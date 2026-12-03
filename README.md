# Clasa 1 — prezență, mese, facturare

Aplicație web pentru o clasă de afterschool: învățătoarea notează zilnic prezența și comenzile de masă de pe telefon, la finalul lunii se calculează automat suma pe fiecare copil (zile × tarif + porții × preț), iar părinții își văd copilul și plățile.

## Ce face

- **Azi**: un rând per copil, două butoane mari (Prezent/Absent, Masă). Implicit toți sunt prezenți, fără masă — se atinge doar excepția. Salvare instant.
- **Luna**: calendar; fiecare zi se poate edita retroactiv până la închidere; zilele libere nu se taxează.
- **Facturi**: „Închide luna" îngheață sumele pe copil; raport printabil A4 pentru colector.
- **Plăți**: două „buzunare" pe fiecare copil — **afterschool** (cash la învățătoare) și **masă** (transfer la colector), fiecare cu plătit/rest separat.
- **Părinte**: vede doar copilul lui — zile, porții, total, istoric. Colectorul vede în plus raportul clasei.
- **Copii & conturi**: învățătoarea adaugă copii, aprobă cererile de cont, resetează parole, desemnează colectorul.

## Reguli de bani

- Totalul fiecărui copil are **două părți**, urmărite separat: **afterschool** (zile × tarif → se dă învățătoarei) și **masă** (porții × preț → se plătește cateringului, prin părintele colector).
- Plățile se înregistrează pe buzunarul lor (`categorie`): învățătoarea pe **cash**, colectorul pe **transfer**. O plată pe afterschool nu acoperă masa și invers; fiecare buzunar refuză sumele peste restul lui (corecțiile negative cer motiv).
- Rapoartele (Facturi, Plăți, raportul clasei, print) afișează ambele totaluri și ambele resturi, plus totalul general.

## Rulare locală

```bash
cp config/config.example.json config/config.json   # editează tarifele, codul clasei, contul învățătoarei
npm install
SESSION_SECRET=dev BASE_PATH='' PORT=8099 DB_PATH=./data/clasa1.db npm start
# http://127.0.0.1:8099/login
```

Contul învățătoarei se creează o singură dată, la primul start, din `config.json`; aplicația cere schimbarea parolei la prima intrare.

## Teste

```bash
npm test
```

Acoperă calculul sumelor (zile libere, absențe cu comandă, rotunjire), autentificarea/CSRF, închiderea lunii (idempotentă, blocare editare), plățile (parțiale, corecții, permisiuni) și izolarea datelor între părinți.

## Configurare

`config/config.json`:

| Câmp | Semnificație |
|---|---|
| `numeClasa` | apare în titlu și în rapoarte |
| `codClasa` | codul dat părinților la înregistrare |
| `tarifAfterschoolZi` | RON pe zi prezentă |
| `pretMasaZi` | RON pe porție |
| `invatatoare.utilizator` / `parolaInitiala` | contul de admin (login fără email), creat la primul start |

Variabile de mediu: `PORT`, `BASE_PATH` (ex. `/clasa1`), `DB_PATH`, `CONFIG_PATH`, `SESSION_SECRET` (obligatoriu în producție).

## Date & backup

SQLite în `data/clasa1.db` (WAL). La pornire și zilnic se face o copie în `data/backups/` (păstrate 14 zile). Fișierul intră și în backup-ul zilnic al VM-ului.

## Structură

```
src/app.js        fabrica Express (sesiune, CSRF, rute)
src/calc.js       funcțiile pure de bani
src/data.js       interogări + calculul lunii + închidere/redeschidere
src/auth.js       bcrypt, token sesiune semnat, CSRF, rate-limit
src/routes/       auth, azi, facturi, plati, copii, parinte
views/            EJS randat pe server (fără build step)
public/           CSS + JS mic, fără librării
test/             node:test
```
