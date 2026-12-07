# Initial requirements (3 December 2026)

The text of the request, as written by the user (the teacher / the parent who administers). The original
request is kept in Romanian, verbatim, with an English translation below it:

> am nevoie de o aplicatie web pentru clasa 1, pe presenta afterschool, comanda mancare, calcul sume pt
> amble, sa fie usor pt invatatoare sa fac prezenta si sa noteze copii care vor comanda mancare zilnic,
> la finalul lunii se va face plata pt ambele. cont pt invatatoare si fiecare parinti in parte.

Translation: "I need a web application for class 1, for afterschool attendance, food ordering, calculating the
amounts for both; it should be easy for the teacher to take attendance and to note the children who will order
food every day; at the end of the month the payment for both will be made. An account for the teacher and for
each parent."

Note: "pt amble" = "pentru ambele" (for both: afterschool + meal).

## What was clarified at the start (questions asked before writing code)

1. **Where it is deployed** → on the homelab, publicly reachable at `https://myflix.go.ro/clasa1/`.
2. **Who collects the money** → a collector parent gathers the meal (catering) money from all the parents and
   pays the caterer; the afterschool is paid separately, cash, to the teacher.
3. **The rates** → fixed, in configuration: **50 lei/day afterschool**, **32 lei/meal portion** (these were the
   values given at the time; the real rates now live in the production configuration, not in the docs).
4. **The parents' account** → read-only (attendance, orders, amount for the current month and past ones);
   login by the **child's family name**, not by email (they do not use email).
5. **The meal menu** → only free text per day, no variants.
6. **Payment tracking** → yes, with history (cash / transfer, who recorded it, when).
7. **Accounts** → the teacher can create them; a parent can also register on their own with a class code, and
   the teacher approves.
8. **How it is used** → "everything as easy as possible for the teacher, probably from a phone".

## Requirements that came along the way (all implemented)

- "total de plata separat, pt masa si invatatoare" (separate payment total, for the meal and for the teacher) →
  two pockets for each child.
- "butonul toti absenti nu merge" (the "all absent" button does not work) → a real bug (the form's `'0'` was
  treated as true).
- "reseteaza parola invatatoare" (reset the teacher's password) → a reset script in the container
  (`scripts/reset-password.js`).
- "integreaza zilele libere/vacante de aici `https://calendarscolar.ro/judet/cluj` si marcheaza zilele de
  weekend, eventula si needitabile" (integrate the days off/holidays from here ... and mark the weekend days,
  possibly also non-editable) → the school calendar in code, days off locked and unbilled.
- "cash primit nu functioneaza daca introduci suma mai mare, popup pt suma este de culoare alba. Plata pt masa se
  face prin transfer la un alt parinte in cont, nu cash" (cash received does not work if you enter a larger
  amount, the amount popup is white. The meal payment is made by transfer to another parent's account, not cash)
  → an own dialog instead of `prompt()`, a visible error for amounts above the balance, the meal only by
  transfer to the collector.
- "sterge platile de test. eventual buton mic sa poti si corecta daca ai introdus gresit plata. parintele
  colector trebuie sa poata introduce si el cand a primit banii" (delete the test payments; maybe a small button
  to correct a wrongly entered payment; the collector parent must also be able to enter when he received the
  money) → deleting the test payments (`scripts/delete-payments.js`), a "Corectează" button (a negative line
  with a reason), provisional invoices so that money can be collected during the month.

## What must be clear for whoever continues

The full design: `docs/superpowers/specs/2026-12-03-clasa1-afterschool-design.md`.
The implementation plan: `docs/superpowers/plans/2026-12-03-clasa1-implementation.md`.
The current state, pitfalls and what is left to do: `AGENTS.md` (at the repo root).

Note: the code, schema and docs were later translated to English; the UI text, URLs and other user-facing
identifiers stay Romanian (see "Language conventions" in `AGENTS.md`).
