# Cerința inițială (3 decembrie 2026)

Textul cererii, așa cum a fost scris de utilizator (învățătoarea / părintele care administrează):

> am nevoie de o aplicatie web pentru clasa 1, pe presenta afterschool, comanda mancare, calcul sume pt
> amble, sa fie usor pt invatatoare sa fac prezenta si sa noteze copii care vor comanda mancare zilnic,
> la finalul lunii se va face plata pt ambele. cont pt invatatoare si fiecare parinti in parte.

Notă: „pt amble" = „pentru ambele" (afterschool + masă).

## Ce s-a lămurit la început (întrebări puse înainte de a scrie cod)

1. **Unde se pune în funcțiune** → pe homelab, accesibil public la `https://myflix.go.ro/clasa1/`.
2. **Cine strânge banii** → un părinte colector strânge banii de masă (catering) de la toți părinții și
   achită cateringul; afterschool-ul se dă separat, cash, învățătoarei.
3. **Tarifele** → fixe, în configurație: **50 lei/zi afterschool**, **32 lei/porție masă**.
4. **Contul părinților** → doar citire (prezență, comenzi, sumă pe luna curentă și cele trecute);
   logare pe **numele de familie al copilului**, nu pe email (nu folosesc emailul).
5. **Meniul mesei** → doar text liber pe zi, fără variante.
6. **Urmărirea plăților** → da, cu istoric (cash / transfer, cine a marcat, când).
7. **Conturile** → le poate crea învățătoarea; părintele se poate înregistra singur cu un cod de clasă,
   iar învățătoarea aprobă.
8. **Cum se folosește** → „totul cât mai ușor pentru învățătoare, probabil de pe telefon".

## Cerințe venite pe parcurs (toate implementate)

- „total de plata separat, pt masa si invatatoare" → două buzunare pe fiecare copil.
- „butonul toti absenti nu merge" → bug real (`'0'` din formular era tratat ca adevărat).
- „reseteaza parola invatatoare" → script de resetare în container.
- „integreaza zilele libere/vacante de aici `https://calendarscolar.ro/judet/cluj` si marcheaza zilele de
  weekend, eventula si needitabile" → calendarul școlar în cod, zile libere blocate și netaxate.
- „cash primit nu functioneaza daca introduci suma mai mare, popup pt suma este de culoare alba.
  Plata pt masa se face prin transfer la un alt parinte in cont, nu cash" → dialog propriu în loc de
  `prompt()`, eroare vizibilă la sumele peste rest, masa doar prin transfer la colector.
- „sterge platile de test. eventual buton mic sa poti si corecta daca ai introdus gresit plata.
  parintele colector trebuie sa poata introduce si el cand a primit banii" → ștergerea plăților de probă,
  buton „Corectează" (linie negativă cu motiv), facturi provizorii ca să se poată încasa în timpul lunii.

## Ce urmează să fie clar pentru oricine continuă

Design-ul complet: `docs/superpowers/specs/2026-12-03-clasa1-afterschool-design.md`.
Planul de implementare: `docs/superpowers/plans/2026-12-03-clasa1-implementare.md`.
Starea curentă, capcanele și ce e de făcut: `AGENTS.md` (din rădăcina repo-ului).
